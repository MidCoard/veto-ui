# Plugin administration

- The administrator plugin list shows the installed package lifecycle state and offers a single enable or disable action for each package.
- An in-flight transition disables refresh and other plugin actions. A successful transition reloads the catalog; a failed transition retains the prior catalog and shows the server error.
- Disabled or declined packages may be retried with enable. This page does not delete plugin data.

# Plugin question workflow contract

- Builtin owns pending question cards, labels, selections, custom answers and authenticated list/answer/cancel actions.
- Live `questions_changed` PluginActions carry `{agentId, revision, items}` with the complete pending question batches. The builtin panel filters the selected agent and applies only current revisions; the host only routes session/plugin publications.
- Initial mount, reconnect, explicit retry and focus/visibility recovery fetch the same snapshot through `list`. Live updates and successful answer/cancel responses apply their snapshots directly without a follow-up fetch. Reconnect starts a new revision baseline; late responses cannot restore settled cards.
- No answer is implicitly selected. Complete batches and a maximum of 500 Unicode code points per answer are required before submission.
- Locale changes and temporary disconnection retain local input; disconnected controls cannot submit or cancel. Failed writes preserve input and permit an explicit retry.
- Confirmed answer/cancel removes the card; failed requests do not. Session changes, agent changes and plugin unloading remove old cards and abort requests.
- Historical calls retain complete question JSON and persisted results as inert generic text; no host feature-specific selection inference is made.

# Connection and conversation state contract

- The real-time bus owns connection labels. Header and both composers use the same localized labels; a disconnected socket does not prove the backend process stopped.
- When disconnected, keep cached conversation content and editable message drafts. Disable sending, cancelling, approvals and question submission until reconnected. Do not show live running animations or elapsed timers.
- Cached agent state must be marked as awaiting update; do not present it as live activity or repeat actionable wait instructions as current facts.
- First-message invitations appear only after history loads successfully and is empty. Loading and failed loads have distinct copy. Missing system prompts have neutral copy without claims about data loss.
- Test disconnection, reconnection, retained drafts, empty/loading/error history, and stale agent cards in both locales.


# Recoverable model response errors

- Parser/schema rejections with `recoverable: true` are counted per agent in ConversationPane, including persisted history after reload. They do not create stopped-run cards or end the session. Raw records retain diagnostic details.
- Terminal execution errors keep their existing actionable error cards; cancellation and request budgets still apply.
- The count is localized, compact, and shared by primary and selected-agent conversation headers.

# Select ownership

Existing model-tier, session-role and pattern-filter selects intentionally use native select behavior and browser keyboard/popup handling. Keep their existing styled triggers; this extraction introduces no replacement select.

`premium-ui.json` declares this existing native ownership for static verification;
it does not change the selectors or their behavior.

# Plugin-owned inspectors

The host mounts generic registered panels and provides scoped controller calls, PluginAction data, connection state and explicit recovery callbacks. Each plugin owns its state, labels, empty/error/loading states, stale-data handling and pending-action cancellation. Disconnected panels retain cached content and disable writes. Feature-specific monitor translations and controls ship with builtin, not the host.

# Plugin tool rendering contract

- Calls, results and compact conversation previews resolve through one generic registry. Producer plugin/local identity takes priority; old aliases only match one owner.
- Reject foreign IDs and duplicate declarations for one producer across modules. Catalog alias changes refresh registrations; unload restores safe generic rendering.
- Raw input and output stay available after malformed data, missing plugins and rendering failures. Failed conversation calls keep one visible failure reason; full result payloads stay in Records or raw disclosures.
- Plugin call/result content retains readable links, inert untrusted text, bilingual labels and bounded narrow-screen previews.

- Full history/raw text remains available through 32 Ki Unicode-safe expansion.
  Builtin output, file/code rendering and the Records raw toggle apply the same
  initial display boundary before creating text or highlighting nodes. Oversized
  structured results use progressive original text rather than an unbounded tree.

