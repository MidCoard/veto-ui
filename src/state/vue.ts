import {
  computed,
  defineComponent,
  inject,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  provide,
  type ComputedRef,
  type InjectionKey,
} from 'vue';

export function createScope<T>(initial: T) {
  const key: InjectionKey<ComputedRef<T>> = Symbol();
  const Provider = defineComponent(
    (props: { value: T }, { slots }) => {
      provide(
        key,
        computed(() => props.value),
      );
      return () => {
        const children = slots.default?.();
        return children?.length === 1 ? children[0] : children;
      };
    },
    { props: ['value'] },
  );
  return { key, initial, Provider };
}

export function readScope<T>({ key, initial }: { key: InjectionKey<ComputedRef<T>>; initial: T }): T {
  const provided = inject(key, undefined);
  return provided ? provided.value : initial;
}

function changed(before: readonly unknown[] | undefined, after: readonly unknown[]) {
  return !before || before.length !== after.length || after.some((item, i) => !Object.is(item, before[i]));
}

/** Allocate in setup. Start only after DOM commit, using the latest rendered inputs. */
export function useSubscription() {
  type Start = () => void | (() => void);
  let inputs: readonly unknown[] | undefined;
  let pending: Start | undefined;
  let dispose: ReturnType<Start>;
  function commit() {
    if (!pending) return;
    const start = pending;
    pending = undefined;
    dispose?.();
    dispose = start();
  }
  onMounted(commit);
  onUpdated(commit);
  onBeforeUnmount(() => dispose?.());
  return (start: Start, next: readonly unknown[]) => {
    if (changed(inputs, next)) {
      inputs = next;
      pending = start;
    }
  };
}

/** Keep a single derived value per mounted component for immutable render inputs. */
export function memoize() {
  let inputs: readonly unknown[] | undefined;
  let value: unknown;
  return <T>(derive: () => T, next: readonly unknown[]): T => {
    if (changed(inputs, next)) {
      value = derive();
      inputs = next;
    }
    return value as T;
  };
}
