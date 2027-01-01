import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '../test/render';
import { afterEach, expect, it, vi } from 'vitest';
import { activateFrontend } from './runtime';
import { apiRequest } from '../api/client';
import { publishPluginAction, recoverPluginFrontends } from './events';
import type { FrontendPlugin, PluginContext } from './api';

vi.mock('../api/client', () => ({ apiRequest: vi.fn(), setHttpErrorLocalizer: vi.fn() }));
const source = readFileSync(
  resolve(
    process.env.VETO_SOURCE_ROOT ?? '../../IdeaProjects/veto',
    'veto-builtin/src/main/resources/frontend/monitors.js',
  ),
  'utf8',
);
const plugin: FrontendPlugin = {
  activate: new Function(source.replace('export function activate', 'return function activate'))(),
};
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanup();
  cleanups.splice(0).forEach((dispose) => dispose());
  vi.clearAllMocks();
});
function mount(locale = 'en', connected = true) {
  const registration = activateFrontend(
    plugin,
    { id: 'top.focess.builtin:monitors', pluginId: 'top.focess.builtin', apiVersion: 2, source },
    'sample',
    'agent',
    new AbortController().signal,
  );
  cleanups.push(registration.dispose);
  const Component = registration.inspectors.get('monitors')!.Component;
  const context: PluginContext = {
    session: 'sample',
    agent: 'agent',
    locale,
    connected,
    invoke: registration.invoke,
    subscribeAction: registration.subscribeAction,
    subscribeRecovery: registration.subscribeRecovery,
  };
  const onCount = vi.fn();
  const view = render(<Component context={context} onCount={onCount} />);
  return { ...view, registration, onCount, context, Component };
}
const record = (state = 'ACTIVE') => ({
  id: 'timer',
  agentId: 'leader',
  kind: 'TIME_ONCE',
  purpose: 'Review later',
  state,
  dueAt: '',
  pending: 0,
  controllable: false,
});
it('owns pause, resume and cancel actions and waits for authoritative state', async () => {
  let state = 'ACTIVE';
  vi.mocked(apiRequest).mockImplementation(async (_path, options) => {
    const action = (options?.body as { action: string }).action;
    if (action === 'list') return { revision: 1, items: [record(state)], total: 1 } as never;
    state = action === 'pause' ? 'PAUSED' : action === 'resume' ? 'ACTIVE' : 'CANCELLED';
    return true as never;
  });
  mount();
  const pause = await screen.findByRole('button', { name: 'Pause reminder' });
  await act(() => fireEvent.click(pause));
  await act(() => fireEvent.click(screen.getByRole('button', { name: 'Resume reminder' })));
  const cancel = await screen.findByRole('button', { name: 'Cancel reminder' });
  expect(cancel).toBeEnabled();
  await act(() => fireEvent.click(cancel));
  const keep = screen.getByRole('button', { name: 'Keep reminder' });
  expect(keep).toHaveFocus();
  await fireEvent.keyDown(keep, { key: 'Escape' });
  expect(cancel).toHaveFocus();
  expect(state).toBe('ACTIVE');
  await act(() => fireEvent.click(cancel));
  await fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel reminder' })).not.toBeInTheDocument());
  expect(
    vi
      .mocked(apiRequest)
      .mock.calls.map(([, options]) => (options?.body as { action: string }).action)
      .filter((action) => action !== 'list'),
  ).toEqual(['pause', 'resume', 'cancel']);
});
it('blocks duplicate writes and retains data after a failed update', async () => {
  let reject!: (error: Error) => void;
  const write = new Promise<never>((_, fail) => {
    reject = fail;
  });
  vi.mocked(apiRequest).mockImplementation((_path, options) =>
    (options?.body as { action: string }).action === 'list'
      ? (Promise.resolve({ revision: 1, items: [record()], total: 1 }) as never)
      : write,
  );
  mount();
  const pause = await screen.findByRole('button', { name: 'Pause reminder' });
  await fireEvent.click(pause);
  await fireEvent.click(pause);
  expect(pause).toBeDisabled();
  await act(async () => reject(new Error('offline')));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not update this reminder');
  expect(screen.getByText('Review later')).toBeInTheDocument();
  expect(
    vi
      .mocked(apiRequest)
      .mock.calls.filter(([, options]) => (options?.body as { action: string }).action === 'pause'),
  ).toHaveLength(1);
});
it('distinguishes pending delivery, triggered state and interrupted sources', async () => {
  vi.mocked(apiRequest).mockResolvedValue({
    revision: 1,
    items: [
      { ...record('COMPLETED'), pending: 1, controllable: true },
      { ...record('COMPLETED'), id: 'done' },
      { ...record('INTERRUPTED'), id: 'old', kind: 'RESOURCE_EVENT' },
    ],
    total: 3,
  });
  mount();
  expect(await screen.findByText('Awaiting delivery')).toBeInTheDocument();
  expect(screen.getByText('Triggered')).toBeInTheDocument();
  expect(screen.getByText('Source needs recovery')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Pause reminder' })).toHaveLength(1);
});
it.each([
  ['APPENDED', 'Added to context · Awaiting processing'],
  ['RUNNING', 'Agent processing'],
  ['COMPLETED', 'Agent processing completed'],
  ['FAILED', 'Agent processing failed'],
  ['CANCELLED', 'Request cancelled · No automatic processing'],
  ['INTERRUPTED', 'Processing interrupted · Outcome unknown'],
  ['FUTURE_STATE', 'Added to context · Processing state unknown'],
])('owns the %s outcome label independently of rule state', async (state, label) => {
  vi.mocked(apiRequest).mockImplementation(async (_path, options) =>
    (options?.body as { action: string }).action === 'list'
      ? ({ revision: 1, items: [record('PAUSED')], total: 1 } as never)
      : ({ revision: 1, items: [{ id: 'event', content: 'Result', state }], total: 1 } as never),
  );
  mount();
  const details = (await screen.findByText('Details')).closest('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(await screen.findByText(label)).toBeInTheDocument();
});
it('localizes plugin-owned UI and cancels subscriptions and requests on disposal', async () => {
  vi.mocked(apiRequest).mockResolvedValue({ revision: 1, items: [record()], total: 1 });
  const mounted = mount('zh-CN');
  expect(await screen.findByText('Review later')).toBeInTheDocument();
  const calls = vi.mocked(apiRequest).mock.calls.length;
  await act(() => recoverPluginFrontends());
  await waitFor(() => expect(vi.mocked(apiRequest).mock.calls.length).toBeGreaterThan(calls));
  mounted.unmount();
  mounted.registration.dispose();
  const stopped = vi.mocked(apiRequest).mock.calls.length;
  recoverPluginFrontends();
  expect(vi.mocked(apiRequest).mock.calls).toHaveLength(stopped);
  expect(mounted.registration.inspectors.size).toBe(0);
});
it('shows loading, empty, failure and disconnection without enabling stale controls', async () => {
  vi.mocked(apiRequest).mockRejectedValue(new Error('unavailable'));
  const mounted = mount();
  expect(screen.getByRole('status')).toHaveTextContent('Loading');
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  vi.mocked(apiRequest).mockResolvedValue({ revision: 1, items: [], total: 0 });
  await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No Monitors in this session')).toBeInTheDocument();
  await mounted.rerender(<mounted.Component context={{ ...mounted.context, connected: false }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Waiting for connection');
});

it('applies monitor row data without another list read and ignores stale or foreign actions', async () => {
  vi.mocked(apiRequest).mockResolvedValue({ revision: 1, items: [record()], total: 1 });
  mount();
  await screen.findByRole('button', { name: 'Pause reminder' });
  await act(() =>
    publishPluginAction('other', 'top.focess.builtin:monitor_changed', {
      revision: 20,
      item: record('CANCELLED'),
    }),
  );
  expect(screen.getByRole('button', { name: 'Pause reminder' })).toBeInTheDocument();
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', {
      revision: 3,
      item: { ...record('PAUSED'), purpose: 'Updated by the plugin action' },
    }),
  );
  expect(await screen.findByRole('button', { name: 'Resume reminder' })).toBeInTheDocument();
  expect(screen.getByText('Updated by the plugin action')).toBeInTheDocument();
  expect(screen.queryByText('Review later')).not.toBeInTheDocument();
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', { revision: 2, item: record('ACTIVE') }),
  );
  expect(screen.getByRole('button', { name: 'Resume reminder' })).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
it('merges live rows over an older initial controller response', async () => {
  let resolveRead!: (value: unknown) => void;
  vi.mocked(apiRequest).mockReturnValue(
    new Promise((resolve) => {
      resolveRead = resolve;
    }) as never,
  );
  mount();
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', { revision: 2, item: record('PAUSED') }),
  );
  await act(async () => resolveRead({ revision: 1, items: [record()], total: 1 }));
  expect(await screen.findByRole('button', { name: 'Resume reminder' })).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
it('reconciles an unseen row through its own bounded controller read', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({ revision: 1, items: [], total: 0 })
    .mockResolvedValue({ revision: 2, items: [record()], total: 1 });
  mount();
  await screen.findByText('No Monitors in this session');
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', { revision: 2, item: record() }),
  );
  expect(await screen.findByText('Review later')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(2);
  expect((vi.mocked(apiRequest).mock.calls[1][1]?.body as { arguments: unknown }).arguments).toEqual({
    offset: 0,
  });
});
it('refreshes open notification details after the row changes without reloading the list', async () => {
  let state = 'APPENDED';
  vi.mocked(apiRequest).mockImplementation(async (_path, options) =>
    (options?.body as { action: string }).action === 'list'
      ? ({ revision: 1, items: [record('COMPLETED')], total: 1 } as never)
      : ({ items: [{ id: 'event', content: 'Result', state }], total: 1 } as never),
  );
  mount();
  const details = (await screen.findByText('Details')).closest('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await screen.findByText('Added to context · Awaiting processing');
  state = 'COMPLETED';
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', {
      revision: 2,
      item: record('COMPLETED'),
    }),
  );
  expect(await screen.findByText('Agent processing completed')).toBeInTheDocument();
  expect(
    vi
      .mocked(apiRequest)
      .mock.calls.filter(([, options]) => (options?.body as { action: string }).action === 'list'),
  ).toHaveLength(1);
});
it('resets the revision baseline on reconnect and does not apply disposed actions', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({ revision: 10, items: [record()], total: 1 })
    .mockResolvedValue({ revision: 1, items: [record('PAUSED')], total: 1 });
  const mounted = mount();
  await screen.findByRole('button', { name: 'Pause reminder' });
  await mounted.rerender(<mounted.Component context={{ ...mounted.context, connected: false }} />);
  await mounted.rerender(<mounted.Component context={mounted.context} />);
  await screen.findByRole('button', { name: 'Resume reminder' });
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', {
      revision: 2,
      item: record('CANCELLED'),
    }),
  );
  expect(await screen.findByText('Cancelled')).toBeInTheDocument();
  mounted.unmount();
  mounted.registration.dispose();
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', {
      revision: 3,
      item: { ...record(), id: 'new' },
    }),
  );
  expect(apiRequest).toHaveBeenCalledTimes(2);
});

