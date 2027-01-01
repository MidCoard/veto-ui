# Veto UI

<img src="public/veto-icon.svg" alt="Veto" width="80" height="80" />

The browser interface for **veto-core**. It provides session control, human approval,
an interactive agent ledger, and a complete rewind-aware record view.

## Integration contract

The backend defaults to `http://localhost:8443`. Its port can be changed from
the sign-in page or **Settings → Preferences**; the selection is persisted in
`localStorage` and applies to both REST and WebSocket traffic after reconnect.

- **REST** — `http://localhost:8443/api/**`. Authentication is a UUID token returned by
  `POST /api/auth/login` (or `POST /api/auth/setup` on first run), sent on every request
  as the `X-Veto-Session-Token` header. Tokens are in-memory server-side: a backend
  restart invalidates them and the UI routes back to sign-in.
- **WebSocket bus** — `ws://localhost:8443/ws/veto/bus`. Each native WebSocket message
  carries one JSON `Frame` using protocol baseline 5. Typed Delta, approval,
  Done/Error and Action frames carry session/agent scopes. The connection URL
  carries the login token; only owned-session output is delivered. Runtime
  validation, wire schemas and shared fixtures live in `src/protocol`.
- **Prompts** — both composers send `Request` with a positive connection sequence,
  persisted session UUID, optional agent ID and unchanged raw input. The draft
  clears only after matching `RequestAccepted`. Rejection, timeout or uncertain
  disconnect preserves input; reconnect never replays submissions. REST execution
  snapshots own busy state and history owns captured conversation text.
- **Records** — `GET /api/sessions/{sessionId}/records` returns the complete append-only trace,
  including `AGENT_INIT`, rewind boundaries, records superseded by rewind, and aggregate
  tool usage. Superseded records remain visible with their projection state.
- **Approvals** — cards identify the requesting agent. Each reply targets the displayed
  session, agent, tool call and server sequence. Reconnecting refreshes pending choices
  without replaying decisions. A policy block can only be declined.
- **Decline approvals** — the browser sends `DeclineVetoes` for the selected session.
  A confirmation appears only after the server acknowledges the request. The action
  leaves work outside approval waits running.

The browser connects directly to the configured backend port. `veto-core` allows
the required CORS requests from local UI origins (`localhost`, `127.0.0.1`, and
`[::1]`), so changing the port does not require restarting Vite.

## Features

- **Auth** — first-run vault setup, sign-in, sign-out, automatic return to
  the gate on 401 (e.g. after a backend restart).
- **Sessions** — create with a pattern, workspace roots, and a per-session tool-result
  presentation mode; select and delete sessions from the rail.
- **Prompt ledger** — turn-numbered entries: user prompts, collapsible thoughts, markdown
  assistant messages, tool-call cards with syntax-highlighted JSON args, collapsible
  tool results with pass/fail indicators, plain-language error entries.
- **Complete records** — shows every durable record in server order, renders system prompts
  as Markdown or raw text, and strikes through records removed from the effective history.
- **Live streaming** — DeltaFrames from the bus render as live thought/message entries
  while a prompt is in flight, then reconcile with the authoritative REST response.
  Frames for unknown sessions land in the StatusBar's bus-activity log.
- **Human interaction** — approval cards and structured agent questions remain attached to
  the session that raised them, even while the user views another session.
- **Inspector** — background processes started by `run_task`, plus backend DAG task status.
- **Settings** — backend port, language, theme, agent patterns, model-tier profiles, and
  credential notes.
- **Themes** — dark console (default) and light ledger, toggled from the status bar and
  persisted in localStorage. Tokens are CSS variables, so every component follows.

## Diagrams

Markdown messages and records render fenced `mermaid` blocks as diagrams (flowcharts,
sequence diagrams, stateDiagram-v2, ER diagrams, and class diagrams). Previews appear
after streaming finishes, with source/copy, enlargement, zoom, accessible descriptions,
and a source fallback for invalid syntax. The first three diagrams render automatically;
additional diagrams are rendered on request. Rendering uses an isolated local sandbox,
with a 16 KiB source limit and no custom configuration, styling, HTML, or links.
Standard Markdown images load only after clicking their Load image control.

All standard agents receive shared answer-style and Mermaid-writing instructions from the
backend. Diagram support does not add session settings or a negotiation request. The production
build includes a separate `diagram-renderer.js` asset, loaded only for diagrams.

````markdown
```mermaid
flowchart LR
  Request --> Review
  Review --> Approved{Approved?}
  Approved -->|Yes| Execute
  Approved -->|No| Revise
```
````

## Tech stack

- Vue 3.5 with TSX, Focess UI and TypeScript (strict) + Vite
- TailwindCSS 3.4 (custom "Audit Ledger" token set)
- unified, remark-gfm, remark-rehype and refractor
- Native WebSocket client (`src/bus/VetoBus.ts`) with Hello/Welcome admission, outbound idle keepalives and bounded reconnect. Any send postpones the next heartbeat by 30 seconds; any valid server frame refreshes the independent 90-second receive-idle timeout. HeartbeatAck has no separate pending state or deadline.
- Shared Veto/VetoResult approval frames; decisions wait for acknowledgement and are never replayed after reconnect
- Vitest + Testing Library

## Getting started

The browser and frontend plugin API v2 share Vue. Check out the matching Veto backend alongside this project as shown in the CI workflow. Session creation reads `GET /api/sessions/options`. A workspace-free deployment never prompts for server paths.

The browser uses the public compiled package @focess/ui 0.13.3. The build includes its license and third-party notices in dist/licenses. No GitHub package token is required.

```bash
npm install
npm run dev      # http://localhost:5177 — backend port is editable in the UI
npm run build    # type-check, app build, isolated diagram renderer build
npm test         # vitest run
```

## Project structure

```text
src/
├── api/                  # REST DTOs, transport, and endpoint functions
├── bus/                  # authenticated native WebSocket connection and exchanges
├── config/               # persisted backend connection settings
├── state/                # auth, sessions, live runs, and ledger projection
├── components/
│   ├── ledger/           # interactive conversation and tool cards
│   ├── records/          # complete rewind-aware durable trace
│   ├── inspector/        # background and DAG task views
│   └── settings/         # preferences, patterns, models, credentials
├── i18n/                 # English and Simplified Chinese UI text
└── lib/                  # rendering parsers and shared utilities
```

## Full-screen terminal

The independent [terminal](terminal/README.md) package uses TypeScript, Bun and
OpenTUI/React. From `terminal/`, run `bun install --frozen-lockfile`, then
`bun start --workspace <path>`. It uses the same `src/protocol` JSON contract as
the browser and connects to `ws://127.0.0.1:8443/ws/veto/terminal` on the backend's
shared WebSocket server. The terminal endpoint is local-only and uses interactive
`/login`; browser connections retain their token-authenticated endpoint. `bun run build` creates a
native executable for the current OS/architecture. The browser's dependencies and
React version remain independent.
