import { RequestRejected } from '../bus/VetoBus';
import { subscribePluginAction } from '../plugins/events';
import { subscribeSessionAction } from './sessionActions';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionProvider, useSessions } from './SessionContext';
import { useSessionResource } from './useSessionResource';
import { resetSessionResources } from './sessionResources';
import type { BusListeners } from '../bus/VetoBus';
import { apiRequest } from '../api/client';
import * as api from '../api/endpoints';

const mock = vi.hoisted(() => ({ listeners: {} as BusListeners, auth: 'signedIn', resolveVeto: vi.fn(), request: vi.fn(), declineVetoes: vi.fn() }));
vi.mock('./AuthContext', () => ({ useAuth: () => ({ status: mock.auth }) }));
vi.mock('../i18n/I18nContext', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../bus/VetoBus', async original => ({ ...await original<typeof import('../bus/VetoBus')>(), VetoBus: class {
  constructor(listeners: BusListeners) { mock.listeners = listeners; }
  connect() { mock.listeners.onStatus?.('connected'); }
  disconnect() {}
  resolveVeto = mock.resolveVeto;
  request = mock.request;
  declineVetoes = mock.declineVetoes;
} }));
vi.mock('../api/client', async original => ({ ...await original<typeof import('../api/client')>(), apiRequest: vi.fn(), setHttpErrorLocalizer: vi.fn() }));
vi.mock('../api/endpoints', () => ({
  listSessions: vi.fn(), getSessionHistory: vi.fn(), getSessionRecords: vi.fn(), listSessionAgents: vi.fn(),
  listVetoes: vi.fn(),
  createSession: vi.fn(), deleteSession: vi.fn(),
}));

function Probe() {
  const context = useSessions();
  const id = context.sessions.find(session => session.name === context.currentName)?.id;
  const records = useSessionResource(context.currentName, 'records', id);
  useSessionResource(context.currentName, 'agents', id);
  return <><output data-testid="vetoes">{JSON.stringify(context.vetoes)}</output><button onClick={() => { void context.resolveVeto('call-1', 'EXEC_DECLINE'); }}>Decline approval</button><button onClick={context.declineApprovals}>Decline approvals</button><button onClick={() => { void context.sendPrompt("synthetic-secret-draft").catch(() => undefined); }}>Submit protected draft</button><output data-testid="notices">{JSON.stringify(context.notices)}</output><output data-testid="entries">{JSON.stringify(context.entries)}</output><div>{context.currentName ?? 'none'}:{context.pending ? 'busy' : 'idle'}:0:{records.data?.rawRecordCount ?? 0}</div></>;
}
const mount = () => <SessionProvider><Probe /><Probe /></SessionProvider>;
const done = () => mock.listeners.onMessage?.({ type: 'done', seq: 0, username: null, scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, requestId: 'completed-request', turnNumber: -1, content: null });

it('keeps primary execution failures through completion and record refresh without leaking child errors', async () => {
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => {
    mock.listeners.onMessage?.({ type: 'error', code: null, username: null, scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'child' }, requestId: 'request', content: 'private child failure', turnNumber: 0, seq: 0 });
    mock.listeners.onMessage?.({ type: 'error', code: null, username: null, scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, requestId: 'request', content: 'Context input budget exceeded', turnNumber: 0, seq: 0 });
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(screen.getAllByTestId('entries')[0]).toHaveTextContent('Context input budget exceeded');
  expect(screen.getAllByTestId('entries')[0]).not.toHaveTextContent('private child failure');
});

beforeEach(() => {
  vi.useFakeTimers(); mock.auth = 'signedIn';
  vi.mocked(api.listSessions).mockResolvedValue([{ id: 'id', userId: 'owner', name: 'example', primaryAgentId: 'primary' } as never]);
  vi.mocked(api.getSessionHistory).mockResolvedValue([]);
  vi.mocked(api.getSessionRecords).mockResolvedValue({ rawRecordCount: 0 } as never);
  vi.mocked(api.listSessionAgents).mockResolvedValue([]);
  vi.mocked(api.listVetoes).mockResolvedValue([]);
  vi.mocked(apiRequest).mockResolvedValue([]);
});
afterEach(() => { cleanup(); resetSessionResources(); vi.resetAllMocks(); vi.useRealTimers(); });

