import { launchOptions } from "../src/TerminalConfiguration";
import { expect, test } from "bun:test";
import {
  BackendProfiles,
  backendOrigin,
  localBackend,
} from "../src/BackendProfile";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TerminalSession } from "../src/TerminalSession";

test("backend identities normalize origins and reject plaintext remote or credential-bearing URLs", () => {
  expect(backendOrigin("https://EXAMPLE.com:443/")).toBe("https://example.com");
  expect(backendOrigin("http://127.0.0.2:8443/")).toBe("http://127.0.0.2:8443");
  expect(localBackend("https://example.com")).toBe(false);
  expect(backendOrigin("127.0.0.1:8443")).toBe("http://127.0.0.1:8443");
  expect(backendOrigin("localhost:8443")).toBe("http://localhost:8443");
  expect(backendOrigin("[::1]:8443")).toBe("http://[::1]:8443");
  expect(backendOrigin("remote.example:8443")).toBe(
    "https://remote.example:8443",
  );
  for (const url of [
    "ws://127.0.0.1:8443/ws/veto/terminal",
    "http://example.com",
    "https://name:secret@example.com",
    "https://example.com/?token=x",
    "https://example.com/path",
  ])
    expect(() => backendOrigin(url)).toThrow();
});

test("local credential prompts work before connection and never enter command history/transcript", async () => {
  const session = new TerminalSession();
  const pending = session.input("Password:", { mask: true });
  const prompt = session.getSnapshot().interaction;
  expect(prompt).toMatchObject({ type: "prompt", mask: true });
  await session.submit("fixture-password", prompt);
  expect(await pending).toBe("fixture-password");
  expect(session.getSnapshot().history).toEqual([]);
  expect(session.getSnapshot().messages).toEqual([]);
  expect(session.getSnapshot().interaction).toBeUndefined();
});

test("persisted credentials and session selections remain isolated by origin and account", async () => {
  const root = resolve(
    process.env.TEMP ??
      "D:/IdeaProjects/veto/work/tmp/terminal-auth-profile-tests",
  );
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, "terminal-profile-"));
  try {
    const first = "https://first.example";
    const second = "https://second.example";
    const synthetic = "synthetic-test-token-no-account-access";
    const profile = new BackendProfiles(directory);
    await profile.saveToken(first, synthetic);
    await profile.saveSession(
      first,
      "/work",
      "account-a",
      "00000000-0000-4000-8000-000000000001",
    );
    await profile.saveSession(
      first,
      "/work",
      "account-b",
      "00000000-0000-4000-8000-000000000002",
    );
    const reopened = new BackendProfiles(directory);
    expect(await reopened.token(first)).toBe(synthetic);
    expect(await reopened.token(second)).toBeUndefined();
    expect(await reopened.session(first, "/work", "account-a")).toBe(
      "00000000-0000-4000-8000-000000000001",
    );
    expect(await reopened.session(first, "/work", "account-b")).toBe(
      "00000000-0000-4000-8000-000000000002",
    );
    expect(
      await reopened.session(second, "/work", "account-a"),
    ).toBeUndefined();
    await reopened.saveSession(first, "/work", "account-a");
    expect(await reopened.session(first, "/work", "account-a")).toBeUndefined();
    expect(await reopened.session(first, "/work", "account-b")).toBe(
      "00000000-0000-4000-8000-000000000002",
    );
    if (process.platform === "win32") {
      for (const file of await readdir(directory))
        expect(await readFile(join(directory, file), "utf8")).not.toContain(
          synthetic,
        );
    }
    await reopened.saveToken(first);
    expect(await reopened.token(first)).toBeUndefined();
  } finally {
    await rm(directory, { recursive: true });
  }
}, 30000);

test("saved address never fixes the workspace; launch cwd and CLI overrides are independent", async () => {
  const directory = await mkdtemp(
    join(process.env.TEMP!, "terminal-defaults-"),
  );
  try {
    const profiles = new BackendProfiles(directory);
    expect(await profiles.defaults()).toBeUndefined();
    const defaults = {
      address: "https://first.example",
      language: "zh" as const,
    };
    await profiles.saveDefaults(defaults);
    expect(await new BackendProfiles(directory).defaults()).toEqual(defaults);
    expect(launchOptions(defaults, {}, directory)).toEqual({
      address: defaults.address,
      workspace: directory,
      debug: false,
    });
    expect(
      launchOptions(
        defaults,
        {
          address: "https://second.example",
          workspace: "/remote",
          debug: true,
        },
        directory,
      ),
    ).toEqual({
      address: "https://second.example",
      workspace: "/remote",
      debug: true,
    });
    expect(await profiles.defaults()).toEqual(defaults);
    expect(
      launchOptions({ address: "http://localhost:8443" }, {}, directory)
        .workspace,
    ).toBe(directory);
    const edited = { address: "https://second.example" };
    await profiles.saveDefaults(edited);
    expect(await new BackendProfiles(directory).defaults()).toEqual(edited);
  } finally {
    await rm(directory, { recursive: true });
  }
});
