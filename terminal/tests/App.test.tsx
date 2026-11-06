import { parseLanguage } from "../src/LocalCommands";
import { NewSessionView } from "../src/NewSessionView";
import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { App } from "../src/App";
import { fixture, scope, approval } from "./fixtures";
import { TerminalSession } from "../src/TerminalSession";
import type { ServerFrame } from "../../src/protocol";

test("disconnected view retains recovery guidance and hides unavailable command shortcuts", async () => {
  const session = new TerminalSession();
  session.disconnected(
    new Error(
      "Cannot connect to Veto backend.\nAddress: ws://127.0.0.1:8443/ws/veto/terminal\nCheck that the backend is running.",
    ),
  );
  let exited = false;
  let attempts = 0;
  const settingsFields: (string | undefined)[] = [];
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App
        session={session}
        workspace="."
        debug={false}
        onExit={() => {
          exited = true;
        }}
        onReconnect={() => {
          attempts++;
          session.connecting();
        }}
        onPreference={(field) => {
          settingsFields.push(field);
        }}
      />,
      { width: 60, height: 20, exitOnCtrlC: false },
    );
    await view.flush();
  });
  try {
    await act(async () => {
      await view.flush();
    });
    const screen = view.captureCharFrame();
    expect(screen).toContain("Cannot connect to Veto backend.");
    expect(screen).toContain("ws://127.0.0.1:8443/ws/veto/terminal");
    expect(screen).not.toContain("Enter send");
    expect(screen).not.toContain("Ctrl+C cancel");
    expect(screen).toContain("R reconnect");
    expect(screen).toContain("S server");
    await act(async () => {
      view.mockInput.pressKey("s");
      await view.flush();
    });
    expect(settingsFields).toEqual(["address"]);
    await act(async () => {
      view.mockInput.pressKey("l");
      await view.flush();
    });
    expect(settingsFields).toEqual(["address", "language"]);
    await act(async () => {
      view.mockInput.pressKey("r");
      await view.flush();
    });
    expect(attempts).toBe(1);
    expect(view.captureCharFrame().match(/Connecting/g)?.length).toBe(1);
    await act(async () => {
      view.mockInput.pressKey("s");
      await view.flush();
    });
    expect(settingsFields).toEqual(["address", "language"]);
    await act(async () => {
      view.mockInput.pressKey("r");
      await view.flush();
    });
    expect(attempts).toBe(1);
    await act(async () => {
      view.mockInput.pressKey("d", { ctrl: true });
      await view.flush();
    });
    expect(exited).toBe(true);
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("Ctrl+C stays pending until final cancellation and leaves the rendered terminal usable", async () => {
  const { session, sent } = fixture();
  let exited = false;
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App
        session={session}
        workspace="."
        debug={false}
        onExit={() => {
          exited = true;
        }}
      />,
      { width: 60, height: 20, exitOnCtrlC: false },
    );
    await session.submit("work");
    await view.flush();
  });
  try {
    await act(async () => {
      view.mockInput.pressCtrlC();
      await view.flush();
    });
    expect(sent.at(-1)).toMatchObject({ type: "cancel", seq: 3, targetSeq: 2 });
    expect(view.captureCharFrame()).toContain("Cancellation requested");
    expect(session.getSnapshot().active).toBe(2);
    expect(exited).toBe(false);
    await act(async () => {
      session.accept({ type: "cancel_result", seq: 3, status: "CANCELLED" });
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("Command cancelled.");
    expect(session.getSnapshot().active).toBe(0);
    expect(exited).toBe(false);
    await act(async () => {
      await view.mockInput.typeText("next");
      view.mockInput.pressEnter();
      await view.flush();
    });
    expect(sent.at(-1)).toMatchObject({ type: "request", raw: "next", seq: 4 });
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("full-screen streaming preserves input; password paste never renders; narrow resize stays usable", async () => {
  const { session, sent } = fixture();
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App
        session={session}
        workspace="D:/workspace"
        debug={false}
        onExit={() => {}}
      />,
      { width: 90, height: 28, exitOnCtrlC: false },
    );
  });
  try {
    await act(async () => {
      for (const text of ["Session Status", "  User: demo"]) {
        session.accept({
          type: "delta",
          sequence: 0,
          emittedAt: "2026-10-28T00:00:00Z",
          scope: { type: "global", userId: null, session: null, agent: null },
          data: { type: "message", text, turnNumber: -1 },
        });
      }
      await view.flush();
    });
    const commandLines = view.captureCharFrame().split("\n");
    const statusLine = commandLines.findIndex((line) =>
      line.includes("Session Status"),
    );
    expect(statusLine).toBeGreaterThanOrEqual(0);
    expect(commandLines[statusLine + 1]).toContain("User: demo");
    await act(async () => {
      await view.mockInput.typeText("/login");
    });
    await act(async () => {
      view.mockInput.pressEnter();
    });
    await view.waitFor(() => sent.length === 1);
    await act(async () => {
      session.accept({
        type: "delta",
        sequence: 1,
        emittedAt: "2026-10-27T00:00:00Z",
        scope,
        data: {
          type: "message",
          text: "**Ready** for 中文 input",
          turnNumber: 1,
        },
      });
      session.accept({
        type: "prompt",
        seq: 2,
        content: "Password",
        mask: true,
      });
    });
    await act(async () => {
      await view.flush();
    });
    await act(async () => {
      await view.mockInput.pasteBracketedText("not-a-real-password中文");
    });
    await act(async () => {
      await view.flush();
    });
    const masked = view.captureCharFrame();
    expect(masked).toContain("Password");
    expect(masked).toContain("•");
    expect(masked).not.toContain("hidden");
    expect(masked).not.toContain("已隐藏");
    expect(masked.match(/Enter confirm/g)?.length).toBe(1);
    expect(masked).not.toContain("Enter send");
    expect(masked).not.toContain("not-a-real-password");
    await act(async () => {
      view.mockInput.pressEnter();
    });
    await view.waitFor(() => sent.some((frame) => frame.type === "input"));
    expect(sent.at(-1)).toMatchObject({
      type: "input",
      raw: "not-a-real-password中文",
    });
    expect(session.getSnapshot().history).toEqual([]);
    await act(async () => {
      await view.mockInput.typeText("draft stays");
      session.accept({
        type: "delta",
        sequence: 2,
        emittedAt: "2026-10-27T00:00:01Z",
        scope,
        data: { type: "message", text: "\nStreaming update.", turnNumber: 1 },
      });
    });
    await act(async () => {
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("draft stays");
    await act(async () => {
      view.resize(48, 18);
    });
    await act(async () => {
      await view.flush();
    });
    const narrow = view.captureCharFrame();
    expect(narrow).toContain("VETO");
    expect(narrow).toContain("Ctrl+D exit");
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
}, 20_000);

test("typing and Tab in one input batch apply completion to the current editor", async () => {
  const { session, sent } = fixture();
  session.query = async () => ({
    type: "complete_result",
    seq: 10,
    candidates: [{ value: "/status", description: null, group: null }],
  });
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App session={session} workspace="." debug={false} onExit={() => {}} />,
      { width: 90, height: 25, exitOnCtrlC: false },
    );
  });
  try {
    await act(async () => {
      for (const character of "/sta") view.mockInput.pressKey(character);
      view.mockInput.pressTab();
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("/status");
    await act(async () => {
      view.mockInput.pressEnter();
      await view.flush();
    });
    expect(sent).toContainEqual(
      expect.objectContaining({ type: "request", raw: "/status " }),
    );
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("Tab cycles argument completions without erasing the command; stale replies leave later input alone", async () => {
  const session = new TerminalSession();
  let seq = 1;
  const waiting =
    Promise.withResolvers<Extract<ServerFrame, { seq: number }>>();
  session.bind({
    nextSequence: () => ++seq,
    send: async () => {},
    query: async (type, raw) => {
      if (type === "hint")
        return {
          type: "hint_result",
          seq: 10,
          hint: { description: null, placeholder: null },
        };
      if (raw === "/late") return waiting.promise;
      return {
        type: "complete_result",
        seq: 11,
        candidates: [
          {
            value: "中文 workspace",
            description: "First workspace",
            group: null,
          },
          { value: "second", description: null, group: null },
        ],
      };
    },
  });
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App session={session} workspace="." debug={false} onExit={() => {}} />,
      { width: 90, height: 25, exitOnCtrlC: false },
    );
  });
  try {
    await act(async () => {
      await view.mockInput.typeText("/session open 中");
      view.mockInput.pressTab();
    });
    await act(async () => {
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain('/session open "中文 workspace"');
    await act(async () => {
      view.mockInput.pressTab();
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("/session open second");
    await act(async () => {
      view.mockInput.pressKey("u", { ctrl: true });
      await view.mockInput.typeText("/late");
      view.mockInput.pressTab();
    });
    await act(async () => {
      await view.mockInput.typeText("r");
      waiting.resolve({
        type: "complete_result",
        seq: 12,
        candidates: [{ value: "/wrong", description: null, group: null }],
      });
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("/later");
    expect(view.captureCharFrame()).not.toContain("/wrong");
    await act(async () => {
      session.accept({ ...approval, options: [...approval.options] });
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("APPROVAL");
    await act(async () => {
      view.mockInput.pressCtrlC();
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("/later");
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("new session offers named choices and explicit plugins without command syntax", async () => {
  let created: unknown;
  let copiedWorkspace = "";
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <NewSessionView
        onCopy={async (text) => {
          copiedWorkspace = text;
        }}
        workspace="D:/project"
        load={async () => ({
          patterns: [{ name: "Coding", model: "example-model" }],
          plugins: [
            { id: "provider", name: "Model provider", active: true },
            { id: "disabled", name: "Disabled plugin", active: false },
          ],
        })}
        create={async (pattern, plugins) => {
          created = { pattern, plugins };
        }}
        onBack={() => {}}
        onExit={() => {}}
      />,
      { width: 80, height: 28, exitOnCtrlC: false },
    );
  });
  try {
    await act(async () => {
      await view.flush();
    });
    const screen = view.captureCharFrame();
    expect(screen).toContain("New session");
    expect(screen).toContain("D:/project");
    expect(screen).toContain("Coding");
    expect(screen).toContain("[x] Model provider");
    expect(screen).not.toContain("Disabled plugin");
    const rows = screen.split("\n");
    const y = rows.findIndex((line) => line.includes("D:/project"));
    const x = rows[y]!.indexOf("D:/project");
    await act(async () => {
      await view.mockMouse.drag(x, y, x + 9, y);
      view.mockInput.pressCtrlC();
      await view.flush();
    });
    expect(copiedWorkspace).toBe("D:/project");
    await act(async () => {
      view.renderer.clearSelection();
      await view.flush();
    });

    await act(async () => {
      view.mockInput.pressKey("s", { ctrl: true });
      await view.flush();
    });
    expect(created).toEqual({ pattern: "Coding", plugins: ["provider"] });
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("mouse selection copies before Ctrl+C cancellation, including right click and copy failure", async () => {
  const { session, sent } = fixture();
  let copied = "";
  let failCopy = false;
  let copies = 0;
  let exited = false;
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App
        session={session}
        workspace="."
        debug={false}
        onExit={() => {
          exited = true;
        }}
        onCopy={async (text) => {
          copies++;
          if (failCopy) throw new Error("Unavailable");
          copied = text;
        }}
      />,
      { width: 80, height: 24, exitOnCtrlC: false },
    );
    session.report("Copy this output");
    await session.submit("work");
  });
  try {
    await act(async () => {
      await view.flush();
    });
    expect(view.captureCharFrame()).not.toContain("turn 0");
    expect(view.captureCharFrame().indexOf("Working")).toBeGreaterThan(
      view.captureCharFrame().indexOf("Ask Veto"),
    );
    const lines = view.captureCharFrame().split("\n");
    const y = lines.findIndex((line) => line.includes("Copy this output"));
    const x = lines[y]!.indexOf("Copy this output");
    expect(y).toBeGreaterThan(0);
    await act(async () => {
      await view.mockMouse.drag(x, y, x + 15, y);
      await view.flush();
    });
    expect(view.renderer.getSelection()?.getSelectedText()).toContain(
      "Copy this output",
    );
    await act(async () => {
      view.mockInput.pressCtrlC();
      await view.flush();
    });
    expect(copied).toContain("Copy this output");
    expect(sent.filter((frame) => frame.type === "cancel")).toHaveLength(0);
    expect(exited).toBe(false);
    expect(view.renderer.getSelection()?.getSelectedText() ?? "").toBe("");
    await act(async () => {
      await view.mockMouse.drag(x, y, x + 15, y);
      await view.mockMouse.click(x, y, 2);
      await view.flush();
    });
    expect(copies).toBe(2);
    failCopy = true;
    await act(async () => {
      await view.mockMouse.drag(x, y, x + 15, y);
      view.mockInput.pressCtrlC();
      await view.flush();
    });
    expect(sent.filter((frame) => frame.type === "cancel")).toHaveLength(0);
    await act(async () => {
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("Copy failed");
    await act(async () => {
      view.renderer.clearSelection();
      view.mockInput.pressCtrlC();
      await view.flush();
    });
    expect(sent.at(-1)).toMatchObject({ type: "cancel" });
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("inline preferences prefill the normal editor and keep F2 inactive", async () => {
  const session = new TerminalSession();
  session.disconnected();
  const reply = session.input("Backend address:", {
    initial: "http://127.0.0.1:8443",
  });
  let selected = false;
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App
        session={session}
        workspace="."
        debug={false}
        onExit={() => {}}
        onPreference={() => {
          selected = true;
        }}
      />,
      { width: 80, height: 24, exitOnCtrlC: false },
    );
    await view.flush();
  });
  try {
    await act(async () => {
      await view.flush();
    });
    expect(view.captureCharFrame()).toContain("http://127.0.0.1:8443");
    expect(view.captureCharFrame()).not.toContain("F2");
    await act(async () => {
      view.mockInput.pressKey("F2");
      await view.flush();
    });
    expect(selected).toBe(false);
    await act(async () => {
      view.mockInput.pressEnter();
      await view.flush();
    });
    expect(await reply).toBe("http://127.0.0.1:8443");
    expect(session.getSnapshot().history).toEqual([]);
    expect(session.getSnapshot().messages).toEqual([]);
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("arrow history restores draft and leaves multiline editing alone", async () => {
  const { session } = fixture();
  await session.submit("/status");
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App session={session} workspace="." debug={false} onExit={() => {}} />,
      { width: 100, height: 25, exitOnCtrlC: false },
    );
    await view.flush();
  });
  try {
    await act(async () => {
      await view.mockInput.typeText("draft");
      view.mockInput.pressArrow("up");
      await view.flush();
    });
    expect(view.renderer.currentFocusedEditor?.plainText).toBe("/status");
    await act(async () => {
      view.mockInput.pressArrow("down");
      await view.flush();
    });
    expect(view.renderer.currentFocusedEditor?.plainText).toBe("draft");
    await act(async () => {
      await view.mockInput.pasteBracketedText("\nsecond");
      view.mockInput.pressArrow("up");
      await view.flush();
    });
    expect(view.renderer.currentFocusedEditor?.plainText).toBe("draft\nsecond");
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("invalid local input stays editable and cancellation is not an error", async () => {
  const { session } = fixture();
  const reply = session.input("Language / 语言:", {
    initial: "zh",
    completionPrefix: "/language ",
    validate: parseLanguage,
  });
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App session={session} workspace="." debug={false} onExit={() => {}} />,
      { width: 100, height: 25, exitOnCtrlC: false },
    );
    await view.flush();
  });
  try {
    await act(async () => {
      view.mockInput.pressKey("u", { ctrl: true });
      await view.mockInput.typeText("invalid");
      view.mockInput.pressEnter();
      await view.flush();
    });
    await act(async () => {
      await view.flush();
    });
    expect(view.renderer.currentFocusedEditor?.plainText).toBe("invalid");
    expect(view.captureCharFrame()).toContain("Choose English or 中文");
    expect(session.getSnapshot().messages).toEqual([]);
    await act(async () => {
      session.disconnected();
      await view.flush();
    });
    expect(view.renderer.currentFocusedEditor?.plainText).toBe("invalid");
    await act(async () => {
      view.mockInput.pressCtrlC();
      await view.flush();
    });
    expect(await reply).toBeUndefined();
    expect(session.getSnapshot().inputError).toBeUndefined();
    expect(session.getSnapshot().messages).toEqual([]);
    expect(parseLanguage("中文")).toBe("zh");
    expect(parseLanguage("English")).toBe("en");
    const hint = await session.query("hint", "/session resume ");
    expect(hint).toMatchObject({
      type: "hint_result",
      hint: { placeholder: "<UUID>" },
    });
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});

test("slash typing shows five suggestions before Tab and cycles onto the next page", async () => {
  const { session } = fixture();
  session.query = async (type) =>
    type === "hint"
      ? {
          type: "hint_result",
          seq: 1,
          hint: { placeholder: "<command>", description: null },
        }
      : {
          type: "complete_result",
          seq: 2,
          candidates: Array.from({ length: 7 }, (_, i) => ({
            value: `/choice${i}`,
            description: `Command ${i}`,
            group: null,
          })),
        };
  let view!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    view = await testRender(
      <App session={session} workspace="." debug={false} onExit={() => {}} />,
      { width: 60, height: 20, exitOnCtrlC: false },
    );
    await view.flush();
  });
  try {
    await act(async () => {
      await view.mockInput.typeText("/");
      await view.flush();
    });
    await act(async () => {
      await Bun.sleep(200);
      await view.flush();
    });
    await act(async () => {
      await view.flush();
    });
    const first = view.captureCharFrame();
    for (let i = 0; i < 5; i++) expect(first).toContain(`/choice${i}`);
    expect(first).not.toContain("/choice5");
    expect(first).toContain("<command>");
    expect(view.renderer.currentFocusedEditor?.plainText).toBe("/");
    await act(async () => {
      for (let i = 0; i < 6; i++) view.mockInput.pressTab();
      await view.flush();
    });
    expect(view.renderer.currentFocusedEditor?.plainText).toBe("/choice5 ");
    await act(async () => {
      await view.flush();
    });
    const second = view.captureCharFrame();
    expect(second).toContain("/choice5");
    expect(second).toContain("/choice6");
    expect(second).toContain("2/2");
    expect(second).not.toContain("/choice0");
  } finally {
    await act(async () => {
      await view.dispose();
    });
  }
});