it('shares REST refreshes across panels and stops refreshing unobserved records', async () => {
  const view = render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(api.getSessionRecords).toHaveBeenCalledTimes(1);
  expect(api.listSessionAgents).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(api.listSessionAgents).toHaveBeenCalledTimes(1);
  expect(api.getSessionRecords).toHaveBeenCalledTimes(1);
  vi.mocked(api.getSessionRecords).mockResolvedValue({ rawRecordCount: 2 } as never);
  await act(async () => { mock.listeners.onMessage?.({ type: 'action', scope: { type: 'session', userId: 'owner', session: 'id', agent: null }, resources: ['records', 'history', 'agents'] }); await vi.advanceTimersByTimeAsync(250); });
  expect(api.getSessionRecords).toHaveBeenCalledTimes(2);
  expect(screen.getAllByText('example:idle:0:2')).toHaveLength(2);
  expect(api.listSessionAgents).toHaveBeenCalledTimes(2);
  view.unmount();
  const reads = vi.mocked(api.getSessionRecords).mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(api.getSessionRecords).toHaveBeenCalledTimes(reads);
});

it('receives remote execution state without a local prompt and heals on reconnect', async () => {
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  vi.mocked(apiRequest).mockResolvedValue([{ agentId: 'primary', busy: true }]);
  await act(async () => { mock.listeners.onMessage?.({ type: 'action', scope: { type: 'session', userId: 'owner', session: 'id', agent: null }, resources: ['execution', 'interactions'] }); await vi.advanceTimersByTimeAsync(250); });
  expect(screen.getAllByText('example:busy:0:0')).toHaveLength(2);
  // An old episode-done must not clear a still-busy runtime.
  await act(async () => { done(); await vi.advanceTimersByTimeAsync(500); });
  expect(screen.getAllByText('example:busy:0:0')).toHaveLength(2);
  vi.mocked(apiRequest).mockResolvedValue([]);
  await act(async () => { mock.listeners.onStatus?.('reconnecting'); });
  await act(async () => { mock.listeners.onStatus?.('connected'); });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(screen.getAllByText('example:idle:0:0')).toHaveLength(2);
});

it('ignores a catalogue response after logout', async () => {
  let resolve!: (value: never[]) => void;
  vi.mocked(api.listSessions).mockImplementation(() => new Promise(r => { resolve = r; }));
  const view = render(mount());
  mock.auth = 'signedOut'; view.rerender(mount());
  await act(async () => { resolve([{ id: 'id', name: 'secret' } as never]); });
  expect(screen.getAllByText('none:idle:0:0')).toHaveLength(2);
  expect(api.getSessionRecords).not.toHaveBeenCalled();
});

it('never places a child message into the primary live ledger', async () => {
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => {
    mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'child' }, data: { type: 'message', text: 'child private answer', turnNumber: 0 }, sequence: 4, emittedAt: '' });
  });
  expect(screen.getAllByTestId('entries')[0]).not.toHaveTextContent('child private answer');
  await act(async () => {
    mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, data: { type: 'message', text: 'primary answer', turnNumber: 0 }, sequence: 5, emittedAt: '' });
  });
  expect(screen.getAllByTestId('entries')[0]).toHaveTextContent('primary answer');
});

it('never adds raw submitted text to the local ledger, including rejection', async () => {
  let reject!: (error: unknown) => void;
  mock.request.mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
  render(mount());
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  fireEvent.click(screen.getAllByRole('button', { name: 'Submit protected draft' })[0]);
  expect(screen.getAllByTestId('entries')[0]).not.toHaveTextContent('synthetic-secret-draft');
  await act(async () => { reject(new RequestRejected('Safe rejection', 'PROTECTED_INPUT_UNAVAILABLE')); });
  expect(screen.getAllByTestId('entries')[0]).not.toHaveTextContent('synthetic-secret-draft');
  expect(screen.getAllByTestId('entries')[0]).toHaveTextContent('error.protectedInput');
  expect(mock.request).toHaveBeenCalledExactlyOnceWith('id', null, 'synthetic-secret-draft');
});

