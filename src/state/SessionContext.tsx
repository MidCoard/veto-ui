import type { VNodeChild } from 'vue';
import { memoize, useSubscription, createScope, readScope } from './vue';
import { shallowRef, defineComponent } from 'vue';
import { publishSessionAction } from './sessionActions';
import { publishPluginAction, setPluginConnected, recoverPluginFrontends } from '../plugins/events';

import { getToken } from '../api/client';
import { promptSubmissionError } from '../lib/promptSubmissionError';
import { createSession, deleteSession, listSessions } from '../api/endpoints';
import type { PendingVeto, SessionEntity } from '../api/types';
import { VetoBus } from '../bus/VetoBus';
import type { ControlFrame, SessionDelta } from '../protocol';
import type { BusStatus } from '../bus/VetoBus';
import { useI18n } from '../i18n/I18nContext';
import type { Translate } from '../i18n/I18nContext';
import { toDate } from '../lib/time';
import { useAuth } from './AuthContext';
import {
  deriveEntries,
  acceptsHistoryUpdate,
  EMPTY_LEDGER,
  errorEntry,
  statusEntry,
  liveEntry,
  mergeVetoes,
  vetoKey,
  nextEntryId,
  reconcileLocal,
} from './ledger';
import type { LedgerEntry, SessionLedger } from './ledger';
import type { HistoryTurn } from '../api/types';
import { tokenUsageFromHistory, type TokenUsage } from '../lib/tokenUsage';
import { getBackendAddress } from '../config/backend';
import {
  sessionResources,
  resetSessionResources,
  recoverSessionResources,
  isSessionResourceName,
} from './sessionResources';

/**
 * SessionContext — sessions from REST, one shared VetoBus, and the per-session
 * audit ledger.
 *
 * The backend turn log (GET /api/sessions/{sessionId}/history) owns durable content:
 *   - Each SessionLedger keeps the history snapshot, unmatched local entries
 *     and live usage. deriveEntries combines them while preserving the turn
 *     position of local failures.
 *   - Live thought/message entries use the payload's turnNumber and the same
 *     stable key as history. Reconciliation runs when either a delta or REST
 *     snapshot arrives, so REST-first delivery does not duplicate output and
 *     equal text in different turns remains distinct. The bus sequence is a
 *     separate delivery counter, not a turn identity.
 *   - Action frames invalidate the named shared resources; Done/Error refresh
 *     history, records and runtime snapshots. Connection/focus recovery also
 *     refreshes shared snapshots; no session-data polling is used.
 *   - Prompt submission waits for correlated WebSocket admission. Execution
 *     snapshots own busy state, including work submitted by other connections.
 *     History alone provides captured user text; drafts never render optimistically.
 *   - Veto frames expose pending approvals immediately. Interaction snapshots
 *     reconcile that state. Submitted decisions and tool-result deltas
 *     remove the matching approval. Durable tool output comes from history.
 *
 * SessionDeltas whose sessionId matches no known session, plus notable bus
 * messages, land in `busActivity` (last ~20) — never silently dropped.
 */

export interface BusActivityItem {
  id: string;
  at: string;
  label: string;
  detail?: string;
}

/** Per-session work state for the rail's status LED. */
export type SessionWorkState = 'working' | 'awaiting' | 'idle';

interface SessionContextValue {
  sessions: SessionEntity[];
  currentSessionId: string | null;
  /** Entries for the currently selected session. */
  entries: LedgerEntry[];
  tokenUsage: TokenUsage;
  /** True when the CURRENT session has a prompt in flight. */
  pending: boolean;
  elapsedSeconds: number;
  /** Pending HITL vetoes for the current session (parked tool calls). */
  vetoes: PendingVeto[];
  /** work state per session ID — drives the rail's status LEDs. */
  sessionStates: Record<string, SessionWorkState>;
  busStatus: BusStatus;
  busActivity: BusActivityItem[];
  refresh: () => Promise<void>;
  select: (sessionId: string) => void;
  create: (
    pattern: string,
    name: string | undefined,
    workspaceRoots: string[],
    toolResultPresentation: 'BASIC' | 'DETAILED',
    pluginIds: string[],
  ) => Promise<void>;
  remove: (sessionId: string) => Promise<void>;
  sendPrompt: (text: string) => Promise<void>;
  sendAgentPrompt: (sessionId: string, agentId: string, text: string) => Promise<void>;
  notices: Record<string, { text: string; level: 'INFO' | 'WARNING' | 'ERROR' }>;
  dismissNotice: (key: string) => void;
  clearNotices: () => void;
  declineApprovals: () => void;
  resolveVeto: (displayed: PendingVeto, option: string) => Promise<void>;
}

