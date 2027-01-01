# Veto terminal

A full-screen TypeScript terminal using Bun and OpenTUI/React. It connects to the
Java backend over WebSocket using protocol 5 and the same JSON frame contract as the browser.
The terminal is an independent package; its React dependency does not change the browser.

## Develop

Install Bun 1.4.4, then from this directory:

```sh
bun install --frozen-lockfile
bun start --workspace /path/to/workspace --address http://127.0.0.1:8443
```

Enable `veto.terminal.enabled=true` on the backend. Authentication, sessions, commands
and tool permissions remain backend-owned. Sign in at the masked startup prompt,
then use `/help`. A saved valid token restores login on subsequent launches.

The terminal starts with saved preferences, or localhost:8443 and the system language.
While disconnected, S edits the backend address and L edits language in the normal
input area. Each prompt starts with the current value; Enter applies it. No login is
required. There is no separate configuration page or F2 shortcut. Preferences are
stored in `~/.veto/terminal/settings.json`; CLI `--address` overrides one launch.

The workspace is the directory where `veto` starts; no default workspace is saved.
Use `--workspace` only for an explicit invocation override, including a different
path on a remote backend. Remote addresses require HTTPS/WSS. Ctrl+O toggles
folding of long tool results; it affects display only and is not saved configuration.
Without a valid token, R starts sign-in. `/server` edits the address inline; `/server <origin>` switches directly.

F3 (or `/new`, or `/session create` without arguments) opens session creation.
Choose an existing Agent configuration, review/toggle the active plugins, then
Ctrl+S creates and attaches the session. Its name is generated automatically and
its workspace comes from this launch. Creating does not run the model. Advanced
parameterized backend commands remain available through `/help`.

Use `/session list` to find sessions in this workspace, then
`/session history <id> [limit]` to read one without activating its agent or
requiring a model configuration. It shows the latest 40 effective primary-agent
records by default (1–200 may be requested), after applying rewinds. Each record
has its type and turn number. Values longer than 4,000 characters have an explicit
preview notice; the Web Records view retains the full content and child agents.
Reading history does not attach this terminal to the session or run a model.

Enter submits; Shift+Enter inserts a newline. Slash input shows live completion; Tab selects a candidate.
↑/↓ browses single-line history; Ctrl+P/N also works. PageUp/PageDown scrolls without stopping streamed output.
Ctrl+O expands/collapses tool output. Arrow keys select an offered approval; Enter
confirms it. Drag across transcript text to select it. Ctrl+C or right-click copies
the selection; copying takes priority over cancellation, even when copying fails.
Without a selection, Ctrl+C cancels the active command or selects an offered refusal.
Ctrl+D exits, including while connecting. A disconnect leaves the transcript visible.

Password prompts are masked and never enter input history. Each terminal keeps its
own last 100 ordinary inputs in memory; exiting clears them. No history files are
read or written. Inputs over 8192 serialized bytes and credential commands are
excluded from recall; this does not limit commands sent to the backend.
Do not place credentials in ordinary commands. `--debug` expands tool output; it
does not log protocol frames or credentials.

## Verify and distribute

```sh
bun run format:check
bun run typecheck
bun test
bun run build
```

Build on each target OS/architecture. `build/veto-terminal` (Windows:
`build/veto-terminal.exe`) bundles Bun and the application; a Java installation is
needed only for the backend. Distribute the entire `build` directory, including
its licenses. Do not copy `node_modules` or require a sibling checkout at runtime.

The frontend-owned `../src/protocol` is bundled during the build. There is no
second terminal schema and no compatibility path for the removed JVM terminal.

## Connection ownership

`ProtocolClient` owns JSON WebSocket messages, reply correlation, idle heartbeats and socket
closure. `TerminalSession` owns command order and prompt/approval identity.
`App` and its editors own rendering and input. All run on the JS event loop.