# Background task interaction

Task actions submit the displayed immutable instance ID once. Stop/remove failures remain visible and trigger a read refresh; they are never replayed automatically. Disconnection disables writes while preserving cached output. Only confirmed empty responses show the empty state. Lists and live output have explicit More/Refresh controls; refresh resets the live buffer cursor.
# Server-owned input interpretation

Both composers submit textarea contents unchanged through the shared WebSocket connection.
The backend decides whether input invokes a session command or remains ordinary user
text. The frontend has no command allowlist, command-specific copy, or command API.
SessionContext owns transient Notice deltas, scoped by required session and agent IDs. SessionNotice renders server text as inert, wrapping, dismissible
status guidance above either composer. Notices never enter conversation history,
records, token counts or execution state. Keep only the latest notice per scope and
clear notices on session selection, authentication change or disconnection. Existing
notices also clear immediately before a new submission; notices arriving during
submission or episode completion remain visible. Existing
prompt failure, draft preservation, IME, duplicate prevention and offline rules apply
uniformly to all input. Semantic tokens and existing typography remain unchanged.
Successful acknowledgement says only “Submitted.” / “已提交。”; it does not imply
which agent or operation the backend selected.

### Protocol v8 and record refresh (2026-10-12)

Conversation transport carries typed agent output, approvals and outcomes. Records/history are fetched through their REST APIs; observed views refresh every two seconds plus request latency/batching, and on completion/reconnect. Unobserved views stop refreshing. This replaces the earlier no-idle-polling/record_updated contract. Done/Error carry required turnNumber (-1 for commands), scope and username for terminal result state. No TerminalState, BreakerTripped or RecordUpdated delta remains. Breaker guidance is a Notice followed by Done; Thought/Notice/ToolCall/ToolResult require AgentScope. Danger and Relevance are finite enum values.

Conversation v9: Notice severity comes from the backend (INFO dim, WARNING amber, ERROR existing error/red); errors use role=alert, others role=status. Keep wrapping/dismissal and both composer layouts. Resource notifications use authenticated HTTP polling; standalone PluginEvent frames use the conversation WebSocket; polling aborts on logout and reconnect recovery reloads subscribed snapshots.

PluginEvent clarification: live session-scoped events arrive as standalone WebSocket ServerFrames, delivered to plugin subscribeEvent(topic, listener). Only resource hints use the independent HTTP feed. Neither completes a turn. Terminal supports the same PluginEvent via IPC, including idle selected sessions.

Verified 2026-10-12: frontend 553 tests and both builds passed. Session-scoped PluginEvent dispatch and plugin-local topic namespace/disposal tested; Notice severity and alert/status semantics tested. Real backend v9 WebSocket decoded with the UI decoder; HTTP notification authentication/cursor recovery passed. Visual severity is covered by component assertions; no live plugin-driven visual notice was generated in this run.

Live token usage: consume agent-scoped token_usage deltas in the existing usage metrics, no extra notification panel. Per-call IDs deduplicate live and historical measurements; persisted history replaces pending measurements and recovers reconnect gaps. Compaction measurements count toward total cost without replacing context occupancy. Verification pending.


## Correlated WebSocket submissions (2026-10-15)

VetoBus owns a bounded, timed connection-local admission exchange. Both composers
retain their draft until RequestAccepted confirms the exact submission sequence.
Requests capture the persisted session UUID and optional agent ID; display names
never select their submission target. Only the submitted draft in its original
scope clears after acceptance. Rejections remain inline, and protected-input
rejections use localized guidance. Unconfirmed disconnects/timeouts preserve the
draft and never replay it automatically. Backend history alone renders captured
user text. No HTTP prompt, compaction or bulk-approval mutation fallback remains.

