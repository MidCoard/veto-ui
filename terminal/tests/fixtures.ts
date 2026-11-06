import type { ClientFrame } from "../../src/protocol";
import { TerminalSession } from "../src/TerminalSession";

export const scope = {
  type: "agent",
  userId: "u",
  session: "s",
  agent: "a",
} as const;
export const approval = {
  type: "veto",
  seq: 12,
  scope,
  callId: "call",
  tool: "WriteFile",
  scenario: "WRITE",
  options: ["ALLOW", "ABORT_WRITE"],
  args: { path: "report.txt" },
  danger: "ELEVATED",
  relevance: "HIGH",
} as const;
export function fixture() {
  const sent: ClientFrame[] = [];
  let seq = 2;
  const session = new TerminalSession();
  session.bind({
    nextSequence: () => seq++,
    send: async (frame) => {
      sent.push(frame);
    },
    query: async () => {
      throw new Error("No query handler");
    },
  });
  return { session, sent };
}
