import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VetoBus } from './VetoBus';
import { setToken } from '../api/client';
import { protocolVersion } from '../protocol';

class Socket {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: Socket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor() { Socket.instances.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(frame: object) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  welcome(version = protocolVersion, seq = 1) {
    this.receive({ type: 'welcome', version, seq, productVersion: '1.0.100' });
  }
  ack() { this.receive({ type: 'heartbeat_ack', timestamp: '2026-10-12T00:00:00Z' }); }
}
beforeEach(() => {
  vi.useFakeTimers(); Socket.instances = []; setToken('test');
  vi.stubGlobal('WebSocket', Socket);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setToken(null); });
function ready(bus: VetoBus): Socket {
  bus.connect(); const socket = Socket.instances[Socket.instances.length - 1];
  socket.open(); socket.welcome(); return socket;
}
it('sends Hello first and admits traffic only after matching Welcome', () => {
  const onDelta = vi.fn(); const onStatus = vi.fn(); const bus = new VetoBus({ onDelta, onStatus }); bus.connect();
  const socket = Socket.instances[0]; socket.open();
  expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({ type: 'hello', version: protocolVersion, seq: 1 });
  expect(bus.getStatus()).toBe('connecting');
  expect(bus.send({ type: 'heartbeat' })).toBe(false);
  socket.welcome(); expect(bus.getStatus()).toBe('connected');
  expect(onStatus).toHaveBeenLastCalledWith('connected');
  socket.receive({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 's', agent: 'agent' }, sequence: 1, emittedAt: '2026-10-12T00:00:00Z', data: { type: 'notice', level: 'INFO', text: 'Ready' } });
  expect(onDelta).toHaveBeenCalledWith(expect.objectContaining({ data: { type: 'notice', level: 'INFO', text: 'Ready' } }));
  bus.disconnect();
});
it.each([[protocolVersion + 1, 1], [protocolVersion, 0]])('rejects an incompatible Welcome (%s, %s)', (version, seq) => {
  const bus = new VetoBus(); bus.connect();
  const socket = Socket.instances[0]; socket.open(); socket.welcome(version, seq);
  expect(bus.getStatus()).toBe('reconnecting'); bus.disconnect();
});
it('times out a missing Welcome', async () => {
  const bus = new VetoBus(); bus.connect(); Socket.instances[0].open();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(bus.getStatus()).toBe('reconnecting'); bus.disconnect();
});
it('reconnects a half-open socket without replaying application frames', async () => {
  const bus = new VetoBus(); const socket = ready(bus);
  await vi.advanceTimersByTimeAsync(90_000);
  expect(socket.close).toHaveBeenCalledWith(4000, expect.any(String));
  expect(bus.getStatus()).toBe('reconnecting');
  expect(JSON.parse(socket.send.mock.calls[1][0])).toEqual({ type: 'heartbeat' });
  await vi.advanceTimersByTimeAsync(2_500);
  expect(Socket.instances).toHaveLength(2); bus.disconnect();
});
it('uses business input as receive activity without suppressing outbound keepalives', async () => {
  const bus = new VetoBus(); const socket = ready(bus);
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(20_000);
    if (i === 4) {
      socket.receive({ type: 'delta', scope: { type: 'global', userId: null, session: null, agent: null }, sequence: 1, emittedAt: '2026-10-12T00:00:00Z', data: { type: 'message', text: 'Alive', turnNumber: -1 } });
    } else socket.receive(completed(0));
  }
  expect(bus.getStatus()).toBe('connected');
  expect(socket.send).toHaveBeenCalledTimes(4);
  expect(socket.send.mock.calls.slice(1).map(([data]) => JSON.parse(data))).toEqual([
    { type: 'heartbeat' }, { type: 'heartbeat' }, { type: 'heartbeat' },
  ]);
  await vi.advanceTimersByTimeAsync(80_000);
  socket.receive({ type: 'invalid' });
  await vi.advanceTimersByTimeAsync(9_000);
  expect(bus.getStatus()).toBe('connected');
  await vi.advanceTimersByTimeAsync(1_000);
  expect(bus.getStatus()).toBe('reconnecting'); bus.disconnect();
  await vi.advanceTimersByTimeAsync(60_000); expect(Socket.instances).toHaveLength(1);
});
it('replaces idle heartbeats with business output without extending receive idle', async () => {
  const bus = new VetoBus(); const socket = ready(bus);
  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(20_000);
    expect(bus.send({ type: 'request', seq: i + 2, sessionId: 'session', agentId: null, raw: 'active' })).toBe(true);
  }
  expect(socket.send).toHaveBeenCalledTimes(5);
  expect(socket.send.mock.calls.slice(1).every(([data]) => JSON.parse(data).type === 'request')).toBe(true);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(bus.getStatus()).toBe('reconnecting'); bus.disconnect();
});
it('treats HeartbeatAck as receive activity even without a pending heartbeat', async () => {
  const bus = new VetoBus(); const socket = ready(bus);
  await vi.advanceTimersByTimeAsync(20_000); socket.ack();
  await vi.advanceTimersByTimeAsync(89_000);
  expect(bus.getStatus()).toBe('connected');
  await vi.advanceTimersByTimeAsync(1_000);
  expect(bus.getStatus()).toBe('reconnecting'); bus.disconnect();
});
it('replies using the server sequence without waiting for an echoed acknowledgment', () => {
  const bus = new VetoBus(); const socket = ready(bus);
  bus.resolveVeto({ type: 'agent', userId: 'owner', session: 'session', agent: 'agent' }, 'call', 'ACCEPT', 42);
  expect(JSON.parse(socket.send.mock.calls[socket.send.mock.calls.length - 1][0])).toMatchObject({ type: 'veto_result', callId: 'call', option: 'ACCEPT', seq: 42 });
  bus.disconnect();
  expect(() => bus.resolveVeto({ type: 'agent', userId: 'owner', session: 'session', agent: 'agent' }, 'call', 'ACCEPT', 42)).toThrow('unavailable');
  const replacement = ready(bus); expect(replacement.send).toHaveBeenCalledTimes(1); bus.disconnect();
});
it('cancels a retry when a status listener disconnects', async () => {
  const bus = new VetoBus();
  bus.setListeners({ onStatus: status => { if (status === 'reconnecting') bus.disconnect(); } });
  const socket = ready(bus); socket.onclose?.({ code: 1006 });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(Socket.instances).toHaveLength(1); expect(bus.getStatus()).toBe('disconnected');
});
it('ignores callbacks from retired sockets', () => {
  const onMessage = vi.fn(); const bus = new VetoBus({ onMessage }); const oldSocket = ready(bus);
  const staleMessage = oldSocket.onmessage; bus.disconnect(); ready(bus);
  staleMessage?.({ data: JSON.stringify({ type: 'heartbeat_ack', timestamp: '2026-10-12T00:00:00Z' }) });
  expect(onMessage).not.toHaveBeenCalled(); expect(bus.getStatus()).toBe('connected'); bus.disconnect();
});