Execution snapshots own busy state, including remote and reconnected work.
Acceptance does not create a second execution state or revive completed work.
Decline approvals targets the selected session and waits for correlated Done/Error.
Success appears as a status in the ledger. An unconfirmed refusal remains an alert.
Approval cards use the agent ID, call ID and server sequence within the selected
session. A replacement request starts with fresh controls. A policy block shows the
decline-only hold. Superseded reads cannot replace newer live cards.

Credential import cards display safe source positions and the offered temporary,
permanent and reject choices in either conversation view. A temporary save applies
to this session. A permanent save allows reuse in other sessions. Rejecting keeps the
value masked without saving it. Saving grants no plaintext access to the model.
Live and recovered prompts use the same options and omit secret values.
REST remains the source for history and resource snapshots, refreshed by Actions,
completion and reconnect. Protocol baseline is 5. Existing layout, locale owners,
tokens, IME handling and offline affordances remain canonical.

Frontend checkpoint: TypeScript and both production builds passed. All 588 tests are covered by the full run, the repaired eight-test ConversationPane rerun and the 92-test final bus/context checkpoint; unaffected passing tests were reused. Strict static UI audit and diff whitespace checks passed. Fixture-backed Edge browser acceptance passed for primary/child WebSocket submission, protected-input recovery, correlated bulk refusal, disconnected draft retention, reconnect without replay, and narrow layout. No live backend prompt or HTTP mutation was sent. Backend integration verification is recorded by the owning Part 8 plan.

## Canonical UI Map

TerminalSession owns command cancellation: Ctrl+C keeps the existing progress line
pending until matching CancelResult(CANCELLED) confirms actual backend settlement.
That result advances the FIFO without Done/Error, clears the command prompt and
keeps the terminal open. Rejected cancellation leaves its prompt answerable; stale
results cannot settle replacement work. Browser approval refusal remains unchanged.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Form | Composer and AgentComposer; SessionContext submission; VetoBus admission | Correlated WebSocket submissions above | Primary session or explicit interactive agent | Composer/AgentComposer, SessionContext and VetoBus tests; integrated browser acceptance |
| Select/Listbox | Existing native selects in session creation, pattern filters and model tiers | Select ownership above | Native browser popup | Existing component tests; unchanged in this migration |
| Scrollbar | src/index.css | DESIGN.md canonical tokens | Existing application scroll surfaces | Unchanged in this migration |

Question delivery checkpoint (2026-10-15): builtin pending questions now reconcile full questions_changed PluginAction snapshots by agent and revision. The same snapshots confirm answer/cancel responses; live updates do not trigger list fetches. Initial/reconnect/focus recovery remains. All 596 frontend tests across 57 files passed, including 13 tests loading the actual builtin script; TypeScript and both production builds passed. Static premium audit passed using the existing documented native select ownership. Fixture-backed browser acceptance confirmed direct push, stale/scope filtering, retained drafts, failed submission retry, Chinese offline controls, narrow panel rendering, keyboard submission, reconnect and cancellation. Backend integration gate is recorded in the owning Part 11 plan.

## Plugin data ownership (2026-10-16; implemented and verified)

Core Action refreshes core resources, including the plugin module catalog/bindings. The host routes PluginAction data without interpreting feature payloads. Builtin modules own question, group, monitor and task state/rendering. Initial/reconnect/focus recovery and bounded detail/pagination reads use the existing authorized controllers; subscribeRecovery replaces the generic resource subscription. Named plugin actions update visible feature data directly. Preserve current inspector/footer layout, localized controls, keyboard behavior, drafts, offline/error states and native control ownership. No new visual variant or compatibility route. Final verification: full frontend 610-test run, 18 final affected monitor tests (611 unique cases covered), TypeScript and both production builds passed. Strict UI audit and actual-module browser acceptance passed, including live text/data updates without list reads, stale rejection, Chinese narrow/offline controls, reconnect/recovery and mutation responses. Backend full gate also passed; evidence and owning designs are recorded in plans and work/tmp/plugin-action-ownership.