const SessionContext = createScope<SessionContextValue | null>(null);

const MAX_BUS_ACTIVITY = 20;

/** Stable empty array so `vetoes` doesn't break the context memo when absent. */
const NO_VETOES: PendingVeto[] = [];

/**
 * Most-recently-active first — the backend returns creation order, the rail shows
 * latest-on-top so the session the user likely wants is always at the top.
 */
function byActivityDesc(a: SessionEntity, b: SessionEntity): number {
  const millis = (session: SessionEntity): number =>
    toDate(session.lastActiveAt)?.getTime() ?? toDate(session.createdAt)?.getTime() ?? 0;
  return millis(b) - millis(a);
}

/** Bus message types worth surfacing in the bus-activity log. */
const NOTABLE_BUS_TYPES = ['error'];

function summarizeControlFrame(message: ControlFrame): string | undefined {
  const record = message as Record<string, unknown>;
  for (const key of ['reason', 'message', 'decision', 'status']) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

export const SessionProvider = defineComponent(
  (_: { children?: VNodeChild }, { slots }) => {
    let latestAuthStatus = useAuth().status;
    let catalogueVersion = 0;
    let translateLatest: Translate = useI18n().t;
    const sessionsState = shallowRef<SessionEntity[]>([]);
    const currentSessionIdState = shallowRef<string | null>(null);
    const ledgersBySessionState = shallowRef<Record<string, SessionLedger>>({});
    const noticesState = shallowRef<Record<string, { text: string; level: 'INFO' | 'WARNING' | 'ERROR' }>>({});
    const clearSessionNotices = useSubscription();
    const decliningApprovals = new Map<string, symbol>();
    let connectionEpoch = 0;
    const runsBySessionState = shallowRef<Record<string, number>>({});
    const vetoesBySessionState = shallowRef<Record<string, PendingVeto[]>>({});
    const busyBySessionState = shallowRef<Record<string, boolean>>({});
    const nowState = shallowRef(0);
    const busStatusState = shallowRef<BusStatus>('disconnected');
    const busActivityState = shallowRef<BusActivityItem[]>([]);
    const admissions = new Map<string, symbol>();
    let requestCatalogue = () => {};
    const scheduleCatalogueRefresh = useSubscription();
    const syncPluginConnection = useSubscription();
    const syncConnection = useSubscription();
    const observeHistory = useSubscription();
    const recoverOnFocus = useSubscription();
    const observeExecution = useSubscription();
    const updateElapsedTime = useSubscription();
    const cacheEntries = memoize();
    const cacheTokenUsage = memoize();
    const cacheSessionStates = memoize();
    const cacheValue = memoize();

    const clearNotices = () => {
      noticesState.value = {};
    };

    const dismissNotice = (key: string) => {
      const next = { ...noticesState.value };
      delete next[key];
      noticesState.value = next;
    };

    const appendLocal = (sessionId: string, entries: LedgerEntry[]): void => {
      const ledger = ledgersBySessionState.value[sessionId] ?? EMPTY_LEDGER;
      ledgersBySessionState.value = {
        ...ledgersBySessionState.value,
        [sessionId]: {
          ...ledger,
          local: reconcileLocal(ledger.turns ?? [], [...ledger.local, ...entries]),
        },
      };
    };

    /**
     * Apply a freshly fetched turn log, including same-length metadata updates
     * accepted by acceptsHistoryUpdate (keeps object identity —
     * and the derived entries memo — stable across unchanged snapshots). New turns
     * reconcile the local entries they now represent.
     */

    const applyTurns = (sessionId: string, turns: HistoryTurn[]): void => {
      const ledger = ledgersBySessionState.value[sessionId] ?? EMPTY_LEDGER;
      if (!acceptsHistoryUpdate(ledger.turns, turns)) return;
      ledgersBySessionState.value = {
        ...ledgersBySessionState.value,
        [sessionId]: {
          turns,
          local: reconcileLocal(turns, ledger.local),
          liveUsage: ledger.liveUsage?.filter(
            (usage) =>
              !turns.some((turn) => turn.llmUsage?.some((measured) => measured.modelCallId === usage.modelCallId)),
          ),
        },
      };
    };

    const pushBusActivity = (label: string, detail?: string): void => {
      busActivityState.value = [
        { id: nextEntryId('bus'), at: new Date().toISOString(), label, detail },
        ...busActivityState.value,
      ].slice(0, MAX_BUS_ACTIVITY);
    };

    const refresh = async (): Promise<void> => {
      const version = ++catalogueVersion;
      const token = getToken();
      const origin = getBackendAddress();
      const list = (await listSessions()).sort(byActivityDesc);
      if (
        version !== catalogueVersion ||
        latestAuthStatus !== 'signedIn' ||
        token !== getToken() ||
        origin !== getBackendAddress()
      )
        return;
      sessionsState.value = list;
      if (!list.some((session) => session.id === currentSessionIdState.value)) {
        currentSessionIdState.value = list[0]?.id ?? null;
      }
    };

    const select = (sessionId: string): void => {
      currentSessionIdState.value = sessionId;
    };

    const create = async (
      pattern: string,
      name: string | undefined,
      workspaceRoots: string[],
      toolResultPresentation: 'BASIC' | 'DETAILED',
      pluginIds: string[],
    ): Promise<void> => {
      const created = await createSession({
        pattern,
        name,
        workspaceRoots,
        toolResultPresentation,
        pluginIds,
      });
      // Newest goes to the top of the rail and becomes the selection.
      sessionsState.value = [created, ...sessionsState.value];
      currentSessionIdState.value = created.id;
    };

    const remove = async (sessionId: string): Promise<void> => {
      const selected = sessionsState.value.find((session) => session.id === sessionId);
      await deleteSession(sessionId);
      sessionsState.value = sessionsState.value.filter((session) => session.id !== sessionId);
      if (selected === undefined) return;
      {
        const next = { ...ledgersBySessionState.value };
        delete next[selected.id];
        ledgersBySessionState.value = next;
      }
      currentSessionIdState.value =
        currentSessionIdState.value === selected.id ? null : currentSessionIdState.value;
    };

    const submitPrompt = async (sessionId: string, agentId: string | null, text: string): Promise<void> => {
      const session = sessionsState.value.find((candidate) => candidate.id === sessionId);
      const key = JSON.stringify([sessionId, agentId]);
      if (!session || admissions.has(key)) throw new Error('Prompt was not accepted');
      const operation = Symbol('admission');
      admissions.set(key, operation);
      const token = getToken();
      const origin = getBackendAddress();
      const epoch = connectionEpoch;
      const stillAuthorized = () =>
        latestAuthStatus === 'signedIn' &&
        connectionEpoch === epoch &&
        token === getToken() &&
        origin === getBackendAddress() &&
        sessionsState.value.some((candidate) => candidate.id === sessionId);
      clearNotices();
      try {
        await sessionBus.request(sessionId, agentId, text);
        if (!stillAuthorized()) throw new Error('Submission outcome is unconfirmed');
      } catch (error) {
        if (stillAuthorized() && agentId === null) {
          appendLocal(session.id, [errorEntry(promptSubmissionError(error, translateLatest))]);
        }
        throw error;
      } finally {
        if (admissions.get(key) === operation) admissions.delete(key);
        if (stillAuthorized()) {
          const resources = sessionResources(sessionId);
          resources.execution.invalidate();
          resources.records.invalidate();
          resources.history.invalidate();
          resources.agents.invalidate();
        }
      }
    };

    const sendPrompt = async (text: string): Promise<void> => {
      const session = sessionsState.value.find((candidate) => candidate.id === currentSessionIdState.value);
      if (!session) throw new Error('Prompt was not accepted');
      await submitPrompt(session.id, null, text);
    };

    const sendAgentPrompt = async (sessionId: string, agentId: string, text: string): Promise<void> => {
      await submitPrompt(sessionId, agentId, text);
    };

    const declineApprovals = (): void => {
      const sessionId = currentSessionIdState.value;
      const session = sessionsState.value.find((candidate) => candidate.id === sessionId);
      if (sessionId === null || !session || decliningApprovals.has(session.id)) return;
      const operation = Symbol('decline-approvals');
      decliningApprovals.set(session.id, operation);
      const token = getToken();
      const origin = getBackendAddress();
      const epoch = connectionEpoch;
      const afterTurn = Math.max(
        0,
        ...(ledgersBySessionState.value[sessionId]?.turns ?? []).map((turn) => turn.turnNumber),
      );
      const stillAuthorized = () =>
        latestAuthStatus === 'signedIn' &&
        connectionEpoch === epoch &&
        token === getToken() &&
        origin === getBackendAddress() &&
        sessionsState.value.some((candidate) => candidate.id === session.id);
      void (async () => {
        try {
          await sessionBus.declineVetoes(session.id);
          if (stillAuthorized())
            appendLocal(sessionId, [statusEntry(translateLatest('approval.declineConfirmed'), afterTurn)]);
        } catch {
          if (stillAuthorized())
            appendLocal(sessionId, [errorEntry(translateLatest('approval.declineUnconfirmed'), afterTurn)]);
        } finally {
          if (decliningApprovals.get(session.id) === operation) decliningApprovals.delete(session.id);
          if (stillAuthorized()) {
            const resources = sessionResources(session.id);
            resources.execution.invalidate();
            resources.interactions.invalidate();
            resources.history.invalidate();
            resources.records.invalidate();
          }
        }
      })();
    };

    const resolveVeto = async (displayed: PendingVeto, option: string): Promise<void> => {
      const session = sessionsState.value.find((candidate) => candidate.id === currentSessionIdState.value);
      if (
        !session ||
        !vetoesBySessionState.value[session.id]?.includes(displayed) ||
        !displayed.options.includes(option)
      ) {
        throw new Error('Approval is no longer available');
      }
      const { agentId, callId, seq } = displayed;
      sessionBus.resolveVeto(
        { type: 'agent', userId: session.userId, session: session.id, agent: agentId },
        callId,
        option,
        seq,
      );
      sessionResources(session.id).interactions.invalidate();
      const key = vetoKey(displayed);
      vetoesBySessionState.value = {
        ...vetoesBySessionState.value,
        [session.id]: (vetoesBySessionState.value[session.id] ?? []).filter(
          (candidate) => vetoKey(candidate) !== key,
        ),
      };
    };

    const sessionBus = new VetoBus({
      onStatus: (status) => {
        busStatusState.value = status;
        if (status !== 'connected') noticesState.value = {};
      },
      onDelta: (frame: SessionDelta) => {
        const changedSession = sessionsState.value.find((session) => session.id === frame.scope.session);
        const data = frame.data;
        if (!changedSession) {
          pushBusActivity(`delta ${data.type}`, 'text' in data ? data.text.slice(0, 120) : '');
          requestCatalogue();
          return;
        }
        const sessionId = changedSession.id;
        const resources = sessionResources(changedSession.id);
        switch (data.type) {
          case 'token_usage':
            if (
              latestAuthStatus !== 'signedIn' ||
              sessionId !== currentSessionIdState.value ||
              frame.scope.agent !== changedSession.primaryAgentId
            )
              return;
            {
              const ledger = ledgersBySessionState.value[sessionId] ?? EMPTY_LEDGER;
              if (
                ledger.liveUsage?.some((usage) => usage.modelCallId === data.modelCallId) ||
                ledger.turns?.some((turn) =>
                  turn.llmUsage?.some((usage) => usage.modelCallId === data.modelCallId),
                )
              )
                return;
              ledgersBySessionState.value = {
                ...ledgersBySessionState.value,
                [sessionId]: { ...ledger, liveUsage: [...(ledger.liveUsage ?? []), data] },
              };
            }
            return;
          case 'progress':
          case 'notice': {
            const text = data.type === 'notice' ? data.text : data.content;
            if (latestAuthStatus !== 'signedIn' || sessionId !== currentSessionIdState.value || !text.trim())
              return;
            const key = JSON.stringify([frame.scope.session, frame.scope.agent]);
            noticesState.value = {
              ...noticesState.value,
              [key]: { text, level: data.type === 'notice' ? data.level : 'INFO' },
            };
            return;
          }
          case 'tool_result':
            vetoesBySessionState.value = {
              ...vetoesBySessionState.value,
              [changedSession.id]: (vetoesBySessionState.value[changedSession.id] ?? []).filter(
                (veto) => veto.agentId !== frame.scope.agent || veto.callId !== data.callId,
              ),
            };
            resources.interactions.invalidate();
            return;
          case 'thought':
          case 'message':
            if (frame.scope.agent !== changedSession.primaryAgentId) return;
            appendLocal(sessionId, [liveEntry(data.type, data.text, data.turnNumber, frame.emittedAt)]);
            return;
          default:
            // Durable records and history are read through their REST resources.
            return;
        }
      },
      onMessage: (message: ControlFrame) => {
        if (message.type === 'action') {
          if (latestAuthStatus !== 'signedIn') return;
          const session = sessionsState.value.find((value) => value.id === message.scope.session);
          if (!session) {
            requestCatalogue();
            return;
          }
          const resources = sessionResources(session.id);
          message.resources.filter(isSessionResourceName).forEach((key) => resources[key].invalidate());
          publishSessionAction(session.id, message.resources);
          return;
        }
        if (message.type === 'plugin_action') {
          const session = sessionsState.value.find((value) => value.id === message.scope.session);
          if (session && latestAuthStatus === 'signedIn')
            publishPluginAction(session.id, message.topic, message.data);
          return;
        }
        if (message.type === 'done' || (message.type === 'error' && message.scope.session != null)) {
          const changed = sessionsState.value.find((session) => session.id === message.scope.session);
          if (!changed || latestAuthStatus !== 'signedIn') return;
          if (message.type === 'error' && message.scope.agent === changed.primaryAgentId) {
            appendLocal(changed.id, [
              errorEntry(message.content, message.turnNumber >= 0 ? message.turnNumber : undefined),
            ]);
          }
          // Completion cannot clear a newer request. Reconcile authoritative state.
          const resources = sessionResources(changed.id);
          resources.records.invalidate();
          resources.history.invalidate();
          resources.agents.invalidate();
          resources.execution.invalidate();
          resources.interactions.invalidate();
          requestCatalogue();
          return;
        }
        if (message.type === 'veto') {
          const changed = sessionsState.value.find((session) => session.id === message.scope.session);
          if (!changed || changed.userId !== message.scope.userId || latestAuthStatus !== 'signedIn') return;
          sessionResources(changed.id).interactions.invalidate();
          const veto: PendingVeto = {
            seq: message.seq,
            agentId: message.scope.agent,
            callId: message.callId,
            toolName: message.tool,
            scenario: message.scenario,
            args: message.args,
            options: message.options,
            danger: message.danger ?? undefined,
            relevance: message.relevance ?? undefined,
          };
          {
            const pending = vetoesBySessionState.value[changed.id] ?? [];
            const others = pending.filter((item) => item.agentId !== veto.agentId || item.callId !== veto.callId);
            vetoesBySessionState.value = {
              ...vetoesBySessionState.value,
              [changed.id]: mergeVetoes(pending, [...others, veto]),
            };
          }
          return;
        }
        if (NOTABLE_BUS_TYPES.includes(message.type)) {
          pushBusActivity(message.type, summarizeControlFrame(message));
        }
      },
    });

    return () => {
      const children = slots.default?.();

      const { status: authStatus } = useAuth();

      latestAuthStatus = authStatus;

      const { t } = useI18n();

      translateLatest = t;

      const sessions = sessionsState.value;
      const currentSessionId = currentSessionIdState.value;
      const ledgersBySession = ledgersBySessionState.value;
      const notices = noticesState.value;
      clearSessionNotices(() => {
        noticesState.value = {};
      }, [currentSessionId, authStatus]);

      // A prompt run belongs to its session, not to the window: session ID →
      // start millis. Switching sessions must not carry the spinner over.
      const runsBySession = runsBySessionState.value;
      // Authoritative interaction snapshots per session, refreshed by registry events.
      const vetoesBySession = vetoesBySessionState.value;

      const busyBySession = busyBySessionState.value;
      const now = nowState.value;
      const busStatus = busStatusState.value;

      const busActivity = busActivityState.value;

      scheduleCatalogueRefresh(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let disposed = false;
        requestCatalogue = () => {
          if (timer !== null || disposed) return;
          timer = setTimeout(() => {
            void refresh()
              .catch(() => undefined)
              .finally(() => {
                timer = null;
              });
          }, 250);
        };
        return () => {
          disposed = true;
          if (timer !== null) clearTimeout(timer);
          requestCatalogue = () => {};
        };
      }, [refresh]);

      syncPluginConnection(() => {
        setPluginConnected(authStatus === 'signedIn' && busStatus === 'connected');
        return () => setPluginConnected(false);
      }, [authStatus, busStatus]);

      // Connect the bus and load sessions when signed in; tear down on sign-out.
      syncConnection(() => {
        if (authStatus === 'signedIn') {
          sessionBus.connect();
          void refresh().catch(() => {
            // The 401 handler or the rail's own error path surfaces failures.
          });
          return () => {
            catalogueVersion += 1;
            connectionEpoch += 1;
            decliningApprovals.clear();
            sessionBus.disconnect();
          };
        }
        catalogueVersion += 1;
        sessionBus.disconnect();
        sessionsState.value = [];
        currentSessionIdState.value = null;
        ledgersBySessionState.value = {};
        noticesState.value = {};
        runsBySessionState.value = {};
        vetoesBySessionState.value = {};
        admissions.clear();
        busActivityState.value = [];
        resetSessionResources();
        busyBySessionState.value = {};
      }, [authStatus, refresh]);

      // One history subscription per selected or locally running session. Other sessions
      // retain dirty cached snapshots until they are observed again.
      observeHistory(() => {
        if (authStatus !== 'signedIn') return;
        const sessionIds = new Set(Object.keys(runsBySession));
        if (currentSessionId !== null) sessionIds.add(currentSessionId);
        const subscriptions = [...sessionIds].flatMap((sessionId) => {
          const session = sessions.find((candidate) => candidate.id === sessionId);
          if (!session) return [];
          const history = sessionResources(session.id).history;
          const update = () => {
            const snapshot = history.getSnapshot();
            if (snapshot.data !== null) applyTurns(sessionId, snapshot.data);
          };
          const unsubscribe = history.subscribe(update);
          update();
          return [unsubscribe];
        });
        return () => subscriptions.forEach((unsubscribe) => unsubscribe());
      }, [authStatus, currentSessionId, sessions, runsBySession, applyTurns]);

      // Recover observed resources once on connection/focus, using the same coalescing queue.
      recoverOnFocus(() => {
        if (authStatus !== 'signedIn') return;
        const recover = () => {
          if (document.visibilityState !== 'visible') return;
          if (busStatus !== 'connected') sessionBus.connect();
          recoverSessionResources();
          recoverPluginFrontends();
          void refresh().catch(() => undefined);
        };
        if (busStatus === 'connected') recoverSessionResources();
        window.addEventListener('focus', recover);
        document.addEventListener('visibilitychange', recover);
        return () => {
          window.removeEventListener('focus', recover);
          document.removeEventListener('visibilitychange', recover);
        };
      }, [authStatus, busStatus, refresh]);

      // Execution/interaction summaries are observed for each rail session, including
      // work initiated in another window. Task details only load for the selected session.
      observeExecution(() => {
        if (authStatus !== 'signedIn') return;
        const subscriptions: (() => void)[] = [];
        for (const session of sessions) {
          const resources = sessionResources(session.id);
          const execution = () => {
            const snapshot = resources.execution.getSnapshot();
            if (snapshot.data === null || snapshot.stale || snapshot.error !== null) return;
            const busy = snapshot.data.some((agent) => agent.busy);
            if (busyBySessionState.value[session.id] !== busy) {
              busyBySessionState.value = { ...busyBySessionState.value, [session.id]: busy };
            }
            const primaryBusy = snapshot.data.some(
              (agent) => agent.agentId === session.primaryAgentId && agent.busy,
            );
            const runs = runsBySessionState.value;
            if (primaryBusy && runs[session.id] === undefined) {
              runsBySessionState.value = { ...runs, [session.id]: Date.now() };
            } else if (!primaryBusy && session.id in runs) {
              const next = { ...runs };
              delete next[session.id];
              runsBySessionState.value = next;
            }
          };
          const interactions = () => {
            const snapshot = resources.interactions.getSnapshot();
            if (!resources.interactions.current || snapshot.data === null || snapshot.stale) return;
            const { vetoes } = snapshot.data;
            vetoesBySessionState.value = {
              ...vetoesBySessionState.value,
              [session.id]: mergeVetoes(vetoesBySessionState.value[session.id] ?? [], vetoes),
            };
          };
          subscriptions.push(
            resources.execution.subscribe(execution),
            resources.interactions.subscribe(interactions),
          );
          execution();
          interactions();
        }
        return () => subscriptions.forEach((unsubscribe) => unsubscribe());
      }, [authStatus, sessions, currentSessionId]);

      // Elapsed ticker: re-render once a second while the current session has a run.
      const pending = currentSessionId !== null && runsBySession[currentSessionId] !== undefined;
      updateElapsedTime(() => {
        if (!pending) return;
        nowState.value = Date.now();
        const timer = setInterval(() => (nowState.value = Date.now()), 1000);
        return () => clearInterval(timer);
      }, [pending]);
      const elapsedSeconds = pending
        ? Math.max(0, Math.floor((now - runsBySession[currentSessionId as string]) / 1000))
        : 0;

      const currentLedger =
        currentSessionId !== null ? (ledgersBySession[currentSessionId] ?? EMPTY_LEDGER) : EMPTY_LEDGER;
      const entries = cacheEntries(() => deriveEntries(currentLedger), [currentLedger]);
      const tokenUsage = cacheTokenUsage(
        () => tokenUsageFromHistory(currentLedger.turns ?? [], currentLedger.liveUsage),
        [currentLedger],
      );
      const vetoes = currentSessionId ? (vetoesBySession[currentSessionId] ?? NO_VETOES) : NO_VETOES;
      const sessionStates = cacheSessionStates<Record<string, SessionWorkState>>(() => {
        const states: Record<string, SessionWorkState> = {};
        for (const session of sessions) {
          states[session.id] =
            (vetoesBySession[session.id] ?? []).length > 0
              ? 'awaiting'
              : busyBySession[session.id] || runsBySession[session.id] !== undefined
                ? 'working'
                : 'idle';
        }
        return states;
      }, [sessions, vetoesBySession, runsBySession, busyBySession]);

      const value = cacheValue<SessionContextValue>(
        () => ({
          sessions,
          currentSessionId,
          entries,
          tokenUsage,
          pending,
          elapsedSeconds,
          vetoes,
          sessionStates,
          busStatus,
          busActivity,
          refresh,
          select,
          create,
          remove,
          sendPrompt,
          sendAgentPrompt,
          notices,
          dismissNotice,
          clearNotices,
          declineApprovals,
          resolveVeto,
        }),
        [
          sessions,
          currentSessionId,
          entries,
          tokenUsage,
          pending,
          elapsedSeconds,
          vetoes,
          sessionStates,
          busStatus,
          busActivity,
          refresh,
          select,
          create,
          remove,
          sendPrompt,
          sendAgentPrompt,
          notices,
          dismissNotice,
          clearNotices,
          declineApprovals,
          resolveVeto,
        ],
      );

      return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
    };
  },
  { name: 'SessionProvider', inheritAttrs: false },
);

export function useSessions(): SessionContextValue {
  const context = readScope(SessionContext);
  if (context === null) {
    throw new Error('useSessions must be used within SessionProvider');
  }
  return context;
}