const scope = (session = 'session') => ({ type: 'agent', userId: 'owner', session, agent: 'primary' });
const accepted = (seq: number, session = 'session') => ({ type: 'request_accepted', seq, scope: scope(session), requestId: 'episode' });
const completed = (seq: number, session = 'session') => ({ type: 'done', seq, scope: scope(session), username: null, requestId: 'episode', turnNumber: 1, content: null });

it('waits for exact admission while routing early completion independently', async () => {
  const onMessage = vi.fn(); const bus = new VetoBus({ onMessage }); const socket = ready(bus);
  const settled = vi.fn(); const request = bus.request('session', null, '  raw draft  ').then(settled);
  expect(JSON.parse(socket.send.mock.calls[1][0])).toEqual({ type: 'request', seq: 2, sessionId: 'session', agentId: null, raw: '  raw draft  ' });
  socket.receive(completed(0)); socket.receive(accepted(3)); socket.receive(accepted(2, 'other'));
  await Promise.resolve(); expect(settled).not.toHaveBeenCalled();
  expect(onMessage).toHaveBeenCalledWith(completed(0));
  socket.receive(accepted(2)); await request; expect(settled).toHaveBeenCalledOnce();
  socket.receive(completed(2)); expect(onMessage).toHaveBeenCalledTimes(1);
  bus.disconnect();
});

it('admits different sessions independently and accepts server-selected compaction scope', async () => {
  const bus = new VetoBus(); const socket = ready(bus);
  const firstSettled = vi.fn(); const first = bus.request('one', null, 'first').then(firstSettled);
  const second = bus.request('two', 'child', '/compact');
  socket.receive(accepted(3, 'two')); await second; expect(firstSettled).not.toHaveBeenCalled();
  socket.receive(accepted(2, 'one')); await first; bus.disconnect();
});