it.each(['history-first', 'delta-first'])('reconciles assistant turns by identity when %s and keeps repeated text in later turns', async order => {
  const history = [{ turnNumber: 3, type: 'ASSISTANT_RESPONSE', payload: { content: 'Repeated reply' } }];
  vi.mocked(api.getSessionHistory).mockResolvedValue((order === 'history-first' ? history : []) as never);
  render(mount());
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => {
    for (const turnNumber of [3, 4]) mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, data: { type: 'message', text: 'Repeated reply', turnNumber }, sequence: turnNumber + 10, emittedAt: '2026-10-28T00:00:00Z' });
  });
  const entries = () => JSON.parse(screen.getAllByTestId('entries')[0].textContent ?? '[]');
  expect(entries()).toHaveLength(2);
  vi.mocked(api.getSessionHistory).mockResolvedValue(history as never);
  await act(async () => { done(); await vi.advanceTimersByTimeAsync(500); });
  expect(entries()).toMatchObject([{ id: 'h-3', text: 'Repeated reply' }, { id: 'h-4', text: 'Repeated reply', live: true }]);
  expect(entries()[0].live).toBeUndefined();
  vi.mocked(api.getSessionHistory).mockResolvedValue([...history, { ...history[0], turnNumber: 4 }] as never);
  await act(async () => { done(); await vi.advanceTimersByTimeAsync(500); });
  expect(entries()).toHaveLength(2);
  expect(entries().every((entry: { live?: boolean }) => !entry.live)).toBe(true);
});

it('waits for bulk approval refusal acknowledgement, deduplicates clicks and keeps the notice before later turns', async () => {
  let resolve!: () => void;
  mock.declineVetoes.mockImplementation(() => new Promise<void>(done => { resolve = done; }));
  vi.mocked(api.getSessionHistory).mockResolvedValue([{ turnNumber: 1, type: 'USER_PROMPT', payload: { content: 'Original request' } }] as never);
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  fireEvent.click(screen.getAllByRole('button', { name: 'Decline approvals' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: 'Decline approvals' })[0]);
  expect(mock.declineVetoes).toHaveBeenCalledExactlyOnceWith('id');
  expect(screen.getAllByTestId('entries')[0]).not.toHaveTextContent('approval.declineConfirmed');
  await act(async () => { resolve(); });
  expect(screen.getAllByTestId('entries')[0]).toHaveTextContent('approval.declineConfirmed');
  vi.mocked(api.getSessionHistory).mockResolvedValue([
    { turnNumber: 1, type: 'USER_PROMPT', payload: { content: 'Original request' } },
    { turnNumber: 2, type: 'USER_PROMPT', payload: { content: 'Later request' } },
  ] as never);
  await act(async () => { mock.listeners.onMessage?.({ type: 'action', scope: { type: 'session', userId: 'owner', session: 'id', agent: null }, resources: ['records', 'history', 'agents'] }); await vi.advanceTimersByTimeAsync(250); });
  const entries = screen.getAllByTestId('entries')[0].textContent ?? '';
  expect(entries).toContain('Later request');
  expect(entries.indexOf('approval.declineConfirmed')).toBeLessThan(entries.indexOf('Later request'));
});

it('reports a failed approval refusal without claiming completion and permits an explicit retry', async () => {
  mock.declineVetoes.mockRejectedValue(new Error('offline'));
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Decline approvals' })[0]); });
  expect(screen.getAllByTestId('entries')[0]).toHaveTextContent('approval.declineUnconfirmed');
  expect(screen.getAllByTestId('entries')[0]).not.toHaveTextContent('approval.declineConfirmed');
  expect(screen.getAllByText('example:idle:0:0')).toHaveLength(2);
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Decline approvals' })[0]); });
  expect(mock.declineVetoes).toHaveBeenCalledTimes(2);
});

it('ignores approval refusal feedback arriving after logout', async () => {
  let resolve!: () => void;
  mock.declineVetoes.mockImplementation(() => new Promise<void>(done => { resolve = done; }));
  const view = render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  fireEvent.click(screen.getAllByRole('button', { name: 'Decline approvals' })[0]);
  mock.auth = 'signedOut'; view.rerender(mount());
  await act(async () => { resolve(); });
  expect(screen.getAllByTestId('entries')[0]).not.toHaveTextContent('approval.declineConfirmed');
});

