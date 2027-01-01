import { localQuery } from "./LocalCommands";
import type { ClientFrame, ServerFrame } from "../../src/protocol";
import type { ProtocolClient } from "./ProtocolClient";

export type Interaction = Extract<ServerFrame, { type: "prompt" | "veto" }> & {
  initial?: string;
  completionPrefix?: string;
};
export interface LocalInputOptions {
  mask?: boolean;
  initial?: string;
  completionPrefix?: string;
  validate?(value: string): void;
}
export interface Message {
  id: number;
  kind: "user" | "assistant" | "thought" | "tool" | "info" | "error";
  text: string;
  stream?: string;
}
export interface SessionSnapshot {
  connection: "connecting" | "connected" | "disconnected";
  messages: readonly Message[];
  history: readonly string[];
  interaction: Interaction | undefined;
  active: number;
  queued: number;
  username: string | null;
  session: string | null;
  turns: number;
  progress: string;
  inputError?: string;
  tokens: string;
}

const refusals = new Set([
  "READ_DECLINE",
  "ABORT_WRITE",
  "BLOCK",
  "EXEC_DECLINE",
  "GENERIC_DECLINE",
  "DECLINE_AND_CONTINUE",
]);

// Input history is private to this terminal instance and bounded in memory.
function canSaveCommand(raw: string): boolean {
  return (
    !/^\/(login|register|password)\b/i.test(raw.trimStart()) &&
    Buffer.byteLength(JSON.stringify(raw), "utf8") <= 8192
  );
}

/** Pick only an offered refusal; the backend remains authoritative about available choices. */
export function refusalOption(
  approval: Extract<Interaction, { type: "veto" }>,
): string | undefined {
  return approval.options.find((value) => refusals.has(value));
}

/**
 * Owns one terminal session on the JS event loop. React observes immutable snapshots.
 * Command settlement, displayed interaction identity and FIFO admission change synchronously,
 * before awaiting IO. Matching Done/Error or a final CANCELLED result advances the command.
 */
export class TerminalSession {
  private client:
    | Pick<ProtocolClient, "send" | "nextSequence" | "query">
    | undefined;
  private readonly listeners = new Set<() => void>();
  private readonly commands: string[] = [];
  private approvals: Extract<Interaction, { type: "veto" }>[] = [];
  private prompt: Extract<Interaction, { type: "prompt" }> | undefined;
  private replying: Interaction | undefined;
  private cancellation: { seq: number; target: number } | undefined;
  private messageId = 0;
  private localInput:
    | {
        resolve(value: string | undefined): void;
        validate?: (value: string) => void;
      }
    | undefined;
  commandHandler?: (raw: string) => Promise<boolean>;

  input(
    content: string,
    options: LocalInputOptions = {},
  ): Promise<string | undefined> {
    if (this.localInput) throw new Error("Input already pending");
    this.prompt = {
      type: "prompt",
      content,
      mask: options.mask ?? false,
      seq: -1,
      initial: options.mask ? "" : (options.initial ?? ""),
      completionPrefix: options.completionPrefix,
    };
    const pending = Promise.withResolvers<string | undefined>();
    this.localInput = { resolve: pending.resolve, validate: options.validate };
    this.update({ inputError: undefined });
    return pending.promise;
  }
  private snapshot: SessionSnapshot = {
    connection: "connecting",
    messages: [],
    history: [],
    interaction: undefined,
    active: 0,
    queued: 0,
    username: null,
    session: null,
    turns: 0,
    progress: "Connecting…",
    tokens: "",
  };

  constructor(history: readonly string[] = []) {
    this.snapshot.history = history.filter(canSaveCommand).slice(-100);
  }

  readonly getSnapshot = (): SessionSnapshot => this.snapshot;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Bind only a handshaken client. Frames received during handshake can already be rendered. */
  bind(client: NonNullable<TerminalSession["client"]>): void {
    this.client = client;
    this.update({
      connection: "connected",
      progress: "Ready · /help for commands",
    });
  }

  authenticated(username: string): void {
    this.update({ username });
  }