Writes are ordered and await the native WebSocket buffer being handed to the operating
system. Completion does not mean the server has received or read the data.
The wire limit is 64 MiB of UTF-8 JSON in one WebSocket text message. Native WebSocket
handles network fragmentation; the application has no length header or byte assembler.
At most 256 outstanding local writes share a 64 MiB payload budget.
This bounds client-owned writes, not the operating system’s network buffers.
Oversized or full output fails visibly rather than discarding packets. A write
must drain in 10 seconds. The existing activity timer checks native `bufferedAmount`
when a send is buffered; unbuffered sends finish immediately. Opening the socket and
receiving Welcome share a 10-second deadline. The client sends a heartbeat after 30 seconds without a successful
send and disconnects after 90 seconds without a valid received frame. Any valid
business frame refreshes receive activity; no heartbeat-ACK state exists.

`CancelResult(CANCELLED)` confirms that execution and cleanup have stopped and
advances the matching command's queue without a later `Done`/`Error`. Until that
result arrives, the command remains active and Ctrl+C does not close the terminal.
Rejected cancellation preserves the command and any answerable prompt. Ordinary
completion still uses matching `Done`/`Error`. Stale prompt replies and late advisory query
results cannot answer a different interaction. Disconnection never replays work.

When disconnected, press R to reconnect to the same backend without closing the terminal. Attempts do not overlap. The transcript and unsent draft remain; queued commands are discarded and never replayed. Sign in again after reconnecting.

Authentication uses HTTP login before token-authenticated WebSocket admission. Remote servers require HTTPS/WSS; local loopback HTTP remains available. --address selects a backend origin and /server changes it interactively. Credentials are stored per normalized origin outside workspaces, encrypted with current-user DPAPI on Windows and owner-only files on Unix. No password is persisted. Backend restart or logout invalidates tokens. Remote --workspace is a server path and is prompted if omitted. Client restart restores authentication and explicitly resumes the last owned workspace session, never a previous prompt.

While disconnected, S edits the address, L edits language and R retries the current server. /login without arguments revokes/forgets the current credential and asks for another account; /logout clears local credentials even when server revocation cannot be confirmed, with a visible warning. Account switching cannot occur during a running command. A session is remembered only after its matching command completion, never from an unrelated child-agent publication.

Remembered sessions are isolated by backend origin, authenticated account ID and workspace. Remote workspace paths are remembered per backend and are never stat-checked against the client filesystem. Local workspace still defaults to the invocation directory. Initial backend setup is labeled separately from ordinary sign-in.

Create sessions with `/session create <pattern> [name] [plugin-id,...]`. The last argument explicitly selects plugins (for example, the provider plugin named in a missing-provider diagnostic); omitting it selects none. Existing session plugin revisions remain pinned, so create a new session to use a different selection.

Copying works across the conversation, inline prompts and new-session screen,
including selected input text. Ctrl+C/right-click copy takes priority over back/cancel.
Connection/activity, copy, save and error feedback appears in the bottom status area.
The header does not show a turn counter.

Use L while disconnected, or `/language` while connected, to edit `en` / `zh`.
The initial language follows the OS locale. UI language does not rewrite model or
backend content. Successful copying clears the copied selection; failures keep it.
Meta+C is handled as copy-only when forwarded by the terminal. macOS requires a
native macOS build; Windows verification does not establish macOS terminal acceptance.

Bare loopback addresses such as `127.0.0.1:8443` use HTTP. Bare remote addresses use HTTPS. Connection progress is shown once at the bottom; successful copying is silent.

Inline preferences are client commands: `/language` and `/server` share Tab
completion with backend commands. Language accepts `en`, `English`, `zh`, or `中文`.
Invalid interactive input stays in the editor with its error at the bottom; Ctrl+C
cancels without adding an error. A server address is validated and saved before the
current connection closes. `/session activate` prompts for a session UUID. Tab
lists session IDs alongside display names, so sessions with the same name remain
individually selectable. `/session list` shows both values.

Slash commands show live hints and candidates while typing. Five candidates appear
per page; Tab / Shift+Tab choose and insert candidates, automatically moving between
pages. Input history is per terminal instance, in memory only, and retains the last
100 entries. Exiting clears it. Previously created history files are left untouched
and are no longer read or written.
