import { translator, type TerminalLanguage } from "./TerminalLanguage";
import { useEffect, useRef, useState } from "react";
import { useKeyboard } from "@opentui/react";
import type { TextareaRenderable } from "@opentui/core";
import type { TerminalSession, Interaction } from "./TerminalSession";
import { theme } from "./theme";

const COMPLETION_PAGE_SIZE = 5;

interface EditorProps {
  language?: TerminalLanguage;
  session: TerminalSession;
  interaction?: Interaction;
  initial: string;
  history: readonly string[];
  onDraft(value: string): void;
  onCommand(value: string): void;
}

/** OpenTUI owns ordinary editing. Query generations keep asynchronous hints/completion current. */
export function CommandEditor({
  language = "en",
  session,
  interaction,
  initial,
  history,
  onDraft,
  onCommand,
}: EditorProps) {
  const editor = useRef<TextareaRenderable | null>(null);
  const [raw, setRaw] = useState(initial);
  const [hint, setHint] = useState("");
  const [completionView, setCompletionView] = useState<
    | { values: { value: string; description: string | null }[]; index: number }
    | undefined
  >();
  const completion = useRef<
    | {
        values: { value: string; description: string | null }[];
        index: number;
        raw: string;
        cursor: number;
        text: string;
        selectedCursor: number;
      }
    | undefined
  >(undefined);
  const generation = useRef(0);
  const historyIndex = useRef(history.length);
  const draft = useRef(initial);
  const sending = useRef(false);
  useEffect(() => {
    if (editor.current)
      editor.current.cursorOffset = editor.current.editBuffer.measureText(
        editor.current.plainText,
      );
  }, []);
  useEffect(() => {
    const revision = generation.current;
    if (completion.current?.text !== raw) setCompletionView(undefined);
    setHint("");
    if (
      (interaction && !interaction.completionPrefix) ||
      !(interaction?.completionPrefix ?? "")
        .concat(raw)
        .trimStart()
        .startsWith("/")
    )
      return;
    const timer = setTimeout(() => {
      const text = editor.current?.plainText ?? raw;
      const cursor = editor.current?.cursorOffset ?? 0;
      const prefix = editor.current?.editBuffer.getTextRange(0, cursor) ?? raw;
      void session
        .query("hint", (interaction?.completionPrefix ?? "") + text)
        .then((frame) => {
          if (revision === generation.current && frame?.type === "hint_result")
            setHint(
              [frame.hint.placeholder, frame.hint.description]
                .filter(Boolean)
                .join(" — "),
            );
        })
        .catch(() => {
          /* Advisory hint failures leave input usable. */
        });
      // Keep the original candidate set while Tab cycles it; typing starts a fresh query.
      if (completion.current?.text === text && completion.current.index >= 0)
        return;
      void session
        .query("complete", (interaction?.completionPrefix ?? "") + prefix)
        .then((frame) => {
          if (
            revision !== generation.current ||
            frame?.type !== "complete_result" ||
            editor.current?.plainText !== text ||
            editor.current?.cursorOffset !== cursor
          )
            return;
          const values = frame.candidates.filter((item) => item !== null);
          completion.current = values.length
            ? {
                values,
                index: -1,
                raw: text,
                cursor: prefix.length,
                text,
                selectedCursor: cursor,
              }
            : undefined;
          setCompletionView(completion.current);
        })
        .catch(() => {
          /* The editor remains usable if suggestions are unavailable. */
        });
    }, 120);
    return () => {
      clearTimeout(timer);
    };
  }, [raw, interaction, session]);
  useEffect(
    () => () => {
      ++generation.current;
    },
    [],
  );
  useKeyboard((key) => {
    if (key.defaultPrevented || (interaction && !interaction.completionPrefix))
      return;
    if (key.name === "tab") {
      const text = editor.current?.plainText ?? "";
      if (
        !((interaction?.completionPrefix ?? "") + text)
          .trimStart()
          .startsWith("/")
      )
        return;
      key.preventDefault();
      const cursor = editor.current?.cursorOffset ?? 0;
      const current = completion.current;
      if (
        current &&
        text === current.text &&
        cursor === current.selectedCursor
      ) {
        chooseCompletion(
          key.shift && current.index < 0
            ? current.values.length - 1
            : current.index + (key.shift ? -1 : 1),
        );
        return;
      }
      const prefix = editor.current?.editBuffer.getTextRange(0, cursor) ?? "";
      void session
        .query("complete", (interaction?.completionPrefix ?? "") + prefix)
        .then((frame) => {
          // Native content-change callbacks can arrive after Tab in the same input batch.
          // Compare the actual editor contents, not the notification count.
          if (
            frame?.type !== "complete_result" ||
            editor.current?.plainText !== text ||
            editor.current?.cursorOffset !== cursor
          )
            return;
          const values = frame.candidates.filter((item) => item !== null);
          if (!values.length) {
            setHint("No matching completion.");
            return;
          }
          completion.current = {
            values,
            index: 0,
            raw: text,
            cursor: prefix.length,
            text,
            selectedCursor: cursor,
          };
          chooseCompletion(0);
        })
        .catch(() => {
          if (
            editor.current?.plainText === text &&
            editor.current?.cursorOffset === cursor
          )
            setHint("Completion unavailable; continue typing.");
        });
    } else if (
      !interaction &&
      ((key.ctrl && (key.name === "p" || key.name === "n")) ||
        (!key.ctrl &&
          !key.shift &&
          !key.meta &&
          (key.name === "up" || key.name === "down") &&
          !editor.current?.plainText.includes("\n")))
    ) {
      key.preventDefault();
      if (historyIndex.current === history.length)
        draft.current = editor.current?.plainText ?? "";
      historyIndex.current = Math.max(
        0,
        Math.min(
          history.length,
          historyIndex.current +
            (key.name === "p" || key.name === "up" ? -1 : 1),
        ),
      );
      editor.current?.setText(history[historyIndex.current] ?? draft.current);
      if (editor.current)
        editor.current.cursorOffset = editor.current.editBuffer.measureText(
          editor.current.plainText,
        );
    }
  });
  function chooseCompletion(index: number) {
    const current = completion.current;
    if (!current || !editor.current) return;
    current.index = (index + current.values.length) % current.values.length;
    const candidate = current.values[current.index]!;
    // Replace the current argument, preserving surrounding arguments and quoted words.
    let start = 0,
      end = current.raw.length,
      quote = "",
      escaped = false;
    for (let i = 0; i < current.raw.length; i++) {
      const character = current.raw[i]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (character === "\\") {
        escaped = true;
        continue;
      }
      if (quote) {
        if (character === quote) quote = "";
        continue;
      }
      if (character === '"' || character === "'") {
        quote = character;
        continue;
      }
      if (/\s/.test(character)) {
        if (i < current.cursor) start = i + 1;
        else {
          end = i;
          break;
        }
      }
    }
    const value = /\s/.test(candidate.value)
      ? JSON.stringify(candidate.value)
      : candidate.value;
    const beforeCursor =
      current.raw.slice(0, start) +
      value +
      (end === current.raw.length ? " " : "");
    current.text = beforeCursor + current.raw.slice(end);
    current.selectedCursor =
      editor.current.editBuffer.measureText(beforeCursor);
    editor.current.setText(current.text);
    editor.current.cursorOffset = current.selectedCursor;
    setCompletionView({ values: current.values, index: current.index });
  }

  async function submit() {
    if (sending.current) return;
    const text = editor.current?.plainText ?? "";
    sending.current = true;
    try {
      if (await session.submit(text, interaction)) {
        if (!interaction) onCommand(text);
        editor.current?.setText("");
        historyIndex.current = session.getSnapshot().history.length;
      }
    } finally {
      sending.current = false;
    }
  }
  const pageStart =
    Math.floor(Math.max(0, completionView?.index ?? 0) / COMPLETION_PAGE_SIZE) *
    COMPLETION_PAGE_SIZE;
  return (
    <box flexDirection="column">
      <textarea
        ref={editor}
        focused
        minHeight={2}
        maxHeight={6}
        initialValue={initial}
        backgroundColor={theme.panel}
        textColor={theme.text}
        focusedBackgroundColor={theme.panel}
        placeholder={
          interaction
            ? translator(language)("Type your reply…")
            : translator(language)("Ask Veto, or type /help")
        }
        keyBindings={[
          { name: "return", action: "submit" },
          { name: "return", shift: true, action: "newline" },
        ]}
        onContentChange={() => {
          const text = editor.current?.plainText ?? "";
          ++generation.current;
          if (completion.current?.text !== text) {
            completion.current = undefined;
            setCompletionView(undefined);
          }
          setRaw(text);
          if (!interaction) onDraft(text);
        }}
        onSubmit={() => {
          void submit();
        }}
      />
      {completionView && (
        <box flexDirection="column" flexShrink={0}>
          {completionView.values
            .slice(pageStart, pageStart + COMPLETION_PAGE_SIZE)
            .map((candidate, row) => {
              const index = pageStart + row;
              return (
                <text
                  key={candidate.value}
                  height={1}
                  wrapMode="none"
                  fg={
                    index === completionView.index ? theme.accent : theme.muted
                  }
                >
                  {index === completionView.index ? "› " : "  "}
                  {candidate.value}
                  {candidate.description ? ` — ${candidate.description}` : ""}
                </text>
              );
            })}
          {completionView.values.length > COMPLETION_PAGE_SIZE && (
            <text fg={theme.muted}>
              {pageStart / COMPLETION_PAGE_SIZE + 1}/
              {Math.ceil(completionView.values.length / COMPLETION_PAGE_SIZE)}
            </text>
          )}
        </box>
      )}
      {hint && <text fg={theme.muted}>{hint}</text>}
    </box>
  );
}