it.each(['notice', 'progress'] as const)('scopes transient %s guidance without changing history or execution and clears it on logout', async type => {
  const view = render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  const historyReads = vi.mocked(api.getSessionHistory).mock.calls.length;
  await act(async () => {
    mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'child' }, data: type === 'notice' ? { type: 'notice', level: 'INFO', text: 'Server guidance' } : { type: 'progress', content: 'Server guidance', percent: 50 }, sequence: 2, emittedAt: '' });
  });
  expect(screen.getAllByTestId('notices')[0]).toHaveTextContent('Server guidance');
  expect(screen.getAllByTestId('notices')[0]).toHaveTextContent('child');
  expect(screen.getAllByTestId('entries')[0]).not.toHaveTextContent('Server guidance');
  expect(api.getSessionHistory).toHaveBeenCalledTimes(historyReads);
  expect(screen.getAllByText('example:idle:0:0')).toHaveLength(2);
  mock.auth = 'signedOut'; view.rerender(mount());
  expect(screen.getAllByTestId('notices')[0]).not.toHaveTextContent('Server guidance');
});

it('replaces guidance in its scope and drops transient notices on disconnection', async () => {
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => {
    mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, data: { type: 'notice', level: 'INFO', text: 'Old guidance' }, sequence: 2, emittedAt: '' });
    mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, data: { type: 'notice', level: 'INFO', text: 'Current guidance' }, sequence: 3, emittedAt: '' });
    done();
  });
  expect(screen.getAllByTestId('notices')[0]).toHaveTextContent('Current guidance');
  expect(screen.getAllByTestId('notices')[0]).not.toHaveTextContent('Old guidance');
  await act(async () => { mock.listeners.onStatus?.('reconnecting'); });
  expect(screen.getAllByTestId('notices')[0]).not.toHaveTextContent('Current guidance');
});

it('clears old guidance before sending and preserves guidance received during submission and completion', async () => {
  let accepted!: () => void;
  mock.request.mockImplementation(() => new Promise(resolve => { accepted = () => resolve(undefined); }));
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => {
    mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, data: { type: 'notice', level: 'INFO', text: 'Old guidance' }, sequence: 2, emittedAt: '' });
  });
  expect(screen.getAllByTestId('notices')[0]).toHaveTextContent('Old guidance');
  fireEvent.click(screen.getAllByText('Submit protected draft')[0]);
  expect(screen.getAllByTestId('notices')[0]).not.toHaveTextContent('Old guidance');
  await act(async () => {
    mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, data: { type: 'notice', level: 'INFO', text: 'New guidance' }, sequence: 3, emittedAt: '' });
    accepted(); done();
  });
  expect(screen.getAllByTestId('notices')[0]).toHaveTextContent('New guidance');
});


it('renders dedicated approval frames and submits a correlated decision through the bus', async () => {
  mock.resolveVeto.mockResolvedValue(undefined);
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  await act(async () => {
    for (const callId of ['call-1', 'call-2']) mock.listeners.onMessage?.({
      type: 'veto', seq: 42, scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, callId, tool: 'run_command',
      scenario: 'EXEC_NETWORK', options: ['EXEC_DECLINE'], args: {}, danger: 'DANGEROUS', relevance: 'LOW',
    });
  });
  expect(screen.getAllByTestId('vetoes')[0]).toHaveTextContent('call-1');
  expect(screen.getAllByTestId('vetoes')[0]).toHaveTextContent('call-2');
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Decline approval' })[0]); });
  expect(mock.resolveVeto).toHaveBeenCalledWith({ type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, 'call-1', 'EXEC_DECLINE', 42);
  expect(screen.getAllByTestId('vetoes')[0]).not.toHaveTextContent('call-1');
  expect(screen.getAllByTestId('vetoes')[0]).toHaveTextContent('call-2');
  await act(async () => { mock.listeners.onDelta?.({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'id', agent: 'primary' }, sequence: 3, emittedAt: '2026-10-12T00:00:00Z', data: { type: 'tool_result', callId: 'call-2', text: 'Declined', success: false, turnNumber: 1 } }); });
  expect(screen.getAllByTestId('vetoes')[0]).toHaveTextContent('[]');
});

