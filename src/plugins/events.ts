import { shallowRef } from 'vue';
import type { Json } from './api';
type Listener = () => void;
const recoveryListeners = new Set<Listener>();
const connectionListeners = new Set<Listener>();
const connected = shallowRef(false);
export const pluginConnected = () => connected.value;
export function observePluginConnection(listener: Listener) {
  connectionListeners.add(listener);
  return () => {
    connectionListeners.delete(listener);
  };
}
export function setPluginConnected(value: boolean) {
  if (connected.value === value) return;
  connected.value = value;
  connectionListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      console.error('Plugin connection listener failed');
    }
  });
}
/** Plugins recover their own data when the host regains focus or visibility. */
export function subscribePluginRecovery(listener: Listener, signal: AbortSignal) {
  signal.throwIfAborted();
  recoveryListeners.add(listener);
  const dispose = () => {
    recoveryListeners.delete(listener);
    signal.removeEventListener('abort', dispose);
  };
  signal.addEventListener('abort', dispose, { once: true });
  return dispose;
}
export function recoverPluginFrontends() {
  recoveryListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      console.error('Plugin recovery listener failed');
    }
  });
}

/** Live session publications are independent of resource refreshes and turn completion. */
type EventListener = (data: Record<string, Json>) => void;
const eventListeners = new Map<string, Set<EventListener>>();
export function publishPluginAction(session: string, topic: string, data: Record<string, Json>) {
  eventListeners.get(JSON.stringify([session, topic]))?.forEach((listener) => {
    try {
      listener(data);
    } catch {
      console.error('Plugin action listener failed');
    }
  });
}
export function subscribePluginAction(
  session: string,
  topic: string,
  listener: EventListener,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const key = JSON.stringify([session, topic]);
  const group = eventListeners.get(key) ?? new Set<EventListener>();
  eventListeners.set(key, group);
  group.add(listener);
  const dispose = () => {
    group.delete(listener);
    if (group.size === 0) eventListeners.delete(key);
    signal.removeEventListener('abort', dispose);
  };
  signal.addEventListener('abort', dispose, { once: true });
  return dispose;
}
