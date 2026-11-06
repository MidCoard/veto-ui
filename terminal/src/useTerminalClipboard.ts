import { useEffect, useRef, useState } from "react";
import { useRenderer } from "@opentui/react";
import type { MouseEvent } from "@opentui/core";

/** One copy policy for transcript selections and focused input selections on every page. */
export function useTerminalClipboard(onCopy?: (text: string) => Promise<void>) {
  const renderer = useRenderer();
  const [status, setStatus] = useState("");
  const selectedText = useRef("");
  const selection = () =>
    renderer.getSelection()?.getSelectedText() ||
    renderer.currentFocusedEditor?.getSelectedText() ||
    "";
  useEffect(() => {
    const changed = () => {
      const text =
        renderer.getSelection()?.getSelectedText() ||
        renderer.currentFocusedEditor?.getSelectedText() ||
        "";
      if (text !== selectedText.current) setStatus("");
      selectedText.current = text;
    };
    renderer.on("selection", changed);
    return () => {
      renderer.off("selection", changed);
    };
  }, [renderer]);
  const copySelection = () => {
    const text = selection();
    if (!text) return false;
    const originalSelection = renderer.getSelection();
    const editor = renderer.currentFocusedEditor;
    setStatus("");
    void Promise.resolve()
      .then(() => {
        if (!onCopy) throw new Error("Clipboard unavailable");
        return onCopy(text);
      })
      .then(() => {
        if (
          renderer.getSelection() === originalSelection &&
          selection() === text &&
          renderer.currentFocusedEditor === editor
        ) {
          renderer.clearSelection();
          editor?.clearSelection();
        }
        setStatus("");
      })
      .catch(() => setStatus("Copy failed. Selection kept."));
    return true;
  };
  const onMouseDown = (event: MouseEvent) => {
    if (event.button === 2 && copySelection()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  return { status, copySelection, onMouseDown };
}
