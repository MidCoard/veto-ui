import { translator, type TerminalLanguage } from "./TerminalLanguage";
import { TerminalStatus } from "./TerminalStatus";
import { useTerminalClipboard } from "./useTerminalClipboard";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  useKeyboard,
  useRenderer,
  useTerminalDimensions,
} from "@opentui/react";
import { SyntaxStyle, type ScrollBoxRenderable } from "@opentui/core";
import { TerminalSession, refusalOption } from "./TerminalSession";
import { CommandEditor } from "./CommandEditor";
import { SecretInput } from "./SecretInput";
import { theme } from "./theme";

export interface AppProps {
  session: TerminalSession;
  workspace: string;
  debug: boolean;
  onExit(): void;
  onReconnect?(): void;
  onPreference?(field: "address" | "language"): void;
  onNewSession?(): void;
  onCopy?(text: string): Promise<void>;
  language?: TerminalLanguage;
}

/** One full-screen view: scrolling transcript, persistent status, and exactly one focused editor. */
export function App({
  session,
  workspace,
  debug,
  onExit,
  onReconnect,
  onPreference,
  onNewSession,
  onCopy,
  language = "en",
}: AppProps) {
  const t = translator(language);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const renderer = useRenderer();
  const { width, height } = useTerminalDimensions();
  const scroll = useRef<ScrollBoxRenderable | null>(null);
  const approvalDetails = useRef<ScrollBoxRenderable | null>(null);
  const [expanded, setExpanded] = useState(debug);
  const [help, setHelp] = useState(false);
  const clipboard = useTerminalClipboard(onCopy);
  const [draft, setDraft] = useState("");
  const serial = useRef(0);
  const interactionKey = useMemo(() => ++serial.current, [state.interaction]);
  const syntax = useMemo(
    () =>
      SyntaxStyle.fromStyles(
        {
          default: { fg: theme.text },
          "markup.heading": { fg: theme.accent, bold: true },
          "markup.strong": { bold: true },
          "markup.italic": { italic: true },
          "markup.raw": { fg: theme.warning },
          "markup.link": { fg: theme.accent, underline: true },
        },
        renderer.nativeScene,
      ),
    [renderer],
  );
  useEffect(() => () => syntax.destroy(), [syntax]);
  useKeyboard((key) => {
    if (key.meta && key.name === "c") {
      key.preventDefault();
      clipboard.copySelection();
      return;
    }
    if (key.name === "f3") {
      key.preventDefault();
      onNewSession?.();
      return;
    }
    if (
      (key.name === "s" || key.name === "l") &&
      !key.ctrl &&
      !key.meta &&
      state.connection === "disconnected" &&
      !state.interaction
    ) {
      key.preventDefault();
      onPreference?.(key.name === "l" ? "language" : "address");
      return;
    }
    if (
      key.name === "r" &&
      !key.ctrl &&
      !key.meta &&
      state.connection === "disconnected" &&
      !state.interaction
    ) {
      key.preventDefault();
      onReconnect?.();
      return;
    }
    if (key.ctrl && key.name === "d") {
      key.preventDefault();
      onExit();
    } else if (key.ctrl && key.name === "c") {
      key.preventDefault();
      if (clipboard.copySelection()) return;
      if (state.active || state.interaction)
        void session.cancel(state.interaction, state.active);
      else onExit();
    } else if (key.name === "f1") {
      key.preventDefault();
      setHelp((value) => !value);
    } else if (key.ctrl && key.name === "o") {
      key.preventDefault();
      setExpanded((value) => !value);
    } else if (key.name === "pageup" || key.name === "pagedown") {
      key.preventDefault();
      (state.interaction?.type === "veto"
        ? approvalDetails.current
        : scroll.current
      )?.scrollBy(key.name === "pageup" ? -1 : 1, "viewport");
    }
  });
  const interaction = state.interaction;
  return (
    <box
      width="100%"
      height="100%"
      backgroundColor={theme.background}
      flexDirection="column"
      paddingX={1}
      onMouseDown={clipboard.onMouseDown}
    >
      <box
        height={2}
        flexShrink={0}
        flexDirection="row"
        justifyContent="space-between"
      >
        <text fg={theme.accent}>
          <span fg={theme.text}>
            ╲<span fg={theme.error}>╱</span> <b>VETO</b>
          </span>
        </text>
        <text fg={theme.muted}>{state.username ?? t("guest")}</text>
      </box>
      <scrollbox
        ref={scroll}
        flexGrow={1}
        stickyScroll
        stickyStart="bottom"
        scrollX={false}
        contentOptions={{ flexDirection: "column", gap: 1, paddingRight: 1 }}
      >
        {state.messages.length === 0 && (
          <box flexDirection="column" paddingTop={1}>
            <text fg={theme.muted}>{workspace}</text>
          </box>
        )}
        {state.messages.map((message) => {
          const preview =
            !expanded && (message.kind === "tool" || message.kind === "info");
          const lines = message.text.split("\n");
          const text =
            preview && lines.length > 20
              ? lines.slice(0, 20).join("\n") +
                `\n… ${lines.length - 20} more lines · Ctrl+O to expand`
              : message.text;
          const color =
            message.kind === "error"
              ? theme.error
              : message.kind === "thought"
                ? theme.muted
                : theme.text;
          return (
            <box key={message.id} flexDirection="column">
              <text fg={message.kind === "user" ? theme.accent : theme.muted}>
                {message.kind.toUpperCase()}
              </text>
              {message.kind === "assistant" ? (
                <markdown
                  content={text}
                  syntaxStyle={syntax}
                  fg={color}
                  streaming={state.active !== 0}
                />
              ) : (
                <text selectable fg={color} wrapMode="word">
                  {text}
                </text>
              )}
            </box>
          );
        })}
      </scrollbox>
      {help && (
        <text fg={theme.muted}>
          Shift+Enter newline · Ctrl+P/N history · PageUp/Down scroll · Ctrl+O
          expand tools · Select then Ctrl+C/right-click to copy · S server / L
          language when disconnected · F3 new session · F1 close help
        </text>
      )}
      {(state.connection === "connected" || interaction?.type === "prompt") && (
        <box
          border
          borderColor={interaction ? theme.warning : theme.border}
          flexDirection="column"
          paddingX={1}
          flexShrink={0}
          maxHeight={Math.max(12, height - 5)}
        >
          {interaction?.type === "veto" ? (
            <>
              <text fg={theme.warning}>
                APPROVAL · {interaction.tool} ·{" "}
                {interaction.danger ?? "unspecified risk"}
              </text>
              <text fg={theme.muted}>{interaction.scenario}</text>
              <scrollbox ref={approvalDetails} maxHeight={4}>
                <text fg={theme.text}>
                  {JSON.stringify(interaction.args, null, 2)}
                </text>
              </scrollbox>
              <select
                key={interactionKey}
                focused
                height={Math.max(1, Math.min(5, interaction.options.length))}
                showDescription={false}
                selectedIndex={Math.max(
                  0,
                  interaction.options.indexOf(refusalOption(interaction) ?? ""),
                )}
                options={interaction.options.map((value) => ({
                  name:
                    value.charAt(0) +
                    value.slice(1).toLowerCase().replaceAll("_", " "),
                  description: value,
                  value,
                }))}
                textColor={theme.text}
                selectedTextColor={theme.background}
                selectedBackgroundColor={theme.warning}
                onSelect={(_, option) => {
                  if (option)
                    void session.submit(String(option.value), interaction);
                }}
              />
              <text fg={theme.muted}>
                ↑↓ choose · Enter confirms · PgUp/Dn details · Ctrl+C decline
              </text>
            </>
          ) : (
            <>
              {interaction && (
                <text fg={theme.warning}>{interaction.content}</text>
              )}
              {interaction?.mask ? (
                <SecretInput
                  key={interactionKey}
                  onSubmit={(value) => {
                    void session.submit(value, interaction);
                  }}
                />
              ) : (
                <CommandEditor
                  language={language}
                  key={interaction ? interactionKey : "command"}
                  session={session}
                  interaction={interaction}
                  initial={interaction ? (interaction.initial ?? "") : draft}
                  history={state.history}
                  onDraft={setDraft}
                  onCommand={() => {
                    setDraft("");
                  }}
                />
              )}
            </>
          )}
        </box>
      )}
      <TerminalStatus
        message={
          t(clipboard.status || state.inputError || "") ||
          (state.connection === "connected"
            ? `${t("Connected")}${state.active ? ` · ${t(state.progress)}` : ""}${state.queued ? ` · ${state.queued} queued` : ""}${width > 80 && state.tokens ? ` | ${state.tokens}` : ""}`
            : state.connection === "connecting"
              ? t("Connecting...")
              : t("Disconnected"))
        }
        error={!!state.inputError && !clipboard.status}
        shortcuts={
          interaction?.type === "prompt"
            ? t("Enter confirm · Ctrl+C cancel · Ctrl+D exit")
            : state.connection !== "connected"
              ? state.connection === "disconnected"
                ? t("R reconnect · S server · L language · Ctrl+D exit")
                : t("Ctrl+D exit")
              : width < 70
                ? t("Enter send · Tab complete · ↑↓ history · Ctrl+D exit")
                : t(
                    "Enter send · Tab complete · ↑↓ history · Ctrl+C cancel · F1 help",
                  )
        }
      />
    </box>
  );
}
