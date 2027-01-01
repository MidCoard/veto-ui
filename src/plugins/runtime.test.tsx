import { publishPluginAction, recoverPluginFrontends } from './events';
import { fireEvent, render, screen, cleanup } from '../test/render';
import { afterEach, expect, it, vi } from 'vitest';
import { activateFrontend } from './runtime';
import type { FrontendModule } from './api';
import { apiRequest } from '../api/client';
vi.mock('../api/client', () => ({ apiRequest: vi.fn(), setHttpErrorLocalizer: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const module: FrontendModule = { id: 'example:frontend', pluginId: 'example', apiVersion: 2, source: '' };
it('runs Vue plugin components and registers arbitrary reference components and panels', async () => {
  const abort = new AbortController();
  const dispose = vi.fn();
  const registration = activateFrontend(
    {
      activate(host) {
        const { h, defineComponent, ref } = host.Vue;
        host.registerReferenceRenderer(
          'JOB',
          defineComponent(() => {
            const count = ref(0);
            return () => h('button', { onClick: () => count.value++ }, 'Count ' + count.value);
          }),
        );
        host.registerPanel('jobs', 'conversation.footer', () => h('aside', null, 'Jobs'));
        return dispose;
      },
    },
    module,
    'session',
    'agent',
    abort.signal,
  );
  const Component = registration.references.get('JOB')!;
  const Panel = registration.panels.get('jobs')!;
  const context = {
    session: 'session',
    agent: 'agent',
    locale: 'en',
    connected: true,
    subscribeAction: registration.subscribeAction,
    subscribeRecovery: registration.subscribeRecovery,
    invoke: registration.invoke,
  };
  render(
    <>
      <Component reference="42" context={context} />
      <Panel context={context} />
    </>,
  );
  await fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('Count 1')).toBeVisible();
  expect(screen.getByText('Jobs')).toBeVisible();
  abort.abort();
  registration.dispose();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(registration.references.size).toBe(0);
  expect(registration.panels.size).toBe(0);
});
it('scopes backend requests and cancels them on disposal', async () => {
  let requestSignal!: AbortSignal;
  vi.mocked(apiRequest).mockImplementation((_path, options) => {
    requestSignal = options!.signal!;
    return new Promise((_resolve, reject) =>
      requestSignal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
    );
  });
  const registration = activateFrontend(
    { activate() {} },
    module,
    'private session',
    'agent-1',
    new AbortController().signal,
  );
  const pending = registration.invoke('details', { id: 42 });
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(apiRequest).toHaveBeenCalledWith(
    '/api/sessions/private%20session/plugin-frontend/actions',
    expect.objectContaining({
      body: { moduleId: module.id, agentId: 'agent-1', action: 'details', arguments: { id: 42 } },
    }),
  );
  registration.dispose();
  expect(requestSignal.aborted).toBe(true);
  await rejected;
  await expect(registration.invoke('details', {})).rejects.toMatchObject({ name: 'AbortError' });
});
it('rolls back partial registrations when activation fails', () => {
  let lifetime!: AbortSignal;
  expect(() =>
    activateFrontend(
      {
        activate(host) {
          lifetime = host.signal;
          host.registerReferenceRenderer('JOB', () => null);
          host.registerReferenceRenderer('JOB', () => null);
        },
      },
      module,
      's',
      'a',
      new AbortController().signal,
    ),
  ).toThrow('Invalid reference registration');
  expect(lifetime.aborted).toBe(true);
});

it('admits only owned tool IDs, rejects duplicate registration and clears on unload', () => {
  const metadata = { ...module, tools: { read: 'custom_read' } };
  expect(() =>
    activateFrontend(
      {
        activate(host) {
          host.registerToolRenderer('other', { call: () => null });
        },
      },
      metadata,
      's',
      'a',
      new AbortController().signal,
    ),
  ).toThrow();
  expect(() =>
    activateFrontend(
      {
        activate(host) {
          host.registerToolRenderer('read', { call: () => null });
          host.registerToolRenderer('read', { result: () => null });
        },
      },
      metadata,
      's',
      'a',
      new AbortController().signal,
    ),
  ).toThrow();
  const registration = activateFrontend(
    {
      activate(host) {
        host.registerToolRenderer('read', { call: () => null });
      },
    },
    metadata,
    's',
    'a',
    new AbortController().signal,
  );
  expect([...registration.tools.keys()]).toEqual(['read']);
  registration.dispose();
  expect(registration.tools.size).toBe(0);
});

it('matches backend publication namespaces and removes listeners when the plugin unloads', () => {
  const registration = activateFrontend(
    { activate() {} },
    module,
    'session',
    'agent',
    new AbortController().signal,
  );
  const listener = vi.fn();
  const recovery = vi.fn();
  registration.subscribeAction('updated', listener);
  registration.subscribeRecovery(recovery);
  publishPluginAction('session', 'other:updated', {});
  publishPluginAction('other-session', 'example:updated', {});
  expect(listener).not.toHaveBeenCalled();
  publishPluginAction('session', 'example:updated', { value: 1 });
  expect(listener).toHaveBeenCalledExactlyOnceWith({ value: 1 });
  expect(recovery).not.toHaveBeenCalled();
  recoverPluginFrontends();
  expect(recovery).toHaveBeenCalledTimes(1);
  registration.dispose();
  publishPluginAction('session', 'example:updated', { value: 2 });
  recoverPluginFrontends();
  expect(listener).toHaveBeenCalledTimes(1);
  expect(recovery).toHaveBeenCalledTimes(1);
});
