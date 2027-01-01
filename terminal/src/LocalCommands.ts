import type { ServerFrame } from "../../src/protocol";
import type { TerminalLanguage } from "./TerminalLanguage";

const commands = [
  {
    value: "/server",
    description: "Edit backend address",
    placeholder: "[host:port]",
  },
  {
    value: "/language",
    description: "Choose English or 中文",
    placeholder: "[en|zh]",
  },
  { value: "/new", description: "Create a session", placeholder: "" },
];

export function parseLanguage(value: string): TerminalLanguage {
  const normalized = value.trim().toLowerCase();
  if (["en", "english", "英文", "英语"].includes(normalized)) return "en";
  if (["zh", "zh-cn", "中文", "简体中文"].includes(normalized)) return "zh";
  throw new Error("Choose English or 中文 (en / zh).");
}

/** UI-owned commands share discoverability with backend-owned commands. */
export function localQuery(
  type: "hint" | "complete",
  raw: string,
):
  | Extract<ServerFrame, { type: "hint_result" | "complete_result" }>
  | undefined {
  const text = raw.trimStart();
  const command = commands.find(
    (item) => text === item.value || text.startsWith(item.value + " "),
  );
  if (type === "hint") {
    return command
      ? {
          type: "hint_result",
          seq: 0,
          hint: {
            placeholder: command.placeholder,
            description: command.description,
          },
        }
      : undefined;
  }
  if (!/\s/.test(text))
    return {
      type: "complete_result",
      seq: 0,
      candidates: commands
        .filter((item) => item.value.startsWith(text))
        .map((item) => ({
          value: item.value,
          description: item.description,
          group: null,
        })),
    };
  if (command?.value === "/language") {
    const prefix = text.slice(command.value.length).trimStart().toLowerCase();
    return {
      type: "complete_result",
      seq: 0,
      candidates: [
        { value: "en", description: "English", group: null },
        { value: "zh", description: "中文", group: null },
      ].filter((item) => item.value.startsWith(prefix)),
    };
  }
  return command
    ? { type: "complete_result", seq: 0, candidates: [] }
    : undefined;
}

/** Session labels are display values. Only canonical UUIDs can target a session. */
export function parseSessionId(value: string): string | undefined {
  const id = value.trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
    id,
  )
    ? id
    : undefined;
}

export function activateSessionCommand(sessionId: string): string {
  const id = parseSessionId(sessionId);
  if (!id) throw new Error("Enter a session ID from /session list.");
  return "/session activate " + id;
}
