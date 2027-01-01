import { setImmediate } from 'node:timers/promises';
import { defineComponent, h, nextTick, render as mount, type Component, type VNode } from 'vue';
import { within } from '@testing-library/dom';
import { afterEach } from 'vitest';
export * from '@testing-library/dom';

const containers = new Set<HTMLDivElement>();
export function cleanup() {
  for (const container of containers) {
    mount(null, container);
    container.remove();
  }
  containers.clear();
}
afterEach(cleanup);

export function render(node: VNode) {
  const container = document.body.appendChild(document.createElement('div'));
  containers.add(container);
  mount(node, container);
  return {
    container,
    ...within(container),
    rerender(next: VNode) {
      mount(next, container);
      return nextTick();
    },
    unmount() {
      mount(null, container);
      containers.delete(container);
      container.remove();
    },
  };
}

export async function act(action: () => unknown) {
  await action();
  await setImmediate();
  await nextTick();
}

export function renderHook<T, P extends object = {}>(
  setup: () => (props: P) => T,
  options: { initialProps?: P; wrapper?: Component } = {},
) {
  const result = {} as { current: T };
  const Probe = defineComponent((_, { attrs }) => {
    const read = setup();
    return () => {
      result.current = read(attrs as P);
      return null;
    };
  });
  const view = (props = options.initialProps) =>
    options.wrapper ? h(options.wrapper, null, { default: () => h(Probe, { ...props }) }) : h(Probe, { ...props });
  const mounted = render(view());
  return { result, rerender: (props: P) => mounted.rerender(view(props)), unmount: mounted.unmount };
}
