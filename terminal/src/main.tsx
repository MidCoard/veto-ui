import {
  activateSessionCommand,
  parseLanguage,
  parseSessionId,
} from "./LocalCommands";
import { translator, systemLanguage } from "./TerminalLanguage";
import { NewSessionView, type SessionChoices } from "./NewSessionView";
import { launchOptions } from "./TerminalConfiguration";
import { parseArgs } from "node:util";
import { stat } from "node:fs/promises";
import {
  createCliRenderer,
  createHostClipboard,
  createClipboard,
  createRendererClipboardAdapter,
} from "@opentui/core";
import { createRoot } from "@opentui/react";
import { ProtocolClient } from "./ProtocolClient";
import { TerminalSession } from "./TerminalSession";
import { App } from "./App";
import { version } from "../package.json";
import { BackendProfiles, backendOrigin, localBackend } from "./BackendProfile";

const help = `Veto terminal ${version}
Usage: veto [--workspace PATH] [--address https://HOST:PORT] [--debug]
  -w, --workspace  Override launch directory for this invocation
  -a, --address    Override the saved backend origin for this launch
  -d, --debug      Expand tool output for this launch
      --no-debug   Collapse tool output for this launch
  -h, --help       Show this help
      --version    Show version

Enter sends; Shift+Enter inserts a newline; Tab completes.
Ctrl+P/N browses command history; PageUp/PageDown scrolls.
Ctrl+C copies selected text; without a selection it cancels the command or declines an approval; Ctrl+D exits.
S edits the server address and L edits language while disconnected.
/server edits the backend; /language edits the language; /logout revokes the current login.
`;

