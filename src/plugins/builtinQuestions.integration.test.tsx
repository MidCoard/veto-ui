import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '../test/render';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { activateFrontend } from './runtime';
import { apiRequest } from '../api/client';
import { publishPluginAction, recoverPluginFrontends } from './events';
import type { FrontendPlugin, PluginContext } from './api';

vi.mock('../api/client', () => ({ apiRequest: vi.fn(), setHttpErrorLocalizer: vi.fn() }));
const source = readFileSync(
  resolve(
    process.env.VETO_SOURCE_ROOT ?? '../../IdeaProjects/veto',
    'veto-builtin/src/main/resources/frontend/questions.js',
  ),
  'utf8',
);
let plugin: FrontendPlugin;
beforeAll(async () => {
  plugin = await import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
  );
});
const disposers: (() => void)[] = [];
afterEach(() => {
  cleanup();
  disposers.splice(0).forEach((dispose) => dispose());
  vi.resetAllMocks();
});
const batch = (count = 1, callId = 'call') => ({
  callId,
  questions: Array.from({ length: count }, (_, i) => ({
    id: `q${i}`,
    header: `Topic ${i}`,
    question: `${callId === 'call' ? 'Choose' : callId} ${i}?`,
    options: [
      { label: 'Yes', description: 'Proceed' },
      { label: 'No', description: 'Skip' },
    ],
  })),
});
const snapshot = (items = [batch()], revision = 1, agentId = 'agent') => ({ agentId, revision, items });
const topic = 'top.focess.builtin:questions_changed';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function mount(count = 1) {
  let active = true;
  vi.mocked(apiRequest).mockImplementation(async (_path, options) => {
    const action = (options?.body as { action: string }).action;
    if (action === 'list') return snapshot(active ? [batch(count)] : [], active ? 1 : 2) as never;
    active = false;
    return snapshot([], 2) as never;
  });
  const registration = activateFrontend(
    plugin,
    { id: 'top.focess.builtin:questions', pluginId: 'top.focess.builtin', apiVersion: 2, source },
    'sample',
    'agent',
    new AbortController().signal,
  );
  disposers.push(registration.dispose);
  const Component = registration.panels.get('questions')!;
  const context: PluginContext = {
    session: 'sample',
    agent: 'agent',
    locale: 'en',
    connected: true,
    invoke: registration.invoke,
    subscribeAction: registration.subscribeAction,
    subscribeRecovery: registration.subscribeRecovery,
  };
  return { ...render(<Component context={context} />), Component, context, registration };
}

it('requires the complete batch, submits once and applies the confirmed snapshot without refetching', async () => {
  mount(2);
  await screen.findByText('Choose 1?');
  const next = screen.getByRole('button', { name: 'Continue' });
  expect(next).toBeDisabled();
  for (const group of screen.getAllByRole('group'))
    await fireEvent.click(within(group).getByRole('button', { name: 'Yes (Recommended) Proceed' }));
  await fireEvent.click(next);
  await fireEvent.click(next);
  await waitFor(() => expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument());
  const writes = vi
    .mocked(apiRequest)
    .mock.calls.filter(([, options]) => (options?.body as { action: string }).action === 'answer');
  expect(writes).toHaveLength(1);
  expect(writes[0][1]?.body).toMatchObject({
    action: 'answer',
    arguments: { callId: 'call', answers: { q0: 'Yes', q1: 'Yes' } },
  });
  expect(apiRequest).toHaveBeenCalledTimes(2);
});

it('preserves Unicode Other input across locale and connection changes and enforces 500 code points', async () => {
  const { rerender, Component, context } = mount();
  await screen.findByText('Choose 0?');
  await fireEvent.click(screen.getByRole('button', { name: 'Other' }));
  const input = screen.getByRole('textbox');
  await fireEvent.input(input, { target: { value: '😀'.repeat(501) } });
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  rerender(<Component context={{ ...context, locale: 'zh-CN', connected: false }} />);
  expect(input).toHaveValue('😀'.repeat(501));
  expect(input).toBeDisabled();
  expect(screen.getByText('回答不能超过 500 个字符。')).toBeInTheDocument();
  rerender(<Component context={{ ...context, locale: 'zh-CN', connected: true }} />);
  await fireEvent.input(input, { target: { value: '😀'.repeat(500) } });
  expect(screen.getByRole('button', { name: '继续' })).toBeEnabled();
});

