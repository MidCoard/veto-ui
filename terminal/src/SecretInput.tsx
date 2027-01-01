import { useRef, useState } from "react";
import { useKeyboard, usePaste } from "@opentui/react";
import { theme } from "./theme";

/**
 * Password text never enters a renderable/edit buffer, transcript or history. Only bullets render.
 * Grapheme navigation keeps pasted CJK/emoji intact. The owning prompt unmounts this input on expiry.
 */
export function SecretInput({ onSubmit }: { onSubmit(value: string): void }) {
  const value = useRef<string[]>([]);
  const cursor = useRef(0);
  const [display, setDisplay] = useState({ size: 0, cursor: 0 });
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  function insert(text: string) {
    const parts = Array.from(
      segmenter.segment(text.replace(/[\x00-\x1f\x7f]/g, "")),
      (part) => part.segment,
    );
    value.current = [
      ...value.current.slice(0, cursor.current),
      ...parts,
      ...value.current.slice(cursor.current),
    ];
    cursor.current += parts.length;
  }
  usePaste((event) => {
    event.preventDefault();
    insert(new TextDecoder().decode(event.bytes));
    setDisplay({ size: value.current.length, cursor: cursor.current });
  });
  useKeyboard((key) => {
    if (key.defaultPrevented || key.eventType === "release") return;
    if (key.ctrl && ["c", "d"].includes(key.name)) return;
    key.preventDefault();
    if (key.name === "return") {
      const raw = value.current.join("");
      value.current = [];
      cursor.current = 0;
      onSubmit(raw);
    } else if (key.name === "backspace" && cursor.current > 0)
      value.current.splice(--cursor.current, 1);
    else if (key.name === "delete") value.current.splice(cursor.current, 1);
    else if (key.name === "left")
      cursor.current = Math.max(0, cursor.current - 1);
    else if (key.name === "right")
      cursor.current = Math.min(value.current.length, cursor.current + 1);
    else if (key.name === "home" || (key.ctrl && key.name === "a"))
      cursor.current = 0;
    else if (key.name === "end" || (key.ctrl && key.name === "e"))
      cursor.current = value.current.length;
    else if (key.ctrl && key.name === "u") {
      value.current.splice(0, cursor.current);
      cursor.current = 0;
    } else if (key.ctrl && key.name === "k")
      value.current.splice(cursor.current);
    else if (
      !key.ctrl &&
      !key.meta &&
      !key.option &&
      key.sequence &&
      !key.sequence.startsWith("\x1b")
    )
      insert(key.sequence);
    setDisplay({ size: value.current.length, cursor: cursor.current });
  });
  return (
    <text fg={theme.text}>
      {"•".repeat(display.cursor)}
      <span fg={theme.accent}>▏</span>
      {"•".repeat(display.size - display.cursor)}
    </text>
  );
}
