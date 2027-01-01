import { shallowRef } from 'vue';
import { useSubscription } from './vue';
import type { ResourceSnapshot } from './SessionResource';
import { sessionResources, type SessionResourceName, type SessionResources } from './sessionResources';

const empty: ResourceSnapshot<never> = { data: null, loading: false, stale: false, error: null };
const emptySnapshot = () => empty;

export function useSessionResource() {
  const subscribe = useSubscription();
  const revision = shallowRef(0);
  return <K extends SessionResourceName>(sessionId: string | null, key: K) => {
    const resource = sessionId === null ? null : sessionResources(sessionId)[key];
    subscribe(
      () =>
        resource?.subscribe(() => {
          revision.value++;
        }),
      [resource],
    );
    void revision.value;
    return (resource?.getSnapshot() ?? emptySnapshot()) as ReturnType<SessionResources[K]['getSnapshot']>;
  };
}