it('retains expanded text for unchanged previews and aborts expansion when the source changes', async () => {
  const initial = { ...record(), purposeTruncated: true };
  let finishExpansion!: (value: unknown) => void;
  let expansionSignal: AbortSignal | undefined;
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({ revision: 1, items: [initial], total: 1 })
    .mockResolvedValueOnce({ content: ' extended', total: 'Review later extended'.length })
    .mockImplementation((_path, options) => {
      expansionSignal = options?.signal;
      return new Promise((resolve) => {
        finishExpansion = resolve;
      }) as never;
    });
  mount();
  await fireEvent.click(await screen.findByRole('button', { name: 'Read more' }));
  expect(await screen.findByText('Review later extended')).toBeInTheDocument();
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', {
      revision: 2,
      item: { ...initial, state: 'PAUSED' },
    }),
  );
  expect(screen.getByText('Review later extended')).toBeInTheDocument();
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', {
      revision: 3,
      item: { ...initial, purpose: 'New preview' },
    }),
  );
  expect(screen.getByText('New preview')).toBeInTheDocument();
  expect(screen.queryByText('Review later extended')).not.toBeInTheDocument();
  await fireEvent.click(screen.getByRole('button', { name: 'Read more' }));
  await act(() =>
    publishPluginAction('sample', 'top.focess.builtin:monitor_changed', {
      revision: 4,
      item: { ...initial, purpose: 'Current purpose', purposeTruncated: false },
    }),
  );
  expect(expansionSignal?.aborted).toBe(true);
  expect(screen.getByText('Current purpose')).toBeInTheDocument();
  await act(async () => finishExpansion({ content: ' stale expansion', total: 100 }));
  expect(screen.getByText('Current purpose')).toBeInTheDocument();
  expect(screen.queryByText(/stale expansion/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Read more' })).not.toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(3);
});
