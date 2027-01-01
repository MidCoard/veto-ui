import { shallowRef } from 'vue';
import { useSubscription } from './vue';
import { apiRequest } from '../api/client';
import { subscribeSessionAction } from './sessionActions';

export interface BoundPluginStatus {
  id: string;
  name: string;
  tools: string[];
  version: string;
  revision: string;
  available: boolean;
  availability?: 'AVAILABLE' | 'ABSENT' | 'DISABLED' | 'DECLINED' | 'REVISION_MISMATCH' | 'INACTIVE';
}

export interface SessionPluginEnvironment {
  plugins: BoundPluginStatus[] | null;
  missing: BoundPluginStatus[];
  loading: boolean;
  failed: boolean;
  acknowledged: boolean;
  acknowledge: () => void;
  retry: () => void;
}

export const AVAILABLE_PLUGIN_ENVIRONMENT: SessionPluginEnvironment = {
  plugins: [],
  missing: [],
  loading: false,
  failed: false,
  acknowledged: true,
  acknowledge: () => undefined,
  retry: () => undefined,
};

/** Acknowledgement lasts only while this session and exact unavailable package set stay mounted. */
export function useSessionPluginEnvironment() {
  const load = useSubscription();
  const observe = useSubscription();
  const plugins = shallowRef<BoundPluginStatus[] | null>(null);
  const loading = shallowRef(true);
  const failed = shallowRef(false);
  const revision = shallowRef(0);
  const acknowledged = shallowRef<string | null>(null);
  const retry = () => {
    revision.value++;
  };
  return (sessionId: string | null, environmentEpoch?: string): SessionPluginEnvironment => {
    load(() => {
      acknowledged.value = null;
      plugins.value = sessionId === null ? [] : null;
      failed.value = false;
      loading.value = sessionId !== null;
      if (sessionId === null) return;
      const controller = new AbortController();
      const { signal } = controller;
      void apiRequest<BoundPluginStatus[]>('/api/sessions/' + encodeURIComponent(sessionId) + '/plugins', {
        signal,
      })
        .then((result) => {
          if (!signal.aborted) plugins.value = result;
        })
        .catch(() => {
          if (!signal.aborted) failed.value = true;
        })
        .finally(() => {
          if (!signal.aborted) loading.value = false;
        });
      return () => controller.abort();
    }, [sessionId, revision.value, environmentEpoch]);
    observe(() => {
      if (sessionId === null) return;
      const controller = new AbortController();
      subscribeSessionAction(sessionId, 'plugin-frontend', retry, controller.signal);
      return () => controller.abort();
    }, [sessionId]);
    const missing = (plugins.value ?? []).filter((plugin) => !plugin.available);
    const snapshot = JSON.stringify([
      sessionId,
      missing.map((p) => [p.id, p.version, p.revision, p.availability]).sort(),
    ]);
    return {
      plugins: plugins.value,
      missing,
      loading: loading.value,
      failed: failed.value,
      retry,
      acknowledged: !missing.length || acknowledged.value === snapshot,
      acknowledge: () => {
        acknowledged.value = snapshot;
      },
    };
  };
}