it('focuses each explicitly chosen custom answer and leaves Enter in the field inert', async () => {
  mount(2);
  await screen.findByText('Choose 1?');
  for (const group of screen.getAllByRole('group')) {
    const question = within(group);
    const other = question.getByRole('button', { name: 'Other' });
    other.focus();
    await act(() => fireEvent.click(other));
    const input = question.getByRole('textbox');
    expect(input).toHaveFocus();
    await fireEvent.input(input, { target: { value: 'My answer' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyUp(input, { key: 'Enter' });
  }
  expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  expect(apiRequest).toHaveBeenCalledTimes(1);
});

it('unlocks a surviving question when an older answer response is ignored', async () => {
  mount();
  await screen.findByText('Choose 0?');
  await fireEvent.click(screen.getByRole('button', { name: 'Other' }));
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Keep my answer' } });
  const response = deferred<ReturnType<typeof snapshot>>();
  vi.mocked(apiRequest).mockImplementationOnce(() => response.promise as never);
  await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();

  await act(() => publishPluginAction('sample', topic, snapshot([batch()], 4)));
  await act(() => response.resolve(snapshot([], 3)));

  expect(screen.getByRole('textbox')).toHaveValue('Keep my answer');
  expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  vi.mocked(apiRequest).mockResolvedValueOnce(snapshot([], 5) as never);
  await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument());
});

it('retains failed submissions and localizes fallback errors, then permits cancel', async () => {
  const { rerender, Component, context } = mount();
  await screen.findByText('Choose 0?');
  await fireEvent.click(screen.getByRole('button', { name: 'Yes (Recommended) Proceed' }));
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
  await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('alert');
  rerender(<Component context={{ ...context, locale: 'zh-CN' }} />);
  expect(screen.getByRole('alert')).toHaveTextContent('无法连接后端');
  expect(screen.getByRole('button', { name: 'Yes （推荐） Proceed' })).toHaveAttribute('aria-pressed', 'true');
  await fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument());
  expect(
    vi
      .mocked(apiRequest)
      .mock.calls.some(([, options]) => (options?.body as { action: string }).action === 'cancel'),
  ).toBe(true);
});

it('renders pushed questions and removals without fetching and preserves the remaining draft', async () => {
  mount();
  await screen.findByText('Choose 0?');
  await fireEvent.click(screen.getByRole('button', { name: 'Other' }));
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Keep this answer' } });
  await act(() => publishPluginAction('sample', topic, snapshot([batch(), batch(1, 'Second')], 2)));
  expect(screen.getByText('Second 0?')).toBeInTheDocument();
  expect(screen.getByRole('textbox')).toHaveValue('Keep this answer');
  await act(() => publishPluginAction('sample', topic, snapshot([batch()], 3)));
  expect(screen.queryByText('Second 0?')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox')).toHaveValue('Keep this answer');
  await act(() => publishPluginAction('sample', topic, snapshot([], 4)));
  expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(1);
});

it('ignores another session, plugin or agent without advancing the accepted revision', async () => {
  mount();
  await screen.findByText('Choose 0?');
  await act(() => {
    publishPluginAction('other', topic, snapshot([], 100));
    publishPluginAction('sample', 'other.plugin:questions_changed', snapshot([], 100));
    publishPluginAction('sample', topic, snapshot([], 100, 'other-agent'));
  });
  expect(screen.getByText('Choose 0?')).toBeInTheDocument();
  await act(() => publishPluginAction('sample', topic, snapshot([], 2)));
  expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(1);
});

it('does not let a late initial snapshot or queued older action replace a newer pushed snapshot', async () => {
  const initial = deferred<ReturnType<typeof snapshot>>();
  vi.mocked(apiRequest).mockImplementationOnce(() => initial.promise as never);
  mount();
  expect(screen.getByRole('status')).toHaveTextContent('Loading questions');
  await act(() => publishPluginAction('sample', topic, snapshot([batch(1, 'Current')], 5)));
  await act(async () => initial.resolve(snapshot([batch()], 4)));
  await act(() => publishPluginAction('sample', topic, snapshot([], 3)));
  expect(screen.getByText('Current 0?')).toBeInTheDocument();
  expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('does not let an older pushed action replace a newer HTTP snapshot', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce(snapshot([batch()], 5) as never);
  mount();
  await screen.findByText('Choose 0?');
  await act(() => publishPluginAction('sample', topic, snapshot([], 4)));
  expect(screen.getByText('Choose 0?')).toBeInTheDocument();
});

it('keeps a pushed snapshot when an earlier recovery fetch fails', async () => {
  const { promise, resolve } = deferred<void>();
  mount();
  await screen.findByText('Choose 0?');
  vi.mocked(apiRequest).mockImplementationOnce(async () => {
    await promise;
    throw new Error('offline');
  });
  await act(() => recoverPluginFrontends());
  await act(() => publishPluginAction('sample', topic, snapshot([batch(1, 'Current')], 2)));
  await act(async () => resolve());
  expect(screen.getByText('Current 0?')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('refreshes on recovery and aborts loads and subscriptions on unload', async () => {
  const { unmount } = mount();
  await screen.findByText('Choose 0?');
  vi.mocked(apiRequest).mockImplementation(() => new Promise(() => {}));
  await act(() => recoverPluginFrontends());
  expect(apiRequest).toHaveBeenCalledTimes(2);
  const signal = vi.mocked(apiRequest).mock.calls[1][1]?.signal;
  unmount();
  expect(signal?.aborted).toBe(true);
  await act(() => {
    recoverPluginFrontends();
    publishPluginAction('sample', topic, snapshot([batch(1, 'Unloaded')], 3));
  });
  expect(apiRequest).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Unloaded 0?')).not.toBeInTheDocument();
});

it('recovers missed changes after reconnect even when the backend revision restarted', async () => {
  const { rerender, Component, context } = mount();
  await screen.findByText('Choose 0?');
  await act(() => publishPluginAction('sample', topic, snapshot([batch()], 10)));
  rerender(<Component context={{ ...context, connected: false }} />);
  await act(() => publishPluginAction('sample', topic, snapshot([], 11)));
  expect(screen.getByText('Choose 0?')).toBeInTheDocument();
  vi.mocked(apiRequest).mockResolvedValueOnce(snapshot([], 0) as never);
  rerender(<Component context={context} />);
  await waitFor(() => expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument());
  expect(apiRequest).toHaveBeenCalledTimes(2);
});

it('ignores a previous connection mutation response and allows the retained draft to be submitted again', async () => {
  const { rerender, Component, context } = mount();
  await screen.findByText('Choose 0?');
  await fireEvent.click(screen.getByRole('button', { name: 'Yes (Recommended) Proceed' }));
  const response = deferred<ReturnType<typeof snapshot>>();
  vi.mocked(apiRequest).mockImplementationOnce(() => response.promise as never);
  await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  const signal = vi.mocked(apiRequest).mock.calls[1][1]?.signal;
  rerender(<Component context={{ ...context, connected: false }} />);
  expect(signal?.aborted).toBe(true);
  rerender(<Component context={context} />);
  await waitFor(() => expect(screen.queryByText('Loading questions…')).not.toBeInTheDocument());
  await act(async () => response.resolve(snapshot([], 50)));
  expect(screen.getByText('Choose 0?')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Yes (Recommended) Proceed' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
});

it('clears old-session cards immediately before a replacement request resolves', async () => {
  const { rerender, Component, context } = mount();
  await screen.findByText('Choose 0?');
  vi.mocked(apiRequest).mockImplementation(() => new Promise(() => {}));
  rerender(<Component context={{ ...context, session: 'other' }} />);
  expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Loading questions');
});

it('retries a failed initial snapshot explicitly and applies the recovered questions', async () => {
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
  mount();
  await screen.findByRole('alert');
  expect(screen.queryByText('Choose 0?')).not.toBeInTheDocument();
  await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Choose 0?');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(2);
});