## Suspended-session recovery (2026-11-01)

Both composers allow explicit input while an agent is running or waiting; execution
busy state is presentation, not client-side admission. The backend alone interprets
continuation and queued requests. Keep existing acceptance/draft/duplicate/offline
boundaries. Show the specific agent wait reason and existing localized hint, without
a running timer during the wait. Bulk approval refusal appears only with pending
approvals, alongside Send, and is named Decline approvals. Its acknowledgement never
claims the agent task was stopped. No automatic continuation or replay is permitted.

Verified with the complete frontend gate, the existing acknowledgement/failure
regressions and the original live session. A disposable draft enables Send during
BREAKER; narrow layout has no overflow. History remains after the controlled backend
restart, with no request automatically resumed. No model prompt was sent in browser
acceptance. Final evidence: D:/IdeaProjects/veto/work/tmp/session-stall-20261101/verification.json.

2026-11-05 terminal connection feedback: retain canonical English terminal styling and ProtocolClient/TerminalSession/App ownership. Connection errors identify endpoint and whether initial connect or an established link failed, with start/check backend and exit/relaunch guidance. Disconnected/connecting footers must not advertise send/completion/cancel. No automatic replay or retry machinery. Verify rendered narrow/wide disconnected states and terminal full checks; start local services with existing bounded Idle launcher.

2026-11-05 manual terminal reconnect: R is available only while disconnected. main owns one in-flight connection attempt, awaits old socket closure and suppresses retry while connecting or exiting. Retain transcript/draft; clear disconnected connection identity and pending commands, never replay. Update footer/recovery text and test keyboard admission plus actual failed-then-successful connection.

2026-11-05 web backend profiles implementation: BackendAddressControl replaces port-only selection. Normalize full HTTPS origins (HTTP allowed only on loopback); REST and WSS routing share the selected origin. Persist bearer tokens per origin, restore using /api/auth/status, retain other-origin credentials when switching, and clear only the original credential on a stale 401. Refuse HTTP redirects on authenticated API calls/probes. Five-second bounded status probe supports remote latency without concurrent polls. Existing styling/i18n owners retained; full-origin field replaces host-label/port input. Verification pending parent gate; related config/client/entrance tests updated. No terminal or Java files modified by this work.

2026-11-05 backend-address editing correction: signed-in Preferences keeps a local address draft and the current authenticated screen until Connect or Enter. Validate the full origin before changing connection; invalid input stays inline without discarding identity or either server credential. IME confirmation does not submit. Login entrance retains automatic probing because no authenticated screen is at risk. Restored auth status includes role. Existing BackendAddressControl, AuthContext, ui-control/ui-button and i18n own these states; no new visual system. Verification pending parent frontend gate/browser acceptance.

2026-11-05 terminal offline defaults: English console prompts own pre-render setup; BackendProfiles owns settings.json, TerminalConfiguration owns validation and launch precedence. No new visual tokens. --configure works without network/authentication; CLI overrides are temporary. Save after all fields validate; Ctrl+C cancels.

2026-11-05 local settings screen: ConfigurationView replaces readline setup and uses existing theme/OpenTUI inputs. F2 is available without authentication, including credential prompts; Tab navigates, Ctrl+S saves, Esc discards. Backend authentication gates backend operations only. Missing tokens leave the terminal signed out until R. Save closes the old view/connection before applying defaults; no prompt replay.

2026-11-05 terminal simplification: saved settings contain backend address only; workspace follows launch cwd or explicit CLI override. Ctrl+O is transient display folding. NewSessionView owns F3 creation using existing OpenTUI select/theme and REST session creation, with visible active-plugin checkboxes, automatic name and UUID attachment. No model invocation or silent changes to existing sessions.

2026-11-05 terminal transcript selection: selectable text/Markdown and selection-first Ctrl+C/right-click copying. A failed copy retains selection and never cancels an agent. Existing theme/selection owner and OpenTUI clipboard routing are reused; no per-copy shell command.

