import fixtures from '../protocol/fixtures.json';
import { decodeFrame, encodeFrame, type Frame } from '../protocol';
import { describe, it, expect } from 'vitest';
import { classifyFrame, webSocketUrl } from './VetoBus';
import { setBackendAddress } from '../config/backend';

describe('webSocketUrl', () => {
  it('targets the native endpoint directly', () => {
    expect(webSocketUrl('localhost:8443', 'ws', 'tok-123')).toBe(
      'ws://localhost:8443/ws/veto/bus?token=tok-123',
    );
  });

  it('uses the configured backend port and secure scheme', () => {
    setBackendAddress('http://localhost:9443');
    expect(webSocketUrl('localhost:9443', 'wss', 'tok-123')).toBe(
      'wss://localhost:9443/ws/veto/bus?token=tok-123',
    );
  });

  it('encodes the authentication token', () => {
    expect(webSocketUrl('localhost:8443', 'wss', 'token with spaces')).toContain(
      'token=token%20with%20spaces',
    );
  });
});

describe('classifyFrame', () => {
  it('recognizes transient server guidance as an event', () => {
    expect(classifyFrame({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 's', agent: 'a' }, sequence: 1, emittedAt: '2026-10-10T00:00:00Z', data: { type: 'notice', level: 'INFO', text: 'Server guidance' } }))
      .toMatchObject({ family: 'delta', frame: { data: { type: 'notice', level: 'INFO', text: 'Server guidance' } } });
  });
  it('recognizes a SessionDelta by the delta discriminator', () => {
    const incoming = classifyFrame({
      type: 'delta', scope: { type: 'agent', userId: 'owner', session: '3f6b2a1e-1234-4abc-9def-000000000001', agent: 'agent' },
      sequence: 7,
      emittedAt: '2026-08-10T10:00:00Z',
      data: { type: 'thought', text: 'I should read the file first.', turnNumber: 1 },
    });

    expect(incoming).not.toBeNull();
    expect(incoming?.family).toBe('delta');
    if (incoming?.family === 'delta') {
      expect(incoming.frame.data.type).toBe('thought');
      expect(incoming.frame.sequence).toBe(7);
      expect(incoming.frame.data).toMatchObject({ text: 'I should read the file first.' });
    }
  });

  it('recognizes control frames by type', () => {
    const welcome = classifyFrame({
      type: 'welcome',
      version: 5, seq: 1, productVersion: '1.0.100',
    });
    expect(welcome?.family).toBe('control');

    const ack = classifyFrame({ type: 'heartbeat_ack', timestamp: '2026-08-10T10:00:00Z' });
    expect(ack?.family).toBe('control');
    if (ack?.family === 'control') {
      expect(ack.message.type).toBe('heartbeat_ack');
      expect(ack.message).not.toHaveProperty('seq');
    }
  });

  it('rejects incomplete and obsolete event envelopes', () => {
    expect(classifyFrame({ kind: 'ASSISTANT_MESSAGE', sessionId: 'abc' })).toBeNull();
    expect(classifyFrame({ type: 'event', kind: 'ASSISTANT_MESSAGE', sessionId: 'abc' })).toBeNull();
    expect(classifyFrame({ type: 'delta', content: 'old' })).toBeNull();
  });

  it('round trips the backend wire fixtures', () => {
    for (const frame of fixtures) {
      const clientOnly = ['hello', 'request', 'complete', 'hint', 'input', 'cancel', 'bye', 'heartbeat', 'veto_result', 'decline_vetoes'];
      if (clientOnly.includes(frame.type)) expect(classifyFrame(frame)).toBeNull();
      else expect(classifyFrame(frame)).not.toBeNull();
      const decoded = decodeFrame(frame);
      expect(decoded).not.toBeNull();
      if (decoded) expect(JSON.parse(encodeFrame(decoded))).toEqual(frame);
      if ('seq' in frame) {
        const signed = { ...frame, seq: -1, ...(frame.type === 'cancel' ? { targetSeq: -2 } : {}) };
        expect(decodeFrame(signed)).toEqual(signed);
      } else {
        expect(decodeFrame({ ...frame, seq: 0 })).not.toBeNull();
      }
    }
  });

  it('returns null for unrecognized shapes', () => {
    expect(classifyFrame(null)).toBeNull();
    expect(classifyFrame('string')).toBeNull();
    expect(classifyFrame(42)).toBeNull();
    expect(classifyFrame({})).toBeNull();
    expect(classifyFrame({ seq: 1 })).toBeNull();
    expect(classifyFrame({ kind: 'NOT_A_DELTA_KIND', sessionId: 's' })).toBeNull();
  });
});