  private update(patch: Partial<SessionSnapshot> = {}): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      interaction: this.prompt ?? this.approvals[0],
      queued: this.commands.length,
    };
    for (const listener of this.listeners) listener();
  }

  private append(kind: Message["kind"], text: string, stream?: string): void {
    const messages = [...this.snapshot.messages];
    const last = messages.at(-1);
    if (stream && last?.stream === stream)
      messages[messages.length - 1] = { ...last, text: last.text + text };
    else messages.push({ id: ++this.messageId, kind, text, stream });
    this.update({ messages });
  }

  inform(message: string): void {
    this.append("info", message);
  }

  report(error: unknown): void {
    this.append(
      "error",
      error instanceof Error ? error.message : String(error),
    );
  }

  /**
   * Submit text for the exact prompt/approval the editor displayed, or enqueue a normal command.
   * A stale interaction is discarded. Prompt replies never enter transcript or command history.
   * Returns whether the editor may clear its input; a send failure remains visible for retry.
   */
  async submit(raw: string, displayed?: Interaction): Promise<boolean> {
    if (this.localInput && displayed === this.prompt) {
      const pending = this.localInput;
      try {
        pending.validate?.(raw);
      } catch (error) {
        this.update({
          inputError: error instanceof Error ? error.message : String(error),
        });
        return false;
      }
      this.localInput = undefined;
      this.prompt = undefined;
      this.update();
      this.update({ inputError: undefined });
      pending.resolve(raw);
      return true;
    }
    if (!displayed && this.commandHandler && (await this.commandHandler(raw)))
      return true;
    if (!this.client || this.snapshot.connection !== "connected") return false;
    if (displayed) {
      if (
        displayed !== this.snapshot.interaction ||
        displayed === this.replying
      )
        return false;
      if (displayed.type === "veto" && !displayed.options.includes(raw))
        return false;
      const frame: ClientFrame =
        displayed.type === "prompt"
          ? { type: "input", seq: displayed.seq, raw }
          : {
              type: "veto_result",
              scope: displayed.scope,
              callId: displayed.callId,
              seq: displayed.seq,
              option: raw,
            };
      this.replying = displayed;
      try {
        await this.client.send(frame);
        if (this.prompt === displayed) this.prompt = undefined;
        this.approvals = this.approvals.filter((item) => item !== displayed);
        return true;
      } catch (error) {
        this.report(error);
        return false;
      } finally {
        if (this.replying === displayed) this.replying = undefined;
        this.update();
      }
    }
    if (!raw.trim()) return false;
    if (canSaveCommand(raw))
      this.update({ history: [...this.snapshot.history, raw].slice(-100) });
    this.commands.push(raw);
    this.append("user", raw);
    this.dispatch();
    return true;
  }

  private dispatch(): void {
    if (
      !this.client ||
      this.snapshot.active ||
      this.snapshot.connection !== "connected"
    )
      return;
    const raw = this.commands.shift();
    if (raw === undefined) {
      this.update({ progress: "Ready" });
      return;
    }
    const seq = this.client.nextSequence();
    this.update({ active: seq, progress: "Working…" });
    void this.client
      .send({ type: "request", seq, sessionId: null, agentId: null, raw })
      .catch((error: unknown) => {
        this.report(error);
        if (this.snapshot.active === seq) {
          this.update({ active: 0 });
          this.dispatch();
        }
      });
  }

  /** Ctrl+C declines the displayed approval, otherwise targets the displayed active command. */
  async cancel(
    displayed: Interaction | undefined,
    request: number,
  ): Promise<void> {
    if (this.localInput) {
      this.cancelInput();
      return;
    }
    if (!this.client) return;
    if (displayed?.type === "veto") {
      if (displayed !== this.snapshot.interaction) return;
      const option = refusalOption(displayed);
      if (option) await this.submit(option, displayed);
      else
        this.report(
          "This approval has no refusal option. Choose one of the offered options.",
        );
      return;
    }
    if (
      !request ||
      request !== this.snapshot.active ||
      displayed !== this.snapshot.interaction ||
      this.cancellation
    )
      return;
    const seq = this.client.nextSequence();
    this.cancellation = { seq, target: request };
    this.update({ progress: "Cancellation requested…" });
    try {
      await this.client.send({ type: "cancel", seq, targetSeq: request });
    } catch (error) {
      this.cancellation = undefined;
      this.report(error);
    }
  }

  /** Queries are advisory; the editor owns generation checks so late replies cannot replace its text. */
  async query(type: "hint" | "complete", raw: string) {
    const local = localQuery(type, raw);
    if (local && (type === "hint" || /\s/.test(raw.trimStart()))) return local;
    const remote = await this.client?.query(type, raw);
    if (
      local?.type === "complete_result" &&
      remote?.type === "complete_result"
    ) {
      const candidates = new Map(
        remote.candidates
          .filter((item) => item !== null)
          .map((item) => [item.value, item]),
      );
      for (const item of local.candidates)
        if (item) candidates.set(item.value, item);
      return { ...remote, candidates: [...candidates.values()] };
    }
    return remote ?? local;
  }

  readonly accept = (frame: ServerFrame): void => {
    switch (frame.type) {
      case "welcome":
        this.append("info", `Connected to Veto ${frame.productVersion}`);
        break;
      case "prompt":
        if (frame.seq === this.snapshot.active) {
          this.prompt = frame;
          this.update();
        }
        break;
      case "veto":
        if (
          !this.approvals.some(
            (item) =>
              item.seq === frame.seq &&
              item.callId === frame.callId &&
              JSON.stringify(item.scope) === JSON.stringify(frame.scope),
          )
        ) {
          this.approvals.push(frame);
          this.update();
        }
        break;
      case "delta": {
        const data = frame.data;
        if (data.type === "message" || data.type === "thought") {
          const commandOutput =
            data.type === "message" && data.turnNumber === -1;
          this.append(
            commandOutput
              ? "info"
              : data.type === "message"
                ? "assistant"
                : "thought",
            commandOutput ? `${data.text}\n` : data.text,
            `${JSON.stringify(frame.scope)}:${data.turnNumber}:${data.type}`,
          );
        } else if (data.type === "notice")
          this.append(data.level === "ERROR" ? "error" : "info", data.text);
        else if (data.type === "progress")
          this.update({ progress: data.content });
        else if (data.type === "token_usage")
          this.update({
            tokens: `${data.inputTokens} in · ${data.outputTokens} out`,
          });
        else if (data.type === "tool_call")
          this.append(
            "tool",
            `${data.tool}\n${JSON.stringify(data.args, null, 2)}`,
          );
        else if (data.type === "tool_result") {
          this.approvals = this.approvals.filter(
            (item) =>
              item.callId !== data.callId ||
              JSON.stringify(item.scope) !== JSON.stringify(frame.scope),
          );
          this.append(data.success ? "tool" : "error", data.text);
        }
        break;
      }
      case "plugin_action":
        this.append(
          "info",
          `${frame.topic}\n${JSON.stringify(frame.data, null, 2)}`,
        );
        break;
      case "cancel_result": {
        if (this.cancellation?.seq !== frame.seq) break;
        const target = this.cancellation.target;
        this.cancellation = undefined;
        this.append(
          "info",
          {
            CANCELLED: "Command cancelled.",
            REJECTED: "Cancellation rejected.",
            NO_ACTIVE_REQUEST: "No active request to cancel.",
          }[frame.status],
        );
        if (this.snapshot.active === target) {
          if (frame.status === "CANCELLED") {
            this.prompt = undefined;
            this.update({ active: 0 });
            this.dispatch();
          } else this.update({ progress: "Working…" });
        }
        break;
      }
      case "done":
      case "error": {
        if (frame.type === "error") {
          const outcome = frame.requestId
            ? `outcome:${frame.requestId}`
            : undefined;
          // Session broadcasts and command replies can describe the same agent outcome.
          if (
            !outcome ||
            !this.snapshot.messages.some(
              (message) => message.stream === outcome,
            )
          )
            this.append("error", frame.content, outcome);
        }
        if (!this.snapshot.active || frame.seq !== this.snapshot.active) break;
        const session = frame.scope.session;
        const same =
          frame.username === this.snapshot.username &&
          session === this.snapshot.session;
        if (!same)
          this.approvals = this.approvals.filter(
            (item) =>
              item.scope.userId === frame.scope.userId &&
              item.scope.session === session,
          );
        this.prompt = undefined;
        this.cancellation = undefined;
        this.update({
          active: 0,
          username: frame.username,
          session,
          turns:
            frame.turnNumber >= 0
              ? frame.turnNumber
              : same
                ? this.snapshot.turns
                : 0,
        });
        this.dispatch();
        break;
      }
      default:
        break;
    }
  };

  /** Begin a fresh connection without replaying commands or discarding the transcript. */
  connecting(): void {
    this.client = undefined;
    this.update({ connection: "connecting", progress: "Connecting…" });
  }

  cancelInput(): void {
    const pending = this.localInput;
    this.localInput = undefined;
    this.prompt = undefined;
    pending?.resolve(undefined);
    this.update({ inputError: undefined });
  }

  /** Retain the transcript after disconnect so the user can reconnect or exit. */
  readonly disconnected = (reason?: Error): void => {
    this.commands.length = 0;
    this.approvals = [];
    if (!this.localInput) this.prompt = undefined;
    this.cancellation = undefined;
    this.replying = undefined;
    if (reason) this.report(reason);
    this.update({
      connection: "disconnected",
      active: 0,
      username: null,
      session: null,
      turns: 0,
      tokens: "",
      progress: "Disconnected · R to reconnect",
    });
  };
}