it('returns stable protected-input rejections without treating them as execution outcomes', async () => {
  const onMessage = vi.fn(); const bus = new VetoBus({ onMessage }); const socket = ready(bus);
  const result = expect(bus.request('session', null, 'private draft')).rejects.toMatchObject({ code: 'PROTECTED_INPUT_UNAVAILABLE', message: 'Input unavailable' });
  socket.receive({ ...completed(2), type: 'error', content: 'Input unavailable', code: 'PROTECTED_INPUT_UNAVAILABLE' });
  await result; expect(onMessage).not.toHaveBeenCalled(); bus.disconnect();
});

it('waits for exact bulk-refusal completion and ignores broadcast completion', async () => {
  const bus = new VetoBus(); const socket = ready(bus); const settled = vi.fn();
  const result = bus.declineVetoes('session').then(settled);
  expect(JSON.parse(socket.send.mock.calls[1][0])).toEqual({ type: 'decline_vetoes', seq: 2, sessionId: 'session' });
  socket.receive(completed(0)); socket.receive(accepted(2)); await Promise.resolve(); expect(settled).not.toHaveBeenCalled();
  socket.receive(completed(2)); await result; expect(settled).toHaveBeenCalledOnce(); bus.disconnect();
});

it('retires pending submissions on disconnect without replay or stale acceptance', async () => {
  const bus = new VetoBus(); const socket = ready(bus); const stale = socket.onmessage;
  const result = expect(bus.request('session', null, 'draft')).rejects.toThrow('unconfirmed');
  socket.onclose?.({ code: 1006 }); await result;
  const replacement = ready(bus); const settled = vi.fn(); const current = bus.request('session', null, 'new').then(settled);
  stale?.({ data: JSON.stringify(accepted(2)) }); await Promise.resolve(); expect(settled).not.toHaveBeenCalled();
  expect(replacement.send).toHaveBeenCalledTimes(2);
  socket.receive(accepted(3)); await Promise.resolve(); expect(settled).not.toHaveBeenCalled();
  replacement.receive(accepted(3)); await current; bus.disconnect();
});

it('bounds unresolved exchanges and releases capacity after timeout without replay', async () => {
  const bus = new VetoBus(); const socket = ready(bus);
  const requests = Array.from({ length: 64 }, () => bus.request('session', null, 'draft').catch(error => error));
  await expect(bus.request('session', null, 'overflow')).rejects.toThrow('unavailable');
  expect(socket.send).toHaveBeenCalledTimes(65);
  await vi.advanceTimersByTimeAsync(30_000); socket.ack();
  expect((await Promise.all(requests)).every(error => error instanceof Error && error.message.includes('unconfirmed'))).toBe(true);
  const next = bus.request('session', null, 'explicit retry'); socket.receive(accepted(66)); await next;
  bus.disconnect();
});

it('installs correlation before socket send and cleans up a send exception', async () => {
  const bus = new VetoBus(); const socket = ready(bus);
  socket.send.mockImplementationOnce((data: string) => socket.receive(accepted(JSON.parse(data).seq)));
  await bus.request('session', null, 'instant');
  socket.send.mockImplementationOnce(() => { throw new Error('closed'); });
  await expect(bus.request('session', null, 'uncertain')).rejects.toThrow('unconfirmed');
  expect(bus.getStatus()).toBe('reconnecting'); bus.disconnect();
});

it('consumes late correlated outcomes after admission without publishing session state', async () => {
  const onMessage = vi.fn(); const bus = new VetoBus({ onMessage }); const socket = ready(bus);
  const request = bus.request('session', null, 'work'); socket.receive(accepted(2)); await request;
  socket.receive(completed(2));
  socket.receive({ ...completed(2), type: 'error', code: null, content: 'local operation failed' });
  socket.receive(completed(-2));
  socket.receive({ ...completed(-2), type: 'error', code: null, content: 'signed local operation failed' });
  expect(onMessage).not.toHaveBeenCalled();
  socket.receive(completed(0)); expect(onMessage).toHaveBeenCalledExactlyOnceWith(completed(0));
  bus.disconnect();
});

it('retains the draft when an operation ends before admission and consumes later replies', async () => {
  const onMessage = vi.fn(); const bus = new VetoBus({ onMessage }); const socket = ready(bus);
  const request = expect(bus.request('session', null, 'work')).rejects.toThrow('unconfirmed');
  socket.receive(completed(2)); await request;
  socket.receive(accepted(2)); socket.receive(completed(2));
  expect(onMessage).not.toHaveBeenCalled(); bus.disconnect();
});
