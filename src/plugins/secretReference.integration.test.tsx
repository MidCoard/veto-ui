import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { nextTick } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '../test/render';
import { activateFrontend } from './runtime';
import type { FrontendPlugin, PluginContext } from './api';
import { apiRequest } from '../api/client';

vi.mock('../api/client', () => ({ apiRequest: vi.fn(), setHttpErrorLocalizer: vi.fn() }));
const source = readFileSync(
  resolve(
    process.env.VETO_SOURCE_ROOT ?? '../../IdeaProjects/veto',
    'veto-secret-protection/src/main/resources/top/focess/veto/secret/frontend.mjs',
  ),
  'utf8',
);
const plugin: FrontendPlugin = {
  activate: new Function(source.replace('export function activate', 'return function activate'))(),
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function mount(reference = 'first') {
  const lifetime = new AbortController();
  const registration = activateFrontend(
    plugin,
    {
      id: 'top.focess.secret-protection:frontend',
      pluginId: 'top.focess.secret-protection',
      apiVersion: 2,
      source,
    },
    'sample',
    'agent',
    lifetime.signal,
  );
  const Reference = registration.references.get('SECRET_REF')!;
  const context: PluginContext = {
    session: 'sample',
    agent: 'agent',
    locale: 'en',
    connected: true,
    invoke: registration.invoke,
    subscribeAction: registration.subscribeAction,
    subscribeRecovery: registration.subscribeRecovery,
  };
  const view = render(<Reference reference={reference} context={context} />);
  return {
    ...view,
    dispose: () => lifetime.abort(),
    change: () => view.rerender(<Reference reference="second" context={context} />),
    changeAgent: () => view.rerender(<Reference reference={reference} context={{ ...context, agent: 'other-agent' }} />),
  };
}

function replaceClipboard(writeText: (text: string) => Promise<void>) {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  return () => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  };
}

const permanentReference = 'cred_12345678-1234-1234-1234-123456789abc';
const permanentMarker = `[SECRET_REF:${permanentReference}]`;

it.each(['copied', 'unavailable'])('handles a %s clipboard without revealing the credential', async (clipboardState) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  if (clipboardState === 'unavailable') writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
  const restoreClipboard = replaceClipboard(writeText);
  try {
    vi.mocked(apiRequest).mockResolvedValue('synthetic-value');
    const view = mount(permanentReference);
    const copy = screen.getByRole('button', { name: 'Copy reference' });
    expect(copy).toHaveClass('fui-button');
    await fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(permanentMarker);
    expect(await screen.findByRole('status')).toHaveTextContent(
      clipboardState === 'copied' ? 'Reference copied' : permanentMarker,
    );
    expect(apiRequest).not.toHaveBeenCalled();
    expect(screen.queryByText('synthetic-value')).not.toBeInTheDocument();
    await view.change();
    expect(screen.queryByRole('button', { name: 'Copy reference' })).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  } finally {
    restoreClipboard();
  }
});

it('drops late clipboard feedback after changing agent with the same permanent reference', async () => {
  let finish!: () => void;
  const writeText = vi.fn().mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  const restoreClipboard = replaceClipboard(writeText);
  try {
    const view = mount(permanentReference);
    await fireEvent.click(screen.getByRole('button', { name: 'Copy reference' }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(permanentMarker);
    await view.changeAgent();
    finish();
    await Promise.resolve();
    await nextTick();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(apiRequest).not.toHaveBeenCalled();
  } finally {
    restoreClipboard();
  }
});

it('loads the packaged secret reference, reveals only on request, and masks again', async () => {
  vi.useFakeTimers();
  vi.mocked(apiRequest).mockResolvedValue('synthetic-value');
  const view = mount();
  expect(apiRequest).not.toHaveBeenCalled();
  const button = screen.getByRole('button', { name: 'Show' });
  expect(button).toHaveClass('fui-button');
  await fireEvent.click(button);
  await vi.advanceTimersByTimeAsync(0);
  expect(screen.getByText('synthetic-value')).toBeVisible();
  await fireEvent.keyDown(button, { key: 'Escape' });
  expect(screen.queryByText('synthetic-value')).toBeNull();
  await fireEvent.click(button);
  await vi.advanceTimersByTimeAsync(29999);
  expect(screen.getByText('synthetic-value')).toBeVisible();
  await vi.advanceTimersByTimeAsync(1);
  expect(screen.queryByText('synthetic-value')).toBeNull();
  await fireEvent.click(button);
  await vi.advanceTimersByTimeAsync(0);
  await view.change();
  expect(screen.queryByText('synthetic-value')).toBeNull();
});

it.each(['hidden', 'unmounted', 'disposed', 'changed', 'cancelled', 'escaped'])(
  'cancels stale reveals when %s',
  async (reason) => {
    let finish!: (text: string) => void;
    vi.mocked(apiRequest).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    const view = mount();
    await fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const signal = vi.mocked(apiRequest).mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    if (reason === 'hidden') {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    } else if (reason === 'cancelled') await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    else if (reason === 'escaped')
      await fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
    else if (reason === 'unmounted') view.unmount();
    else if (reason === 'disposed') view.dispose();
    else await view.change();
    expect(signal?.aborted).toBe(true);
    finish('stale-value');
    await Promise.resolve();
    await nextTick();
    expect(screen.queryByText('stale-value')).toBeNull();
  },
);
