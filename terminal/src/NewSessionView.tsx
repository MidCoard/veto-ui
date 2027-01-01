import { translator, type TerminalLanguage } from "./TerminalLanguage";
import { TerminalStatus } from "./TerminalStatus";
import { useTerminalClipboard } from "./useTerminalClipboard";
import { useEffect, useRef, useState } from "react";
import { useKeyboard } from "@opentui/react";
import { theme } from "./theme";

export interface SessionChoices {
  patterns: { name: string; model: string }[];
  plugins: { id: string; name: string; active: boolean }[];
}

/** Explicit selection uses the same installed plugins and patterns as the Web client. */
export function NewSessionView({
  workspace,
  load,
  create,
  onBack,
  onExit,
  onCopy,
  language = "en",
}: {
  workspace: string;
  load(): Promise<SessionChoices>;
  create(pattern: string, plugins: string[]): Promise<void>;
  onBack(): void;
  onExit(): void;
  onCopy?(text: string): Promise<void>;
  language?: TerminalLanguage;
}) {
  const t = translator(language);
  const [choices, setChoices] = useState<SessionChoices>();
  const [pattern, setPattern] = useState(0);
  const [plugin, setPlugin] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [field, setField] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const clipboard = useTerminalClipboard(onCopy);
  useEffect(() => {
    let active = true;
    void load()
      .then((value) => {
        if (!active) return;
        const plugins = value.plugins.filter((item) => item.active);
        setChoices({ patterns: value.patterns, plugins });
        setSelected(plugins.map((item) => item.id));
      })
      .catch((failure) => {
        if (active) setError(String(failure));
      });
    return () => {
      active = false;
    };
  }, [load]);
  const submit = async () => {
    const chosen = choices?.patterns[pattern];
    if (!chosen || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      await create(chosen.name, selected);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  useKeyboard((key) => {
    if (key.eventType === "release") return;
    if (
      (key.ctrl || key.meta) &&
      key.name === "c" &&
      clipboard.copySelection()
    ) {
      key.preventDefault();
      return;
    }
    if (key.ctrl && key.name === "d") {
      key.preventDefault();
      if (!busy.current) onExit();
    } else if (key.name === "escape") {
      key.preventDefault();
      if (!busy.current) onBack();
    } else if (busy.current) return;
    else if (key.name === "tab") {
      key.preventDefault();
      setField((value) => 1 - value);
    } else if (key.ctrl && key.name === "s") {
      key.preventDefault();
      void submit();
    } else if (field === 1 && key.name === "return") {
      key.preventDefault();
      void submit();
    } else if (field === 1 && key.name === "space") {
      key.preventDefault();
      const id = choices?.plugins[plugin]?.id;
      if (id)
        setSelected((value) =>
          value.includes(id)
            ? value.filter((item) => item !== id)
            : [...value, id],
        );
    }
  });
  return (
    <box
      onMouseDown={clipboard.onMouseDown}
      width="100%"
      height="100%"
      padding={1}
      flexDirection="column"
      gap={1}
      backgroundColor={theme.background}
    >
      <text fg={theme.accent}>
        <b>{t("VETO / New session")}</b>
      </text>
      <text fg={theme.muted}>
        {t("Workspace")}: {workspace}
      </text>
      {choices && (
        <>
          <text fg={theme.text}>{t("Agent configuration")}</text>
          {choices.patterns.length ? (
            <select
              focused={field === 0 && !saving}
              height={Math.min(4, choices.patterns.length)}
              showDescription={false}
              options={choices.patterns.map((item) => ({
                name: `${item.name} (${item.model})`,
                description: item.model,
                value: item.name,
              }))}
              onChange={(index) => setPattern(index)}
              onSelect={() => setField(1)}
              textColor={theme.text}
              selectedBackgroundColor={theme.panel}
              selectedTextColor={theme.accent}
            />
          ) : (
            <text fg={theme.warning}>
              {t(
                "No Agent configuration exists. Create one in Web settings first.",
              )}
            </text>
          )}
          <text fg={theme.text}>{t("Plugins")}</text>
          {choices.plugins.length ? (
            <select
              focused={field === 1 && !saving}
              height={Math.min(5, choices.plugins.length)}
              showDescription={false}
              options={choices.plugins.map((item) => ({
                name: `${selected.includes(item.id) ? "[x]" : "[ ]"} ${item.name}`,
                description: item.id,
                value: item.id,
              }))}
              onChange={(index) => setPlugin(index)}
              textColor={theme.text}
              selectedBackgroundColor={theme.panel}
              selectedTextColor={theme.accent}
            />
          ) : (
            <text fg={theme.muted}>{t("No active plugins available.")}</text>
          )}
        </>
      )}
      <box flexGrow={1} />
      <TerminalStatus
        message={
          t(clipboard.status || error) ||
          (saving
            ? t("Creating...")
            : !choices
              ? t("Loading configurations...")
              : "")
        }
        error={!clipboard.status && !!error}
        shortcuts={t("Tab switch · Space toggle · Ctrl+S create · Esc back")}
      />
    </box>
  );
}