it('delivers standalone plugin frames only to their session without requiring completion', async () => {
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  const lifetime = new AbortController();
  const listener = vi.fn();
  const catalog = vi.fn();
  subscribePluginAction('example', 'task', listener, lifetime.signal);
  subscribeSessionAction('example', 'plugin-frontend', catalog, lifetime.signal);
  await act(async () => {
    mock.listeners.onMessage?.({ type: 'plugin_action', scope: { type: 'session', userId: 'owner', session: 'other', agent: null }, topic: 'task', data: { ready: false } });
    mock.listeners.onMessage?.({ type: 'plugin_action', scope: { type: 'session', userId: 'owner', session: 'id', agent: null }, topic: 'task', data: { ready: true } });
  });
  expect(listener).toHaveBeenCalledExactlyOnceWith({ ready: true });
  expect(catalog).not.toHaveBeenCalled();
  await act(async () => {
    mock.listeners.onMessage?.({ type: 'action', scope: { type: 'session', userId: 'owner', session: 'id', agent: null }, resources: ['plugin-frontend'] });
  });
  expect(catalog).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(screen.getAllByText('example:idle:0:0')).toHaveLength(2);
  lifetime.abort();
});

function UsageProbe() { const context = useSessions(); return <output data-testid="live-usage">{context.tokenUsage.total ?? 'unknown'}</output>; }
it('updates existing usage metrics directly from scoped deltas without Done', async () => {
  render(<SessionProvider><Probe /><UsageProbe /></SessionProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  const data = { type: 'token_usage' as const, modelCallId: 'call', inputTokens: 100, outputTokens: 20,
    cacheReadInputTokens: null, cacheCreationInputTokens: null, contextMaxTokens: 8192,
    model: null, provider: null, purpose: null, turnNumber: 1 };
  await act(async () => {
    mock.listeners.onDelta?.({type:'delta',scope:{type:'agent',userId:'owner',session:'id',agent:'child'},data,sequence:1,emittedAt:''});
  });
  expect(screen.getByTestId('live-usage')).toHaveTextContent('unknown');
  await act(async () => {
    for (let i=0;i<2;i++) mock.listeners.onDelta?.({type:'delta',scope:{type:'agent',userId:'owner',session:'id',agent:'primary'},data,sequence:2,emittedAt:''});
  });
  expect(screen.getByTestId('live-usage')).toHaveTextContent('120');
});

it('does not revive completed execution when admission arrives later', async () => {
  let accept!: () => void;
  mock.request.mockReturnValue(new Promise<void>(resolve => { accept = resolve; }));
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  fireEvent.click(screen.getAllByRole('button', { name: 'Submit protected draft' })[0]);
  await act(async () => { done(); await vi.advanceTimersByTimeAsync(500); });
  expect(screen.getAllByText('example:idle:0:0')).toHaveLength(2);
  await act(async () => { accept(); await vi.advanceTimersByTimeAsync(500); });
  expect(screen.getAllByText('example:idle:0:0')).toHaveLength(2);
});

it('keeps authoritative busy state after an unconfirmed submission', async () => {
  let reject!: (error: Error) => void;
  mock.request.mockReturnValue(new Promise<void>((_, fail) => { reject = fail; }));
  render(mount()); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  fireEvent.click(screen.getAllByRole('button', { name: 'Submit protected draft' })[0]);
  vi.mocked(apiRequest).mockResolvedValue([{ agentId: 'primary', busy: true }]);
  await act(async () => {
    mock.listeners.onMessage?.({ type: 'action', scope: { type: 'session', userId: 'owner', session: 'id', agent: null }, resources: ['execution'] });
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(screen.getAllByText('example:busy:0:0')).toHaveLength(2);
  await act(async () => { reject(new Error('unconfirmed')); await vi.advanceTimersByTimeAsync(250); });
  expect(screen.getAllByText('example:busy:0:0')).toHaveLength(2);
  expect(screen.getAllByTestId('entries')[0]).toHaveTextContent('error.promptUnconfirmed');
});
