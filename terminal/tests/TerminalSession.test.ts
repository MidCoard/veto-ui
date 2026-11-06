import { expect, test } from "bun:test";
import type { ServerFrame } from "../../src/protocol";
import { fixture, scope, approval } from "./fixtures";
import { TerminalSession } from "../src/TerminalSession";

const done = (seq: number): ServerFrame => ({
  type: "done",
  seq,
  scope,
  content: null,
  username: "user",
  turnNumber: 1,
  requestId: null,
});

test("only the matching final CancelResult settles a cancelled command and advances the FIFO", async () => {
  const { session, sent } = fixture();
  await session.submit("first");
  await session.submit("second");
  await session.cancel(undefined, 2);
  session.accept({ type: "cancel_result", seq: 999, status: "CANCELLED" });
  expect(session.getSnapshot().active).toBe(2);
  expect(sent.filter((frame) => frame.type === "request")).toHaveLength(1);
  session.accept(done(999));
  expect(session.getSnapshot().active).toBe(2);
  session.accept({ type: "cancel_result", seq: 3, status: "CANCELLED" });
  expect(session.getSnapshot().active).toBe(4);
  expect(sent.at(-1)).toMatchObject({ type: "request", raw: "second" });
  session.accept({ type: "cancel_result", seq: 3, status: "CANCELLED" });
  session.accept(done(2));
  expect(session.getSnapshot().active).toBe(4);
  expect(sent.filter((frame) => frame.type === "request")).toHaveLength(2);
});

test("normal completion winning cancellation cannot release the next command twice", async () => {
  const { session, sent } = fixture();
  await session.submit("first");
  await session.submit("second");
  await session.cancel(undefined, 2);
  session.accept(done(2));
  session.accept({
    type: "cancel_result",
    seq: 3,
    status: "NO_ACTIVE_REQUEST",
  });
  expect(session.getSnapshot().active).toBe(4);
  expect(sent.filter((frame) => frame.type === "request")).toHaveLength(2);
});

test("cancelled input clears only after settlement and keeps the terminal connected", async () => {
  const { session } = fixture();
  await session.submit("/login");
  const prompt = {
    type: "prompt",
    seq: 2,
    content: "Password",
    mask: true,
  } as const;
  session.accept(prompt);
  await session.cancel(prompt, 2);
  expect(session.getSnapshot()).toMatchObject({
    active: 2,
    interaction: prompt,
  });
  session.accept({ type: "cancel_result", seq: 3, status: "CANCELLED" });
  expect(session.getSnapshot()).toMatchObject({
    active: 0,
    interaction: undefined,
    connection: "connected",
    progress: "Ready",
  });
});

test("stale credential replies never echo or answer a replacement; approvals require offered choices", async () => {
  const { session, sent } = fixture();
  await session.submit("/login");
  session.accept({ ...approval, options: [...approval.options] });
  const prompt = {
    type: "prompt",
    seq: 2,
    content: "Password",
    mask: true,
  } as const;
  session.accept(prompt);
  const replacement = { ...prompt };
  session.accept(replacement);
  expect(await session.submit("private-secret", prompt)).toBe(false);
  expect(sent.some((frame) => frame.type === "input")).toBe(false);
  expect(await session.submit("private-secret", replacement)).toBe(true);
  const displayed = session.getSnapshot().interaction!;
  expect(await session.submit("invented-option", displayed)).toBe(false);
  await session.cancel(displayed, 2);
  expect(sent.at(-1)).toMatchObject({
    type: "veto_result",
    option: "ABORT_WRITE",
    callId: "call",
  });
  expect(JSON.stringify(session.getSnapshot())).not.toContain("private-secret");
  const oversized = "中".repeat(3000);
  const escaped = "\u0001".repeat(2000);
  await session.submit(oversized);
  await session.submit(escaped);
  await session.submit("ordinary command");
  expect(session.getSnapshot().history).toEqual(["ordinary command"]);
  expect(
    new TerminalSession([oversized, escaped, "/login", "saved"]).getSnapshot()
      .history,
  ).toEqual(["saved"]);
});

test("disconnect clears pending interactions and queued work without replay", async () => {
  const { session, sent } = fixture();
  await session.submit("first");
  await session.submit("second");
  session.accept({ ...approval, options: [...approval.options] });
  session.disconnected(new Error("Network closed"));
  expect(session.getSnapshot()).toMatchObject({
    connection: "disconnected",
    active: 0,
    queued: 0,
    interaction: undefined,
  });
  expect(await session.submit("third")).toBe(false);
  expect(sent).toHaveLength(1);
});

test("rejected cancellation keeps a command prompt answerable", async () => {
  const { session, sent } = fixture();
  await session.submit("/login");
  const prompt = {
    type: "prompt",
    seq: 2,
    content: "Password",
    mask: true,
  } as const;
  session.accept(prompt);
  await session.cancel(prompt, 2);
  session.accept({ type: "cancel_result", seq: 3, status: "REJECTED" });
  expect(session.getSnapshot().interaction).toBe(prompt);
  await session.submit("reply", prompt);
  expect(sent.at(-1)).toMatchObject({ type: "input", seq: 2 });
});

test("input history is private to each terminal and keeps only the last 100 entries", async () => {
  const first = fixture().session;
  const second = fixture().session;
  for (let i = 0; i < 105; i++) await first.submit(`/status ${i}`);
  expect(first.getSnapshot().history).toHaveLength(100);
  expect(first.getSnapshot().history[0]).toBe("/status 5");
  expect(second.getSnapshot().history).toEqual([]);
  await second.submit("/help");
  expect(first.getSnapshot().history.at(-1)).toBe("/status 104");
  expect(second.getSnapshot().history).toEqual(["/help"]);
});

test("success notices are informational and one request failure is displayed once", async () => {
  const { session } = fixture();
  session.inform("Created test session.");
  expect(session.getSnapshot().messages.at(-1)?.kind).toBe("info");
  await session.submit("hello");
  const failure = {
    ...done(0),
    type: "error",
    requestId: "request-1",
    content: "Task failed",
    code: null,
  } as ServerFrame;
  session.accept(failure);
  session.accept({ ...failure, seq: 2 } as ServerFrame);
  expect(
    session
      .getSnapshot()
      .messages.filter((message) => message.kind === "error"),
  ).toHaveLength(1);
  expect(session.getSnapshot().active).toBe(0);
  session.accept({ ...failure, requestId: "request-2" } as ServerFrame);
  expect(
    session
      .getSnapshot()
      .messages.filter((message) => message.kind === "error"),
  ).toHaveLength(2);
});
