/** Core resource updates carried by Action, scoped to one session. */
type Listener = () => void;
const listeners = new Map<string, Set<Listener>>();

export function publishSessionAction(session: string, resources: readonly string[]) {
  new Set(resources).forEach(resource => {
    listeners.get(JSON.stringify([session, resource]))?.forEach(listener => {
      try { listener(); } catch { console.error('Session action listener failed'); }
    });
  });
}

export function subscribeSessionAction(session: string, resource: string, listener: Listener, signal: AbortSignal) {
  signal.throwIfAborted();
  const key = JSON.stringify([session, resource]);
  const group = listeners.get(key) ?? new Set<Listener>();
  listeners.set(key, group);
  group.add(listener);
  const dispose = () => {
    group.delete(listener);
    if (group.size === 0) listeners.delete(key);
    signal.removeEventListener('abort', dispose);
  };
  signal.addEventListener('abort', dispose, { once: true });
  return dispose;
}
