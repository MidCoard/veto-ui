import { publishSessionAction } from './sessionActions';
import { publishPluginAction, setPluginConnected, recoverPluginFrontends } from '../plugins/events';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getToken } from '../api/client';
import { promptSubmissionError } from '../lib/promptSubmissionError';
import {
  createSession,
  deleteSession,
  listSessions,
} from '../api/endpoints';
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
  liveEntry,
  nextEntryId,
  reconcileLocal,
} from './ledger';
import type { LedgerEntry, SessionLedger } from './ledger';
import type { HistoryTurn } from '../api/types';
import { tokenUsageFromHistory, type TokenUsage } from '../lib/tokenUsage';
import { getBackendAddress } from '../config/backend';
import { sessionResources, resetSessionResources, recoverSessionResources, isSessionResourceName } from './sessionResources';

/**
 * SessionContext — sessions from REST, one shared VetoBus, and the per-session
 * audit ledger.
 *
 * The backend turn log (GET /api/sessions/{name}/history) owns durable content:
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
 *     reconcile that state; acknowledged decisions and tool-result deltas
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
  currentName: string | null;
  /** Entries for the currently selected session. */
  entries: LedgerEntry[];
  tokenUsage: TokenUsage;
  /** True when the CURRENT session has a prompt in flight. */
  pending: boolean;
  elapsedSeconds: number;
  /** Pending HITL vetoes for the current session (parked tool calls). */
  vetoes: PendingVeto[];
  /** work state per session name — drives the rail's status LEDs. */
  sessionStates: Record<string, SessionWorkState>;
  busStatus: BusStatus;
  busActivity: BusActivityItem[];
  refresh: () => Promise<void>;
  select: (name: string) => void;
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
  resolveVeto: (callId: string, option: string) => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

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