describe('protocol JSON validation', () => {
  it.each(['CANCELLED', 'REJECTED', 'NO_ACTIVE_REQUEST'] as const)(
    'recognizes cancellation result %s as a server control frame', status => {
      const frame = { type: 'cancel_result', status, seq: 7 } as const;
      expect(decodeFrame(frame)).toEqual(frame);
      expect(classifyFrame(frame)).toEqual({ family: 'control', message: frame });
      expect(JSON.parse(encodeFrame(frame))).toEqual(frame);
    },
  );

  it.each([
    { type: 'cancel' },
    { type: 'cancel', seq: 0 },
    { type: 'cancel', seq: -1, targetSeq: 0 },
    { type: 'cancel_result', seq: 1 },
    { type: 'cancel_result', status: null, seq: 1 },
    { type: 'cancel_result', status: true, seq: 1 },
    { type: 'cancel_result', status: 0, seq: 1 },
    { type: 'cancel_result', status: '0', seq: 1 },
    { type: 'cancel_result', status: 'UNKNOWN', seq: 1 },
    { type: 'cancel_result', status: 'CANCELLED' },
    { type: 'cancel_result', status: 'CANCELLED', seq: 0 },
  ])('rejects malformed cancellation exchange $type', frame => {
    expect(decodeFrame(frame)).toBeNull();
  });

  it('round trips nested plugin event data and shared references', () => {
    const detail = { values: [null, true, 1.5, '消息'] };
    const frame: Frame = { type: 'plugin_action', scope: { type: 'session', userId: 'owner', session: 'session', agent: null }, topic: 'example', data: { first: detail, second: detail } };
    expect(decodeFrame(frame)).toEqual(frame);
    expect(JSON.parse(encodeFrame(frame))).toEqual(frame);
  });

  it.each([undefined, () => 'value', Symbol('value'), BigInt(1), NaN, Infinity, new Date(), new Map()])(
    'rejects non-JSON plugin event data %s before serialization', value => {
      const frame = { type: 'plugin_action', scope: { type: 'session', userId: 'owner', session: 'session', agent: null }, topic: 'example', data: { value } };
      expect(decodeFrame(frame)).toBeNull();
      expect(() => encodeFrame(frame as unknown as Frame)).toThrow(TypeError);
    },
  );

  it('rejects cycles and sparse arrays without recursing indefinitely', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const value of [cyclic, new Array(2)]) {
      const frame = { type: 'plugin_action', scope: { type: 'session', userId: 'owner', session: 'session', agent: null }, topic: 'example', data: { value } };
      expect(decodeFrame(frame)).toBeNull();
      expect(() => encodeFrame(frame as unknown as Frame)).toThrow(TypeError);
    }
  });

  it.each([
    { type: 'request', raw: 123 },
    { type: 'request', raw: true },
    { type: 'error', username: null, content: 'bad', seq: '1' },
    { type: 'error', username: null, content: 'bad', seq: 1.5 },
    { type: 'prompt', content: 'Name', mask: 1 },
    { type: 'prompt', content: 'Name', mask: 'true' },
  ])('rejects scalar coercion for $type', frame => {
    expect(decodeFrame(frame)).toBeNull();
  });
});


describe('typed delta payloads', () => {
  it.each([0, 1, '1'])('rejects numeric notice severity %s', level => {
    const frame = { type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'session', agent: 'agent' },
      sequence: 1, emittedAt: '2026-10-12T00:00:00Z', data: { type: 'notice', text: 'notice', level: 'WARNING' as unknown } };
    expect(decodeFrame(frame)).not.toBeNull();
    frame.data.level = level;
    expect(decodeFrame(frame)).toBeNull();
  });
  it.each([
    { type: 'thought', text: 'Thinking', turnNumber: 1 },
    { type: 'tool_call', callId: 'call', tool: 'read_file', args: { path: '/file', optional: null }, turnNumber: 2 },
    { type: 'tool_result', callId: 'call', text: 'Contents', success: true, turnNumber: 3 },
  ])('decodes $type with its declared fields', data => {
    const frame = { type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'session', agent: 'agent' }, sequence: 1, emittedAt: '2026-10-12T00:00:00Z', data };
    expect(decodeFrame(frame)).toEqual(frame);
  });

  it.each([
    { type: 'thought', turnNumber: 1 },
    { type: 'thought', text: 'Missing turn' },
    { type: 'tool_result', callId: null, text: 'Missing success', turnNumber: 3 },
    { type: 'tool_call', callId: null, tool: 'read_file', args: null, turnNumber: 2 },
    { type: 'tool_call', callId: null, tool: 'read_file', args: 'not an argument object', turnNumber: 2 },
  ])('rejects incomplete or mistyped $type payloads', data => {
    expect(decodeFrame({ type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'session', agent: 'agent' }, sequence: 1, emittedAt: '2026-10-12T00:00:00Z', data })).toBeNull();
  });
});

 it.each(['notice', 'thought', 'tool_call', 'tool_result'])('requires an agent scope for %s', type => {
   const data = { type, level: 'INFO', text: 'output', turnNumber: 1, callId: 'call', tool: 'tool', args: {}, success: true };
   const frame = { type: 'delta', scope: { type: 'agent', userId: 'owner', session: 'session', agent: 'agent' }, sequence: 1, emittedAt: '2026-10-12T00:00:00Z', data };
   expect(decodeFrame(frame)).not.toBeNull();
   expect(decodeFrame({ ...frame, scope: null })).toBeNull();
   expect(decodeFrame({ ...frame, scope: { ...frame.scope, type: 'session', agent: null } })).toBeNull();
 });


it('requires explicit scope for command output too', () => {
  const scope = { type: 'global', userId: null, session: null, agent: null };
  const frames = [
    { type: 'done', seq: 0, scope, username: null, requestId: null, turnNumber: -1, content: null },
    { type: 'error', code: null, scope, username: null, requestId: null, turnNumber: -1, seq: 0, content: 'failed' },
    { type: 'delta', scope, sequence: 0, emittedAt: '2026-10-12T00:00:00Z', data: { type: 'message', text: 'hello', turnNumber: -1 } },
  ];
  for (const frame of frames) {
    expect(decodeFrame(frame)).not.toBeNull();
    expect(decodeFrame({ ...frame, scope: null })).toBeNull();
    const { scope: omitted, ...missing } = frame;
    void omitted;
    expect(decodeFrame(missing)).toBeNull();
  }
});