2026-11-06 terminal consistency: useTerminalClipboard owns selection-first copying for all pages and input selections; TerminalStatus owns bottom feedback/shortcuts. Status follows the editor; header omits turn counter. Config description is limited to address and remote HTTPS guidance.

2026-11-06 terminal language/copy completion: TerminalLanguage owns English/Chinese UI translation; F2 persists language with backend origin. No idle config notice. Successful copy clears its original selection, failure retains it; Meta+C never cancels. macOS real-device acceptance remains separate from Windows tests.


2026-11-06 exit-to-apply settings (explicit user decision): ConfigurationView validates and persists local address/language when leaving with Esc, Enter or Ctrl+C without a selection; Ctrl+D persists before quitting. Remove separate Ctrl+S save affordance. Invalid values or persistence failures keep the page open with inline feedback. Copy retains priority. Main owns applying changed settings through its existing orderly restart. Web StatusBar shows connection state without an empty protocol diagnostics popover; real unassigned messages remain accessible as notifications with plain labels. Connection state remains driven by Welcome, not login success; measure observed delay before changing connection timing.


2026-11-06 settings shortcuts (user direction): S while disconnected opens the same local configuration as F2 with current backend origin filled; L opens it focused on language. Do not intercept ordinary typing while connected or answering prompts. Remove the separate blank /server prompt: bare /server opens configuration; explicit /server origin remains direct. Accept scheme-less loopback host:port as HTTP and other bare origins as HTTPS, retaining origin validation and remote HTTPS security. Display connecting once in the bottom status, never again in shortcut copy; successful copying remains silent, failures remain at bottom.


2026-11-06 correction (explicit user decision supersedes configuration page): remove F2, ConfigurationView and --configure. S and /server open an inline address prompt prefilled with current origin; L and /language open an inline en/zh prompt prefilled with current language. Enter validates/persists; language applies in-place. Keep normal text editing and clipboard priority. Start in ordinary terminal using saved/default settings, no first-launch configuration page. Single-letter shortcuts remain disconnected/no-prompt only so ordinary messages are never intercepted.


2026-11-06 terminal copy cleanup: remove password hidden/已隐藏 and duplicate Enter instruction beside masked input. Shared footer owns prompt action guidance for local and backend prompts. Remove empty-screen slogan, redundant idle Ready next to Connected, repeated Space instruction in plugin heading, and normal signed-out state emitted as an error transcript. Keep workspace identity, actionable errors, active operation progress and discoverable keyboard shortcuts.


2026-11-06 terminal usability review: real backend/renderer reproduction confirms Tab root completion, session-name candidates and hints respond, but Up does not recall history; resume accepts UUID without candidates. Add conventional single-line Up/Down history without stealing multiline movement; show both placeholder and description; advertise Tab/history. LocalCommands owns local command metadata/completions (server/language/new), including language choices and clear activate-name versus resume-UUID guidance. Local input owns validation and inline error state, preserves invalid input, resolves cancellation without errors. Validate/persist new server before closing existing connection. Remove main-entry language parsing duplication with one shared parser. Add interactive name prompt for bare /session activate using existing backend completion. No Java protocol or backend behavior change. Actual visible Windows terminal launch was automatically denied; use real backend plus OpenTUI renderer/keyboard evidence and explicitly retain that limitation.


2026-11-06 dynamic completion and brand (user direction): branch/tag meant brand, not Git operations. Reuse Veto V mark/colors as text-safe terminal branding. Slash input refreshes hints and completion candidates as typing changes, without requiring Tab; show five candidate rows per page, Tab/Shift+Tab selects/inserts and follows selection across pages. Preserve stale-response checks and multiline editing. History decision supersedes persistence proposal: each TerminalSession keeps only its own last 100 input-history entries in memory; no history-file reads/writes. Preserve old user history files without importing or deleting them.
