import type { AgentScope } from '../protocol';
/**
 * Native WebSocket client for the authenticated /ws/veto/bus endpoint.
 * Each socket message is one JSON Frame validated by the UI protocol module.
 * SessionContext owns this connection and routes session events to the UI.
 */

import { getBackendAddress } from '../config/backend';
import { getToken } from '../api/client';
import { version } from '../../package.json';

import { decodeFrame, encodeFrame, protocolVersion } from '../protocol';
import type { ClientFrame, ControlFrame, SessionDelta } from '../protocol';

export type IncomingFrame = { family: 'delta'; frame: SessionDelta }
  | { family: 'control'; message: ControlFrame };

/** Native endpoint URL; browser authentication travels in the handshake query. */
export function webSocketUrl(host: string, protocol: 'ws' | 'wss', token: string): string {
  return `${protocol}://${host}/ws/veto/bus?token=${encodeURIComponent(token)}`;
}

/** Classifies a validated variant of the shared application protocol. */
export function classifyFrame(data: unknown): IncomingFrame | null {
  const frame = decodeFrame(data);
  if (frame === null) return null;
  switch (frame.type) {
    case 'hello': case 'request': case 'complete': case 'hint': case 'input':
    case 'cancel': case 'bye': case 'heartbeat': case 'veto_result': case 'decline_vetoes':
      return null;
  }
  if (frame.type === 'delta') {
    return (frame.scope.type === 'session' || frame.scope.type === 'agent')
      ? { family: 'delta', frame: frame as SessionDelta } : null;
  }
  return { family: 'control', message: frame };
}

// ---- Connection ----

export type BusStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface BusListeners {
  onDelta?: (frame: SessionDelta) => void;
  onMessage?: (message: ControlFrame) => void;
  onStatus?: (status: BusStatus) => void;
}

const HEARTBEAT_INTERVAL_MS = 30_000;
const RECEIVE_IDLE_TIMEOUT_MS = 90_000;
const BASE_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const MAX_RECONNECT_ATTEMPTS = 20;
const MAX_PENDING_EXCHANGES = 64;
const EXCHANGE_TIMEOUT_MS = 30_000;

/** A server-confirmed rejection, distinct from an unconfirmed transport outcome. */
export class RequestRejected extends Error {
  constructor(message: string, readonly code: string | null) { super(message); }
}

interface PendingExchange {
  sessionId: string;
  response: 'request_accepted' | 'done';
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class VetoBus {
  private ws: WebSocket | null = null;
  private listeners: BusListeners;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private receiveTimer: ReturnType<typeof setTimeout> | null = null;
  private phase: 'handshake' | 'ready' = 'handshake';
  private nextSeq = 2;
  private pending = new Map<number, PendingExchange>();

  constructor(listeners: BusListeners = {}) {
    this.listeners = listeners;
  }

  setListeners(listeners: BusListeners): void {
    this.listeners = listeners;
  }

  getStatus(): BusStatus {
    if (this.reconnectTimer !== null) return 'reconnecting';
    if (this.ws?.readyState === WebSocket.OPEN && this.phase !== 'handshake') return 'connected';
    if (this.ws !== null) {
      return this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting';
    }
    return 'disconnected';
  }

  connect(): void {
    if (this.ws !== null) return;
    this.clearReconnect();
    const token = getToken();
    if (token === null) {
      this.notifyStatus();
      return;
    }
    const backend = new URL(getBackendAddress());
    const protocol = backend.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(webSocketUrl(backend.host, protocol, token));
    this.ws = socket;
    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.receiveTimer = setTimeout(() => this.fail(socket, 'Hello acknowledgement timed out'), 10_000);
      try {
        socket.send(encodeFrame({ type: 'hello', version: protocolVersion, seq: 1, productVersion: version, cwd: '' }));
      } catch {
        this.fail(socket, 'Hello could not be sent');
      }
    };
    socket.onmessage = (event: MessageEvent) => {
      if (this.ws !== socket) return;
      let payload: unknown;
      try {
        payload = JSON.parse(event.data as string);
      } catch {
        return;
      }
      const incoming = classifyFrame(payload);
      if (incoming === null) {
        if (this.phase === 'handshake') this.fail(socket, 'Invalid Hello acknowledgement');
        // Valid global deltas are not routed to this UI, but still prove receive activity.
        else if (decodeFrame(payload)?.type === 'delta') this.refreshReceiveTimeout(socket);
        return;
      }
      if (this.phase === 'handshake') {
        if (incoming.family !== 'control' || incoming.message.type !== 'welcome'
          || incoming.message.seq !== 1 || incoming.message.version !== protocolVersion) {
          this.fail(socket, 'Invalid Hello acknowledgement');
          return;
        }
        this.phase = 'ready';
        this.reconnectAttempts = 0;
        this.refreshReceiveTimeout(socket);
        this.scheduleHeartbeat(socket);
        this.notifyStatus();
        return;
      }
      this.refreshReceiveTimeout(socket);
      if (incoming.family === 'delta') {
        this.listeners.onDelta?.(incoming.frame);
      } else {
        if (this.settleExchange(incoming.message)) return;
        this.listeners.onMessage?.(incoming.message);
      }
    };
    socket.onclose = () => {
      if (this.detach(socket)) this.scheduleReconnect();
    };
    // Native WebSocket reports failures through onclose, which owns reconnect scheduling.
    socket.onerror = () => {};
    this.notifyStatus();
  }

