import type { WebSocket as BunWebSocket } from "bun";
import {
  decodeFrame,
  encodeFrame,
  protocolVersion,
  type ClientFrame,
  type ServerFrame,
} from "../../src/protocol";

/** The shared wire limit counts the UTF-8 JSON bytes in one WebSocket text message. */
export const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const serverTypes = new Set([
  "welcome",
  "request_accepted",
  "complete_result",
  "hint_result",
  "cancel_result",
  "done",
  "error",
  "delta",
  "prompt",
  "veto",
  "terminate",
  "heartbeat_ack",
  "plugin_action",
  "action",
]);

export interface ClientOptions {
  token?: string;
  address: string;
  cwd: string;
  version: string;
  signal?: AbortSignal;
  onFrame(frame: ServerFrame): void;
  onClose(reason: Error | undefined): void;
}

type Reply = Extract<ServerFrame, { seq: number }>;
interface PendingReply {
  resolve(frame: Reply): void;
  reject(reason: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingWrite {
  bytes: number;
  started: number;
  resolve(): void;
  reject(reason: Error): void;
}

/**
 * One event-loop-owned WebSocket endpoint. No UI, worker threads or receive queue.
 * The socket owns write buffering; this owner bounds outstanding writes and closes on IO failure.
 * Callers await send before admitting more work. Query replies never consume stream frames.
 */
export class ProtocolClient {
  private readonly socket: WebSocket;
  private readonly pending = new Map<number, PendingReply>();
  private readonly writes = new Set<PendingWrite>();
  private readonly closed = Promise.withResolvers<void>();
  private lastReceived = performance.now();
  private lastSent = performance.now();
  private sequence = 2;
  private state: "INITIALIZED" | "RUNNING" | "CLOSED" = "INITIALIZED";
  private failure: Error | undefined;
  private readonly activity: ReturnType<typeof setInterval>;
  private readonly abort = () => this.finish();

  private constructor(private readonly options: ClientOptions) {
    // Bun supports upgrade headers; the shared browser DOM declarations do not.
    const Socket = WebSocket as unknown as new (
      url: string,
      options: { headers: Record<string, string> },
    ) => WebSocket;
    this.socket = new Socket(options.address, {
      headers: options.token ? { "X-Veto-Session-Token": options.token } : {},
    });
    this.socket.addEventListener("message", (event) => {
      if (this.state === "CLOSED") return;
      try {
        if (typeof event.data !== "string")
          throw new Error("Expected a WebSocket text message");
        if (Buffer.byteLength(event.data) > MAX_FRAME_BYTES)
          throw new Error("Protocol frame exceeds 64 MiB");
        const frame = decodeFrame(JSON.parse(event.data));
        if (!frame || !serverTypes.has(frame.type))
          throw new Error("Invalid backend frame");
        this.lastReceived = performance.now();
        this.accept(frame as ServerFrame);
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
    this.socket.addEventListener("error", () =>
      this.fail(
        new Error(
          `${this.state === "INITIALIZED" ? "Cannot connect to Veto backend." : "Connection to Veto backend was lost."}\n` +
            `Address: ${options.address}\n` +
            "Check that the backend is running and the address is correct.\n" +
            "Press R to reconnect, S to choose a server, or Ctrl+D to exit.",
        ),
      ),
    );
    this.socket.addEventListener("close", (event) => {
      this.fail(new Error(event.reason || "Backend disconnected"));
      this.closed.resolve();
    });
    // Native WebSocket has no client drain event; the same activity timer observes buffering.
    this.activity = setInterval(() => {
      this.completeWrites();
      const now = performance.now();
      const writing = this.writes.values().next().value;
      if (writing && now - writing.started >= 10_000) {
        this.fail(new Error("WebSocket write timed out"));
        return;
      }
      if (this.state !== "RUNNING") return;
      if (now - this.lastReceived >= 90_000)
        this.fail(new Error("Backend receive timeout"));
      else if (!this.writes.size && now - this.lastSent >= 30_000)
        void this.send({ type: "heartbeat" }).catch((error: Error) =>
          this.fail(error),
        );
    }, 1_000);
    options.signal?.addEventListener("abort", this.abort, { once: true });
  }

  /** Connect and finish Hello/Welcome before exposing a usable client. Failure releases the socket. */
  static async connect(options: ClientOptions): Promise<ProtocolClient> {
    const address = new URL(options.address);
    if (
      !["ws:", "wss:"].includes(address.protocol) ||
      !address.hostname ||
      address.username ||
      address.password ||
      address.search ||
      address.hash
    )
      throw new Error(
        "Expected --address ws://host:port/ws/veto/terminal (or wss://)",
      );
    const client = new ProtocolClient(options);
    try {
      options.signal?.throwIfAborted();
      await client.exchange(
        {
          type: "hello",
          seq: 1,
          version: protocolVersion,
          productVersion: options.version,
          cwd: options.cwd,
        },
        10_000,
      );
      if (client.state !== "RUNNING")
        throw client.failure ?? new Error("Connection closed during handshake");
      return client;
    } catch (error) {
      client.fail(error instanceof Error ? error : new Error(String(error)));
      await client.close();
      throw error;
    }
  }

  /** Allocate a nonzero, JSON-safe correlation ID. No ordering meaning is attached to it. */
  nextSequence(): number {
    const result = this.sequence;
    this.sequence = result === Number.MAX_SAFE_INTEGER ? 2 : result + 1;
    return result;
  }

  /**
   * Send one JSON text message in order. Await native buffering to drain before sending more.
   * At most 256 unsettled writes share one frame's byte budget. A full send rejects visibly.
   * Completion means local write completion, never backend acceptance. IO failures close the stream.
   */
  async send(frame: ClientFrame): Promise<void> {
    if (this.state === "CLOSED")
      throw this.failure ?? new Error("Connection is closed");
    if (this.socket.readyState !== WebSocket.OPEN)
      throw new Error("WebSocket is not open");
    this.completeWrites();
    const json = encodeFrame(frame);
    const size = Buffer.byteLength(json);
    if (size > MAX_FRAME_BYTES)
      throw new Error("Protocol frame exceeds 64 MiB");
    const pendingBytes = Array.from(this.writes).reduce(
      (total, write) => total + write.bytes,
      0,
    );
    if (this.writes.size >= 256 || pendingBytes + size > MAX_FRAME_BYTES)
      throw new Error(
        "Connection output is full; wait for the current send to finish",
      );
    await new Promise<void>((resolve, reject) => {
      const write = {
        bytes: size,
        started: performance.now(),
        resolve,
        reject,
      };
      this.writes.add(write);
      try {
        this.socket.send(json);
        this.completeWrites();
      } catch (error) {
        this.fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Complete writes once the native buffer is handed off to the OS; the peer may not have read it. */
  private completeWrites(): void {
    if (
      !this.writes.size ||
      this.socket.readyState !== WebSocket.OPEN ||
      this.socket.bufferedAmount !== 0
    )
      return;
    this.lastSent = performance.now();
    for (const write of this.writes) write.resolve();
    this.writes.clear();
  }

  /** Optional input query. Timeout removes correlation; late replies cannot complete a command. */
  async query(type: "complete" | "hint", raw: string): Promise<Reply> {
    if (this.state !== "RUNNING") throw new Error("Connection is not ready");
    return this.exchange({ type, raw, seq: this.nextSequence() }, 2_000);
  }

  private exchange(
    frame: Extract<ClientFrame, { seq: number }>,
    timeout: number,
  ): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(frame.seq);
        reject(new Error(`${frame.type} timed out`));
      }, timeout);
      this.pending.set(frame.seq, { resolve, reject, timer });
      const send = () => {
        void this.send(frame).catch((error: Error) => {
          const pending = this.pending.get(frame.seq);
          if (!pending) return;
          clearTimeout(pending.timer);
          this.pending.delete(frame.seq);
          pending.reject(error);
        });
      };
      // Hello's deadline includes opening the socket, without a second readiness promise.
      if (this.socket.readyState === WebSocket.CONNECTING)
        this.socket.addEventListener("open", send, { once: true });
      else send();
    });
  }

  private accept(frame: ServerFrame): void {
    if (frame.type === "terminate") {
      this.fail(new Error(frame.reason ?? "Server terminated the connection"));
      return;
    }
    if (this.state === "INITIALIZED") {
      if (frame.type === "error") throw new Error(frame.content);
      if (
        frame.type !== "welcome" ||
        frame.seq !== 1 ||
        frame.version !== protocolVersion
      )
        throw new Error("Expected a matching protocol Welcome");
      // Make subsequent messages usable before resolving the handshake promise.
      this.state = "RUNNING";
      this.options.onFrame(frame);
    } else if (frame.type === "welcome")
      throw new Error("Unexpected duplicate Welcome");
    if (frame.type === "heartbeat_ack") return;
    if (
      "seq" in frame &&
      ["welcome", "complete_result", "hint_result", "error"].includes(
        frame.type,
      )
    ) {
      const pending = this.pending.get(frame.seq);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(frame.seq);
        if (frame.type === "error") pending.reject(new Error(frame.content));
        else pending.resolve(frame);
        return;
      }
      if (frame.type === "complete_result" || frame.type === "hint_result")
        return;
    }
    this.options.onFrame(frame);
  }

  /** Close once, fail pending queries and await the socket's close event. No request replay. */
  async close(): Promise<void> {
    this.finish();
    await this.closed.promise;
  }

  private fail(error: Error): void {
    if (this.state === "CLOSED") return;
    this.failure = error;
    this.finish();
  }

  private finish(): void {
    if (this.state === "CLOSED") return;
    this.state = "CLOSED";
    clearInterval(this.activity);
    this.options.signal?.removeEventListener("abort", this.abort);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(this.failure ?? new Error("Connection closed"));
    }
    this.pending.clear();
    for (const write of this.writes)
      write.reject(this.failure ?? new Error("Connection closed"));
    this.writes.clear();
    // The DOM declaration omits Bun's native terminate(), which owns immediate shutdown.
    if (this.socket.readyState !== WebSocket.CLOSED)
      (this.socket as BunWebSocket).terminate();
    this.options.onClose(this.failure);
  }
}
