import { theme } from "./theme";

/** Stable bottom feedback and shortcuts shared by the terminal's pages. */
export function TerminalStatus({
  message,
  shortcuts,
  error = false,
}: {
  message: string;
  shortcuts: string;
  error?: boolean;
}) {
  return (
    <box flexDirection="column" flexShrink={0}>
      {message && <text fg={error ? theme.error : theme.muted}>{message}</text>}
      <text fg={theme.muted}>{shortcuts}</text>
    </box>
  );
}