  disconnect(): void {
    this.clearReconnect();
    this.reconnectAttempts = 0;
    const socket = this.ws;
    if (socket !== null && this.detach(socket)) socket.close(1000, 'Client disconnect');
    this.notifyStatus();
  }

  send(message: ClientFrame): boolean {
    const socket = this.ws;
    if (socket === null || socket.readyState !== WebSocket.OPEN || this.phase === 'handshake') return false;
    const encoded = encodeFrame(message);
    try {
      socket.send(encoded);
      if (this.ws === socket) this.scheduleHeartbeat(socket);
      return true;
    } catch {
      this.fail(socket, 'WebSocket send failed');
      return false;
    }
  }

  /** Replies to the server's HITL request; execution outcomes arrive as normal deltas. */
  resolveVeto(scope: AgentScope, callId: string, option: string, seq: number): void {
    if (!this.send({ type: 'veto_result', scope, callId, option, seq })) {
      throw new Error('Approval connection is unavailable');
    }
  }

  /** Admission only: snapshots and normal events own the subsequent execution. */
  request(sessionId: string, agentId: string | null, raw: string): Promise<void> {
    return this.exchange(sessionId, 'request_accepted', seq => ({ type: 'request', seq, sessionId, agentId, raw }));
  }

  declineVetoes(sessionId: string): Promise<void> {
    return this.exchange(sessionId, 'done', seq => ({ type: 'decline_vetoes', seq, sessionId }));
  }

  private exchange(sessionId: string, response: PendingExchange['response'], frame: (seq: number) => ClientFrame): Promise<void> {
    if (this.getStatus() !== 'connected' || this.pending.size >= MAX_PENDING_EXCHANGES) {
      return Promise.reject(new Error('Submission connection is unavailable'));
    }
    const seq = this.nextSeq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new Error('Submission outcome is unconfirmed'));
      }, EXCHANGE_TIMEOUT_MS);
      this.pending.set(seq, { sessionId, response, resolve, reject, timer });
      try {
        if (this.send(frame(seq))) return;
      } catch { /* Invalid/local send failures also leave the draft intact. */ }
      const pending = this.takeExchange(seq);
      pending?.reject(new Error('Submission outcome is unconfirmed'));
    });
  }

  private takeExchange(seq: number): PendingExchange | undefined {
    const pending = this.pending.get(seq);
    if (pending) { clearTimeout(pending.timer); this.pending.delete(seq); }
    return pending;
  }

  private settleExchange(message: ControlFrame): boolean {
    if (message.type !== 'request_accepted' && message.type !== 'done' && message.type !== 'error') return false;
    const pending = this.pending.get(message.seq);
    // Correlated replies are connection-local, even after acceptance or timeout.
    // Only uncorrelated outcomes describe the session's authoritative execution.
    if (!pending) return message.type === 'request_accepted' || message.seq !== 0;
    if (message.type !== 'error' && message.scope.session !== pending.sessionId) return true;
    if (message.type !== 'error' && message.type !== pending.response) {
      if (message.type === 'done' && pending.response === 'request_accepted') {
        this.takeExchange(message.seq);
        pending.reject(new Error('Submission outcome is unconfirmed'));
      }
      return true;
    }
    this.takeExchange(message.seq);
    if (message.type === 'error') pending.reject(new RequestRejected(message.content, message.code));
    else pending.resolve();
    return true;
  }

  private notifyStatus(): void {
    this.listeners.onStatus?.(this.getStatus());
  }

  private detach(socket: WebSocket): boolean {
    if (this.ws !== socket) return false;
    this.ws = null;
    this.phase = 'handshake';
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    this.stopConnectionTimers();
    for (const [seq] of this.pending) this.takeExchange(seq)?.reject(new Error('Submission outcome is unconfirmed'));
    return true;
  }

  private fail(socket: WebSocket, reason: string): void {
    if (!this.detach(socket)) return;
    socket.close(4000, reason);
    this.scheduleReconnect();
  }

  /** Only outbound traffic postpones keepalives; inbound pushes do not reach the server. */
  private scheduleHeartbeat(socket: WebSocket): void {
    if (this.heartbeatTimer !== null) clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = setTimeout(() => {
      if (this.ws !== socket) return;
      this.heartbeatTimer = null;
      if (!this.send({ type: 'heartbeat' })) {
        this.fail(socket, 'Heartbeat could not be sent');
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  /** Any valid server frame proves receive activity; local sends cannot extend this limit. */
  private refreshReceiveTimeout(socket: WebSocket): void {
    if (this.receiveTimer !== null) clearTimeout(this.receiveTimer);
    this.receiveTimer = setTimeout(() => this.fail(socket, 'No data received from server'), RECEIVE_IDLE_TIMEOUT_MS);
  }

  private stopConnectionTimers(): void {
    if (this.heartbeatTimer !== null) clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
    if (this.receiveTimer !== null) clearTimeout(this.receiveTimer);
    this.receiveTimer = null;
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private scheduleReconnect(): void {
    if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
      this.reconnectAttempts += 1;
      const delay = Math.min(
        BASE_RECONNECT_DELAY_MS * 2 ** (this.reconnectAttempts - 1) + Math.random() * 1_000,
        MAX_RECONNECT_DELAY_MS,
      );
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, delay);
    }
    this.notifyStatus();
  }
}