export const SessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { status: authStatus } = useAuth();
  const authStatusRef = useRef(authStatus);
  authStatusRef.current = authStatus;
  const catalogueVersion = useRef(0);
  const { t } = useI18n();
  // Ref mirror so long-lived callbacks/effects always read the current locale.
  const tRef = useRef<Translate>(t);
  tRef.current = t;

  const [sessions, setSessions] = useState<SessionEntity[]>([]);
  const [currentName, setCurrentName] = useState<string | null>(null);
  const [ledgersBySession, setLedgersBySession] = useState<Record<string, SessionLedger>>({});
  const [notices, setNotices] = useState<Record<string, { text: string; level: 'INFO' | 'WARNING' | 'ERROR' }>>({});
  const clearNotices = useCallback(() => { setNotices({}); }, []);
  const dismissNotice = useCallback((key: string) => {
    setNotices(previous => { const next = { ...previous }; delete next[key]; return next; });
  }, []);
  useEffect(() => { setNotices({}); }, [currentName, authStatus]);
  const ledgersRef = useRef(ledgersBySession);
  ledgersRef.current = ledgersBySession;
  const decliningApprovals = useRef(new Map<string, symbol>());
  const connectionEpoch = useRef(0);
  // A prompt run belongs to its session, not to the window: session name →
  // start millis. Switching sessions must not carry the spinner over.
  const [runsBySession, setRunsBySession] = useState<Record<string, number>>({});
  // Authoritative interaction snapshots per session, refreshed by registry events.
  const [vetoesBySession, setVetoesBySession] = useState<Record<string, PendingVeto[]>>({});
  const vetoesRef = useRef(vetoesBySession);
  vetoesRef.current = vetoesBySession;
  const [busyBySession, setBusyBySession] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(0);
  const [busStatus, setBusStatus] = useState<BusStatus>('disconnected');

  const [busActivity, setBusActivity] = useState<BusActivityItem[]>([]);

  // Refs the bus listeners read, so the single VetoBus instance never holds
  // stale closures.
  const sessionsRef = useRef<SessionEntity[]>([]);
  sessionsRef.current = sessions;
  const currentNameRef = useRef<string | null>(null);
  currentNameRef.current = currentName;
  // Only admission is local. Execution state comes from resource snapshots.
  const admissions = useRef(new Map<string, symbol>());
  const appendLocal = useCallback((sessionName: string, entries: LedgerEntry[]): void => {
    setLedgersBySession((prev) => {
      const ledger = prev[sessionName] ?? EMPTY_LEDGER;
      return { ...prev, [sessionName]: { ...ledger, local: reconcileLocal(ledger.turns ?? [], [...ledger.local, ...entries]) } };
    });
  }, []);

  /**
   * Apply a freshly fetched turn log, including same-length metadata updates
   * accepted by acceptsHistoryUpdate (keeps object identity —
   * and the derived entries memo — stable across unchanged snapshots). New turns
   * reconcile the local entries they now represent.
   */
  const applyTurns = useCallback((sessionName: string, turns: HistoryTurn[]): void => {
    setLedgersBySession((prev) => {
      const ledger = prev[sessionName] ?? EMPTY_LEDGER;
      if (!acceptsHistoryUpdate(ledger.turns, turns)) return prev;
      return {
        ...prev,
        [sessionName]: { turns, local: reconcileLocal(turns, ledger.local),
          liveUsage: ledger.liveUsage?.filter(usage => !turns.some(turn => turn.llmUsage?.some(measured => measured.modelCallId === usage.modelCallId))),
        },
      };
    });
  }, []);

  const pushBusActivity = useCallback((label: string, detail?: string): void => {
    setBusActivity((prev) =>
      [
        { id: nextEntryId('bus'), at: new Date().toISOString(), label, detail },
        ...prev,
      ].slice(0, MAX_BUS_ACTIVITY),
    );
  }, []);

  const requestCatalogueRef = useRef<() => void>(() => {});

  // The single shared bus instance, created once for the provider's lifetime.
  const busRef = useRef<VetoBus | null>(null);
  if (busRef.current === null) {
    busRef.current = new VetoBus({
      onStatus: (status) => { setBusStatus(status); if (status !== 'connected') setNotices({}); },
      onDelta: (frame: SessionDelta) => {
        const changedSession = sessionsRef.current.find(session => session.id === frame.scope.session);
        const data = frame.data;
        if (!changedSession) {
          pushBusActivity(`delta ${data.type}`, 'text' in data ? data.text.slice(0, 120) : '');
          requestCatalogueRef.current();
          return;
        }
        const sessionName = changedSession.name;
        const resources = sessionResources(sessionName, changedSession.id);
        switch (data.type) {
          case 'token_usage':
            if (authStatusRef.current !== 'signedIn' || sessionName !== currentNameRef.current || frame.scope.agent !== changedSession.primaryAgentId) return;
            setLedgersBySession(previous => {
              const ledger = previous[sessionName] ?? EMPTY_LEDGER;
              if (ledger.liveUsage?.some(usage => usage.modelCallId === data.modelCallId)
                || ledger.turns?.some(turn => turn.llmUsage?.some(usage => usage.modelCallId === data.modelCallId))) return previous;
              return { ...previous, [sessionName]: { ...ledger, liveUsage: [...(ledger.liveUsage ?? []), data] } };
            });
            return;
          case 'progress':
          case 'notice': {
            const text = data.type === 'notice' ? data.text : data.content;
            if (authStatusRef.current !== 'signedIn' || sessionName !== currentNameRef.current || !text.trim()) return;
            const key = JSON.stringify([frame.scope.session, frame.scope.agent]);
            setNotices(previous => ({ ...previous, [key]: { text, level: data.type === 'notice' ? data.level : 'INFO' } }));
            return;
          }
          case 'tool_result':
            setVetoesBySession(previous => ({ ...previous,
              [sessionName]: (previous[sessionName] ?? []).filter(veto => veto.agentId !== frame.scope.agent || veto.callId !== data.callId) }));
            resources.interactions.invalidate();
            return;
          case 'thought':
          case 'message':
            if (frame.scope.agent !== changedSession.primaryAgentId) return;
            appendLocal(sessionName, [liveEntry(data.type, data.text, data.turnNumber, frame.emittedAt)]);
            return;
          default:
            // Durable records and history are read through their REST resources.
            return;
        }
      },
      onMessage: (message: ControlFrame) => {
        if (message.type === 'action') {
          if (authStatusRef.current !== 'signedIn') return;
          const session = sessionsRef.current.find(value => value.id === message.scope.session);
          if (!session) { requestCatalogueRef.current(); return; }
          const resources = sessionResources(session.name, session.id);
          message.resources.filter(isSessionResourceName).forEach(key => resources[key].invalidate());
          publishSessionAction(session.name, message.resources);
          return;
        }
        if (message.type === 'plugin_action') {
          const session = sessionsRef.current.find(value => value.id === message.scope.session);
          if (session && authStatusRef.current === 'signedIn')
            publishPluginAction(session.name, message.topic, message.data);
          return;
        }
        if (message.type === 'done' || (message.type === 'error' && message.scope.session != null)) {
          const changed = sessionsRef.current.find(session => session.id === message.scope.session);
          if (!changed || authStatusRef.current !== 'signedIn') return;
          if (message.type === 'error' && message.scope.agent === changed.primaryAgentId) {
            appendLocal(changed.name, [errorEntry(message.content, message.turnNumber >= 0 ? message.turnNumber : undefined)]);
          }
          // Completion cannot clear a newer request. Reconcile authoritative state.
          const resources = sessionResources(changed.name, changed.id);
          resources.records.invalidate();
          resources.history.invalidate();
          resources.agents.invalidate();
          resources.execution.invalidate();
          resources.interactions.invalidate();
          requestCatalogueRef.current();
          return;
        }
        if (message.type === 'veto') {
          const changed = sessionsRef.current.find(session => session.id === message.scope.session);
          if (!changed || authStatusRef.current !== 'signedIn') return;
          sessionResources(changed.name, changed.id).interactions.invalidate();
          const veto: PendingVeto = { seq: message.seq, agentId: message.scope.agent, callId: message.callId,
            toolName: message.tool, args: message.args, options: message.options, danger: message.danger ?? undefined, relevance: message.relevance ?? undefined };
          setVetoesBySession(previous => ({ ...previous,
            [changed.name]: [...(previous[changed.name] ?? []).filter(item => item.agentId !== veto.agentId || item.callId !== veto.callId), veto] }));
          return;
        }
        if (NOTABLE_BUS_TYPES.includes(message.type)) {
          pushBusActivity(message.type, summarizeControlFrame(message));
        }
      },
    });
  }

  const refresh = useCallback(async (): Promise<void> => {
    const version = ++catalogueVersion.current;
    const token = getToken();
    const origin = getBackendAddress();
    const list = (await listSessions()).sort(byActivityDesc);
    if (version !== catalogueVersion.current || authStatusRef.current !== 'signedIn' || token !== getToken() || origin !== getBackendAddress()) return;
    setSessions(list);
    setCurrentName((current) => {
      if (current !== null && list.some((session) => session.name === current)) return current;
      // Default to the latest session (the sorted head), never a random old one.
      return list.length > 0 ? list[0].name : null;
    });
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    requestCatalogueRef.current = () => {
      if (timer !== null || disposed) return;
      timer = setTimeout(() => {
        void refresh().catch(() => undefined).finally(() => { timer = null; });
      }, 250);
    };
    return () => { disposed = true; if (timer !== null) clearTimeout(timer); requestCatalogueRef.current = () => {}; };
  }, [refresh]);

  useEffect(() => {
    setPluginConnected(authStatus === 'signedIn' && busStatus === 'connected');
    return () => setPluginConnected(false);
  }, [authStatus, busStatus]);

  // Connect the bus and load sessions when signed in; tear down on sign-out.
  useEffect(() => {
    if (authStatus === 'signedIn') {
      busRef.current?.connect();
      void refresh().catch(() => {
        // The 401 handler or the rail's own error path surfaces failures.
      });
      return () => { catalogueVersion.current += 1; connectionEpoch.current += 1; decliningApprovals.current.clear(); busRef.current?.disconnect(); };
    }
    catalogueVersion.current += 1;
    busRef.current?.disconnect();
    setSessions([]);
    setCurrentName(null);
    setLedgersBySession({});
    setNotices({});
    setRunsBySession({});
    setVetoesBySession({});
    admissions.current.clear();
    setBusActivity([]);
    resetSessionResources();
    setBusyBySession({});
  }, [authStatus, refresh]);

  // One history subscription per selected or locally running session. Other sessions
  // retain dirty cached snapshots until they are observed again.
  useEffect(() => {
    if (authStatus !== 'signedIn') return;
    const names = new Set(Object.keys(runsBySession));
    if (currentName !== null) names.add(currentName);
    const subscriptions = [...names].flatMap(name => {
      const session = sessions.find(candidate => candidate.name === name);
      if (!session) return [];
      const history = sessionResources(name, session.id).history;
      const update = () => {
        const snapshot = history.getSnapshot();
        if (snapshot.data !== null) applyTurns(name, snapshot.data);
      };
      const unsubscribe = history.subscribe(update);
      update();
      return [unsubscribe];
    });
    return () => subscriptions.forEach(unsubscribe => unsubscribe());
  }, [authStatus, currentName, sessions, runsBySession, applyTurns]);

  // Recover observed resources once on connection/focus, using the same coalescing queue.
  useEffect(() => {
    if (authStatus !== 'signedIn') return;
    const recover = () => {
      if (document.visibilityState !== 'visible') return;
      if (busStatus !== 'connected') busRef.current?.connect();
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
  useEffect(() => {
    if (authStatus !== 'signedIn') return;
    const subscriptions: (() => void)[] = [];
    for (const session of sessions) {
      const resources = sessionResources(session.name, session.id);
      const execution = () => {
        const snapshot = resources.execution.getSnapshot();
        if (snapshot.data === null || snapshot.stale || snapshot.error !== null) return;
        setBusyBySession(previous => {
          const busy = snapshot.data!.some(agent => agent.busy);
          return previous[session.name] === busy ? previous : { ...previous, [session.name]: busy };
        });
        const primaryBusy = snapshot.data.some(agent => agent.agentId === session.primaryAgentId && agent.busy);
        setRunsBySession(previous => {
          if (primaryBusy) return previous[session.name] === undefined ? { ...previous, [session.name]: Date.now() } : previous;
          if (!(session.name in previous)) return previous;
          const next = { ...previous }; delete next[session.name]; return next;
        });
      };
      const interactions = () => {
        const snapshot = resources.interactions.getSnapshot();
        if (snapshot.data === null || snapshot.stale) return;
        // Authoritative replacement removes approvals resolved in another window.
        setVetoesBySession(previous => previous[session.name] === snapshot.data!.vetoes ? previous : { ...previous, [session.name]: snapshot.data!.vetoes });
      };
      subscriptions.push(resources.execution.subscribe(execution), resources.interactions.subscribe(interactions));
      execution(); interactions();
    }
    return () => subscriptions.forEach(unsubscribe => unsubscribe());
  }, [authStatus, sessions, currentName]);

  // Elapsed ticker: re-render once a second while the current session has a run.
  const pending = currentName !== null && runsBySession[currentName] !== undefined;
  useEffect(() => {
    if (!pending) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pending]);
  const elapsedSeconds = pending
    ? Math.max(0, Math.floor((now - runsBySession[currentName as string]) / 1000))
    : 0;

  const select = useCallback((name: string): void => {
    setCurrentName(name);
  }, []);

  const create = useCallback(
    async (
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
      setSessions((prev) => [created, ...prev]);
      setCurrentName(created.name);
    },
    [],
  );

  const remove = useCallback(
    async (sessionId: string): Promise<void> => {
      const selected = sessionsRef.current.find((session) => session.id === sessionId);
      await deleteSession(sessionId);
      setSessions((prev) => prev.filter((session) => session.id !== sessionId));
      if (selected === undefined) return;
      const remaining = sessionsRef.current.filter((session) => session.id !== sessionId);
      // Name-based conversation APIs share caches while a same-named sibling remains.
      if (remaining.some((session) => session.name === selected.name)) return;
      setLedgersBySession((prev) => {
        const next = { ...prev };
        delete next[selected.name];
        return next;
      });
      setCurrentName((current) => (current === selected.name ? null : current));
    },
    [],
  );

  const submitPrompt = useCallback(async (sessionId: string, agentId: string | null, text: string): Promise<void> => {
    const session = sessionsRef.current.find(candidate => candidate.id === sessionId);
    const bus = busRef.current;
    const key = JSON.stringify([sessionId, agentId]);
    if (!session || !bus || admissions.current.has(key)) throw new Error('Prompt was not accepted');
    const operation = Symbol('admission');
    admissions.current.set(key, operation);
    const token = getToken();
    const origin = getBackendAddress();
    const epoch = connectionEpoch.current;
    const stillAuthorized = () => authStatusRef.current === 'signedIn' && connectionEpoch.current === epoch
      && token === getToken() && origin === getBackendAddress()
      && sessionsRef.current.some(candidate => candidate.id === sessionId);
    clearNotices();
    try {
      await bus.request(sessionId, agentId, text);
      if (!stillAuthorized()) throw new Error('Submission outcome is unconfirmed');
    } catch (error) {
      if (stillAuthorized() && agentId === null) {
        appendLocal(session.name, [errorEntry(promptSubmissionError(error, tRef.current))]);
      }
      throw error;
    } finally {
      if (admissions.current.get(key) === operation) admissions.current.delete(key);
      if (stillAuthorized()) {
        const resources = sessionResources(session.name, sessionId);
        resources.execution.invalidate(); resources.records.invalidate(); resources.history.invalidate(); resources.agents.invalidate();
      }
    }
  }, [appendLocal, clearNotices]);

  const sendPrompt = useCallback(async (text: string): Promise<void> => {
    const session = sessionsRef.current.find(candidate => candidate.name === currentNameRef.current);
    if (!session) throw new Error('Prompt was not accepted');
    await submitPrompt(session.id, null, text);
  }, [submitPrompt]);

  const sendAgentPrompt = useCallback(async (sessionId: string, agentId: string, text: string): Promise<void> => {
    await submitPrompt(sessionId, agentId, text);
  }, [submitPrompt]);

  const declineApprovals = useCallback((): void => {
    const name = currentNameRef.current;
    const session = sessionsRef.current.find(candidate => candidate.name === name);
    if (name === null || !session || decliningApprovals.current.has(session.id)) return;
    const operation = Symbol('decline-approvals');
    decliningApprovals.current.set(session.id, operation);
    const token = getToken();
    const origin = getBackendAddress();
    const epoch = connectionEpoch.current;
    const afterTurn = Math.max(0, ...(ledgersRef.current[name]?.turns ?? []).map(turn => turn.turnNumber));
    const stillAuthorized = () => authStatusRef.current === 'signedIn'
      && connectionEpoch.current === epoch && token === getToken() && origin === getBackendAddress()
      && sessionsRef.current.some(candidate => candidate.id === session.id && candidate.name === name);
    void (async () => {
      try {
        if (!busRef.current) throw new Error('Approval connection is unavailable');
        await busRef.current.declineVetoes(session.id);
        if (stillAuthorized()) appendLocal(name, [errorEntry(tRef.current('approval.declineConfirmed'), afterTurn)]);
      } catch {
        if (stillAuthorized()) appendLocal(name, [errorEntry(tRef.current('approval.declineUnconfirmed'), afterTurn)]);
      } finally {
        if (decliningApprovals.current.get(session.id) === operation) decliningApprovals.current.delete(session.id);
        if (stillAuthorized()) {
          const resources = sessionResources(name, session.id);
          resources.execution.invalidate();
          resources.interactions.invalidate();
          resources.history.invalidate();
          resources.records.invalidate();
        }
      }
    })();
  }, [appendLocal]);
  const resolveVeto = useCallback(async (callId: string, option: string): Promise<void> => {
    const name = currentNameRef.current;
    if (name === null) return;
    const session = sessionsRef.current.find(candidate => candidate.name === name);
    const pending = vetoesRef.current[name];
    const candidates = pending?.filter(candidate => candidate.callId === callId) ?? [];
    if (candidates.length !== 1) throw new Error('Approval identity is missing or ambiguous');
    const veto = candidates[0];
    if (!session || !veto?.agentId || !busRef.current) throw new Error('Approval is no longer available');
    busRef.current.resolveVeto({ type: 'agent', userId: session.userId, session: session.id, agent: veto.agentId }, callId, option, veto.seq);
    sessionResources(name, session.id).interactions.invalidate();
    setVetoesBySession((prev) => ({
      ...prev,
      [name]: (prev[name] ?? []).filter(candidate => candidate.agentId !== veto.agentId || candidate.callId !== callId),
    }));
  }, []);

  const currentLedger =
    currentName !== null ? (ledgersBySession[currentName] ?? EMPTY_LEDGER) : EMPTY_LEDGER;
  const entries = useMemo(() => deriveEntries(currentLedger), [currentLedger]);
  const tokenUsage = useMemo(() => tokenUsageFromHistory(currentLedger.turns ?? [], currentLedger.liveUsage), [currentLedger]);
  const vetoes = currentName !== null ? (vetoesBySession[currentName] ?? NO_VETOES) : NO_VETOES;
  const sessionStates = useMemo<Record<string, SessionWorkState>>(() => {
    const states: Record<string, SessionWorkState> = {};
    for (const session of sessions) {
      states[session.name] =
        (vetoesBySession[session.name] ?? []).length > 0
          ? 'awaiting'
          : busyBySession[session.name] || runsBySession[session.name] !== undefined
            ? 'working'
            : 'idle';
    }
    return states;
  }, [sessions, vetoesBySession, runsBySession, busyBySession]);

  const value = useMemo<SessionContextValue>(
    () => ({
      sessions,
      currentName,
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
      currentName,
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

export function useSessions(): SessionContextValue {
  const context = useContext(SessionContext);
  if (context === null) {
    throw new Error('useSessions must be used within SessionProvider');
  }
  return context;
}
