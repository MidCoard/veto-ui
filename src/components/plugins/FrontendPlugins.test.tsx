import { act, cleanup, fireEvent, render, screen, waitFor } from '../../test/render';
import { afterEach, expect, it, vi } from 'vitest';
import { FrontendPlugins, useFrontendInspectors } from './FrontendPlugins';
import { frontendModules, loadFrontend, activateFrontend } from '../../plugins/runtime';
import { listSessionAgents } from '../../api/endpoints';
import { publishSessionAction } from '../../state/sessionActions';
import type { FrontendModule } from '../../plugins/api';
import { PluginText } from './PluginReferences';
vi.mock('../../i18n/I18nContext', () => ({ useI18n: () => ({ lang: 'en', t: (key: string) => key }) }));
vi.mock('../../api/endpoints', () => ({ listSessionAgents: vi.fn() }));
vi.mock('../../plugins/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../plugins/runtime')>()),
  frontendModules: vi.fn(),
  loadFrontend: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const module: FrontendModule = { id: 'example:page', pluginId: 'example', apiVersion: 2, source: 'one' };
function View() {
  return (
    <>
      {useFrontendInspectors().map((page) => (
        <section key={page.id}>
          {page.label}
          {page.render(() => {})}
        </section>
      ))}
    </>
  );
}
function setup() {
  const dispose = vi.fn();
  vi.mocked(frontendModules).mockResolvedValue([module]);
  vi.mocked(loadFrontend).mockImplementation(async (metadata, session, agent, signal) =>
    activateFrontend(
      {
        activate(host) {
          host.registerInspector('tasks', { en: 'Plugin tasks' }, ({ context }) =>
            host.Vue.h(
              'button',
              { onClick: () => void context.openAgent?.('mate').catch(() => {}) },
              'Open Agent',
            ),
          );
          return dispose;
        },
      },
      metadata,
      session,
      agent,
      signal,
    ),
  );
  return dispose;
}
it('loads zero plugins without feature requests and unloads immediately on catalog invalidation', async () => {
  const dispose = setup();
  render(
    <FrontendPlugins session="sample" agent="leader">
      <View />
    </FrontendPlugins>,
  );
  await screen.findByText('Plugin tasks');
  vi.mocked(frontendModules).mockResolvedValue([]);
  await act(() => publishSessionAction('sample', ['plugin-frontend']));
  expect(screen.queryByText('Plugin tasks')).not.toBeInTheDocument();
  expect(dispose).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(frontendModules).toHaveBeenCalledTimes(2));
  expect(listSessionAgents).not.toHaveBeenCalled();
});

it('renders reference tokens through the session frontend registration and preserves unknown markers', async () => {
  vi.mocked(frontendModules).mockResolvedValue([module]);
  vi.mocked(loadFrontend).mockImplementation(async (metadata, session, agent, signal) =>
    activateFrontend({
      activate(host) {
        host.registerReferenceRenderer('CREDENTIAL', ({ reference, context }) =>
          host.Vue.h('span', `${reference} in ${context.agent}`));
      },
    }, metadata, session, agent, signal),
  );
  render(
    <FrontendPlugins session="sample" agent="reader">
      <p><PluginText text="Saved [CREDENTIAL:opaque-a] and [UNKNOWN:opaque-b]" /></p>
    </FrontendPlugins>,
  );
  expect(await screen.findByText('opaque-a in reader')).toBeVisible();
  expect(screen.getByText(/\[UNKNOWN:opaque-b\]/)).toBeVisible();
  expect(screen.queryByText(/\[CREDENTIAL:opaque-a\]/)).not.toBeInTheDocument();
  expect(frontendModules).toHaveBeenCalledWith('sample', expect.any(AbortSignal));
});
it('checks session Agent ownership before navigation and preserves unchanged views on focus', async () => {
  const dispose = setup();
  const open = vi.fn();
  render(
    <FrontendPlugins session="sample" agent="leader" onOpenAgent={open}>
      <View />
    </FrontendPlugins>,
  );
  const button = await screen.findByRole('button', { name: 'Open Agent' });
  vi.mocked(listSessionAgents).mockResolvedValue([]);
  await fireEvent.click(button);
  await waitFor(() => expect(listSessionAgents).toHaveBeenCalledTimes(1));
  expect(open).not.toHaveBeenCalled();
  vi.mocked(listSessionAgents).mockResolvedValue([{ id: 'mate' }] as never);
  await fireEvent.click(button);
  await waitFor(() => expect(open).toHaveBeenCalledWith('mate'));
  await fireEvent.focus(window);
  await waitFor(() => expect(frontendModules).toHaveBeenCalledTimes(2));
  expect(loadFrontend).toHaveBeenCalledTimes(1);
  expect(dispose).not.toHaveBeenCalled();
});

it('keeps modules mounted when the navigation callback identity changes', async () => {
  const dispose = setup();
  const first = vi.fn();
  const latest = vi.fn();
  const view = render(
    <FrontendPlugins session="sample" agent="leader" onOpenAgent={first}>
      <View />
    </FrontendPlugins>,
  );
  await screen.findByText('Plugin tasks');
  await view.rerender(
    <FrontendPlugins session="sample" agent="leader" onOpenAgent={latest}>
      <View />
    </FrontendPlugins>,
  );
  expect(frontendModules).toHaveBeenCalledTimes(1);
  expect(dispose).not.toHaveBeenCalled();
  vi.mocked(listSessionAgents).mockResolvedValue([{ id: 'mate' }] as never);
  await fireEvent.click(screen.getByRole('button', { name: 'Open Agent' }));
  await waitFor(() => expect(latest).toHaveBeenCalledWith('mate'));
  expect(first).not.toHaveBeenCalled();
});

it('reloads renderer registrations when effective aliases change', async () => {
  const dispose = setup();
  vi.mocked(frontendModules).mockResolvedValue([{ ...module, tools: { read: 'old' } }]);
  render(
    <FrontendPlugins session="sample" agent="leader">
      <View />
    </FrontendPlugins>,
  );
  await screen.findByText('Plugin tasks');
  vi.mocked(frontendModules).mockResolvedValue([{ ...module, tools: { read: 'new' } }]);
  await fireEvent.focus(window);
  await waitFor(() => expect(loadFrontend).toHaveBeenCalledTimes(2));
  expect(dispose).toHaveBeenCalledTimes(1);
});
it('rejects duplicate producer renderers across modules while allowing other plugins', async () => {
  const dispose = vi.fn();
  vi.mocked(frontendModules).mockResolvedValue([
    { ...module, id: 'example:first', tools: { read: 'one' } },
    { ...module, id: 'example:second', tools: { read: 'one' } },
    { ...module, id: 'other:first', pluginId: 'other', tools: { read: 'two' } },
  ]);
  vi.mocked(loadFrontend).mockImplementation(async (metadata, session, agent, signal) =>
    activateFrontend(
      {
        activate(host) {
          host.registerToolRenderer('read', { call: () => null });
          host.registerInspector('test', { en: metadata.id }, () => null);
          return dispose;
        },
      },
      metadata,
      session,
      agent,
      signal,
    ),
  );
  render(
    <FrontendPlugins session="sample" agent="leader">
      <View />
    </FrontendPlugins>,
  );
  await screen.findByText('example:first');
  expect(screen.getByRole('alert')).toHaveTextContent('example:second');
  expect(screen.getByText('example:second').closest('section')).toBeNull();
  expect(screen.getByText('other:first')).toBeVisible();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alert')).toBeVisible();
});