async function main() {
  const { values } = parseArgs({
    options: {
      workspace: { type: "string", short: "w" },
      address: { type: "string", short: "a" },
      debug: { type: "boolean", short: "d" },
      "no-debug": { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(help);
    return;
  }
  if (values.version) {
    console.log(version);
    return;
  }
  const abort = new AbortController();
  const profiles = new BackendProfiles(undefined, abort.signal);
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error("Veto terminal requires an interactive terminal.");
  let defaults = await profiles.defaults();
  const initialDefaults = defaults ?? {
    address: "http://127.0.0.1:8443",
    debug: false,
  };
  let language = defaults?.language ?? systemLanguage();
  let t = translator(language);
  let creatingSession = false;
  const options = launchOptions(
    initialDefaults,
    {
      address: values.address,
      workspace: values.workspace,
      debug: values["no-debug"] ? false : values.debug,
    },
    process.cwd(),
  );
  let origin = options.address;
  let workspace = options.workspace ?? "";
  const session = new TerminalSession();
  const exit = Promise.withResolvers<void>();
  const quit = () => {
    abort.abort();
    session.cancelInput();
    exit.resolve();
  };
  const renderer = await createCliRenderer({
    exitOnCtrlC: false,
    exitSignals: [],
    screenMode: "alternate-screen",
    targetFps: 30,
    onDestroy: quit,
  });
  const root = createRoot(renderer);
  const clipboard = createClipboard({
    host: createHostClipboard(),
    terminal: createRendererClipboardAdapter(renderer),
  });
  const copyText = async (text: string) => {
    const result = await clipboard.writeText(text, {
      destination: "best-available",
      signal: abort.signal,
    });
    if (
      result.host.status !== "written" &&
      result.terminal.status !== "attempted"
    )
      throw new Error("Clipboard write failed");
  };
  let client: ProtocolClient | undefined;
  let connecting: Promise<void> | undefined;
  let token: string | undefined;
  let changingServer: Promise<boolean> | undefined;
  let savingProfile = Promise.resolve();
  const request = async (path: string, body?: object) => {
    const response = await fetch(origin + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
      headers: {
        ...(token ? { "X-Veto-Session-Token": token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401 && path === "/api/auth/status")
      return { authenticated: false, setupNeeded: false };
    if (!response.ok) {
      const failure = await response.json().catch(() => undefined);
      // Never display an arbitrary reflected response from a credential request.
      const message =
        typeof failure?.message === "string" ? failure.message : "";
      const password = body && "password" in body ? String(body.password) : "";
      const safe =
        message &&
        (!password || !message.includes(password)) &&
        message.length <= 1000;
      throw new Error(
        safe
          ? message
          : response.status === 401
            ? "Sign-in failed or expired."
            : `Backend request failed (${response.status}).`,
      );
    }
    return response.json();
  };
  const connect = (signIn = false) => {
    if (
      connecting ||
      changingServer ||
      abort.signal.aborted ||
      session.getSnapshot().connection === "connected"
    )
      return;
    session.connecting();
    connecting = (async () => {
      await client?.close();
      if (abort.signal.aborted) return;
      if (localBackend(origin) && !(await stat(workspace)).isDirectory())
        throw new Error(
          `Workspace is not a directory: ${workspace}. Start veto from an existing directory.`,
        );
      try {
        token = await profiles.token(origin);
      } catch (error) {
        abort.signal.throwIfAborted();
        token = undefined;
        session.report(
          `Saved sign-in could not be read. Sign in again. ${error instanceof Error ? error.message : ""}`,
        );
      }
      const status = await request("/api/auth/status");
      let username = status.username;
      let userId = status.userId;
      if (!status.authenticated) {
        token = undefined;
        await profiles.saveToken(origin);
        if (!signIn) {
          session.disconnected();
          return;
        }
        username = await session.input(
          `${t(status.setupNeeded ? "Create the first account on" : "Sign in to")} ${origin}\n${t("Username:")}`,
        );
        if (username === undefined) {
          session.disconnected();
          return;
        }
        const password = await session.input(
          status.setupNeeded
            ? t("Choose a password (at least 8 characters):")
            : t("Password:"),
          { mask: true },
        );
        if (password === undefined) {
          session.disconnected();
          return;
        }
        const login = await request(
          status.setupNeeded ? "/api/auth/setup" : "/api/auth/login",
          { username, password },
        );
        if (typeof login.token !== "string" || !login.token)
          throw new Error("Backend did not return a login token.");
        token = login.token;
        username = login.username;
        userId = login.userId;
        await profiles.saveToken(origin, token);
      }
      if (typeof username !== "string" || typeof userId !== "string")
        throw new Error("Backend returned an invalid account identity.");
      abort.signal.throwIfAborted();
      renderTerminal();
      const connectedOrigin = origin;
      const connectedWorkspace = workspace;
      const accountId = userId;
      client = await ProtocolClient.connect({
        address: origin.replace(/^http/, "ws") + "/ws/veto/terminal",
        token,
        cwd: workspace,
        version,
        signal: abort.signal,
        onFrame: (frame) => {
          const active = session.getSnapshot().active;
          session.accept(frame);
          if (frame.type === "done" && frame.seq === active && active !== 0) {
            const selected =
              "session" in frame.scope ? frame.scope.session : undefined;
            savingProfile = savingProfile
              .then(() =>
                profiles.saveSession(
                  connectedOrigin,
                  connectedWorkspace,
                  accountId,
                  selected ?? undefined,
                ),
              )
              .catch((error) => session.report(error));
          }
        },
        onClose: session.disconnected,
      });
      if (!abort.signal.aborted) {
        session.bind(client);
        if (typeof username === "string") session.authenticated(username);
        const selected = await profiles.session(origin, workspace, userId);
        if (selected) await session.submit(activateSessionCommand(selected));
      }
    })()
      .catch((error) => {
        if (
          !abort.signal.aborted &&
          session.getSnapshot().connection !== "disconnected"
        )
          session.disconnected(error);
      })
      .finally(() => {
        connecting = undefined;
      });
  };
  const loadSessionChoices = async (): Promise<SessionChoices> => {
    const [patterns, plugins] = await Promise.all([
      request("/api/patterns"),
      request("/api/plugins"),
    ]);
    return { patterns, plugins };
  };
  const openNewSession = () => {
    const state = session.getSnapshot();
    if (state.connection !== "connected") {
      session.report(t("Sign in with R before creating a session."));
      return;
    }
    if (state.active || state.interaction || connecting || changingServer) {
      session.report(
        t("Finish or cancel the current operation before creating a session."),
      );
      return;
    }
    creatingSession = true;
    renderTerminal();
  };
  session.commandHandler = async (raw) => {
    const [command = "", ...args] = raw.trim().split(/\s+/);
    if (raw.trim() === "/session activate") {
      if (session.getSnapshot().active || session.getSnapshot().interaction)
        return false;
      const id = await session.input(t("Session ID (Tab to choose):"), {
        completionPrefix: "/session activate ",
        validate: (value) => {
          activateSessionCommand(value);
        },
      });
      if (id !== undefined) await session.submit(activateSessionCommand(id));
      return true;
    }
    if (raw.trim() === "/new" || raw.trim() === "/session create") {
      openNewSession();
      return true;
    }
    if (
      ![
        "/logout",
        "/login",
        "/server",
        "/language",
        "/signup",
        "/register",
      ].includes(command)
    )
      return false;
    if (command === "/signup" || command === "/register") {
      session.report(
        "Create an account through the backend account settings, then use /login.",
      );
      return true;
    }
    if (
      (!["/server", "/language"].includes(command) && args.length !== 0) ||
      args.length > 1
    ) {
      session.report(
        "Usage: /login, /logout, /language, or /server [host:port]",
      );
      return true;
    }
    if (
      session.getSnapshot().active ||
      session.getSnapshot().interaction ||
      connecting ||
      changingServer
    ) {
      session.report(
        "Wait for the current operation before changing connection.",
      );
      return true;
    }
    if (command === "/language") {
      try {
        const value =
          args[0] ??
          (await session.input("Language / 语言:", {
            initial: language,
            completionPrefix: "/language ",
            validate: parseLanguage,
          }));
        if (value === undefined) return true;
        const selected = parseLanguage(value);
        await profiles.saveDefaults({
          address: defaults?.address ?? origin,
          language: selected,
        });
        language = selected;
        t = translator(language);
        defaults = { address: defaults?.address ?? origin, language };
        renderTerminal();
      } catch (error) {
        if (!abort.signal.aborted) session.report(error);
      }
      return true;
    }
    changingServer = (async () => {
      let selectedOrigin = origin;
      if (command === "/server") {
        const value =
          args[0] ??
          (await session.input(t("Backend address:"), {
            initial: origin,
            validate: backendOrigin,
          }));
        if (value === undefined) return false;
        selectedOrigin = backendOrigin(value);
        await profiles.saveDefaults({ address: selectedOrigin, language });
      }
      await client?.close();
      if (abort.signal.aborted) return false;
      session.disconnected();
      if (command === "/logout" || command === "/login") {
        try {
          if (token) await request("/api/auth/logout", {});
        } catch {
          session.report(
            "Server logout could not be confirmed. This client will forget its saved login.",
          );
        } finally {
          token = undefined;
          await profiles.saveToken(origin);
        }
        if (command === "/logout") return false;
      }
      if (command === "/server") {
        origin = selectedOrigin;
        defaults = { address: origin, language };
        workspace = values.workspace ?? process.cwd();
        if (localBackend(origin) && !(await stat(workspace)).isDirectory())
          throw new Error(`Workspace is not a directory: ${workspace}`);
      }
      return true;
    })().catch((error) => {
      if (!abort.signal.aborted) session.report(error);
      return false;
    });
    const reconnect = await changingServer;
    changingServer = undefined;
    if (reconnect) connect(true);
    return true;
  };
  process.once("SIGTERM", quit);
  process.once("SIGINT", quit);
  const renderTerminal = () => {
    if (creatingSession) {
      root.render(
        <NewSessionView
          language={language}
          onCopy={copyText}
          workspace={workspace}
          load={loadSessionChoices}
          create={async (pattern, pluginIds) => {
            const created = await request("/api/sessions", {
              pattern,
              pluginIds,
              name: `session-${crypto.randomUUID().slice(0, 8)}`,
              workspaceRoots: [workspace],
              toolResultPresentation: "BASIC",
            });
            // Creation succeeded: leave the form before attaching so a reconnect cannot duplicate POST.
            creatingSession = false;
            renderTerminal();
            const id =
              typeof created.id === "string"
                ? parseSessionId(created.id)
                : undefined;
            if (id === undefined) {
              session.report(
                "Session created, but its returned ID was invalid. Use /session list to find it.",
              );
              return;
            }
            session.inform(`Created ${created.name}.`);
            if (!(await session.submit(activateSessionCommand(id))))
              session.report(
                "Session created; reconnect and select it from /session list.",
              );
          }}
          onBack={() => {
            creatingSession = false;
            renderTerminal();
          }}
          onExit={quit}
        />,
      );
      return;
    }

    root.render(
      <App
        language={language}
        session={session}
        workspace={workspace}
        debug={options.debug}
        onExit={quit}
        onNewSession={openNewSession}
        onCopy={copyText}
        onReconnect={() => connect(true)}
        onPreference={(field) => {
          void session.commandHandler?.(
            field === "address" ? "/server" : "/language",
          );
        }}
      />,
    );
  };
  renderTerminal();
  connect();
  try {
    await exit.promise;
  } finally {
    abort.abort();
    await changingServer;
    await connecting;
    await client?.close();
    await savingProfile;
    process.off("SIGTERM", quit);
    process.off("SIGINT", quit);
    root.unmount();
    await clipboard.dispose();
    renderer.destroy();
    await renderer.closed;
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
