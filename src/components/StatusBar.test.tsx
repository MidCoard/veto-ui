import { act, fireEvent, render, screen, waitFor } from '../test/render';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import StatusBar from './StatusBar';
import TokenUsageLine from './TokenUsageLine';
vi.mock('../state/AuthContext', () => ({ useAuth: () => ({ username: 'test', signOut: vi.fn() }) }));
const state = vi.hoisted(() => ({
  activity: [] as { id: string; label: string; at: string }[],
  usage: { total: 52000 as number | null, context: 38000 as number | null, max: 128000 as number | null },
}));
vi.mock('../state/SessionContext', () => ({
  useSessions: () => ({
    currentSessionId: 'session',
    busStatus: 'connected',
    busActivity: state.activity,
    tokenUsage: state.usage,
  }),
}));
describe('token status', () => {
  it('shows compact usage with exact counts in the disclosure', () => {
    state.usage = { total: 52000, context: 38000, max: 128000 };
    render(
      <I18nProvider>
        <StatusBar />
        <TokenUsageLine usage={state.usage} />
      </I18nProvider>,
    );
    const status = screen.getByLabelText('Token usage');
    expect(status).toHaveTextContent('52,000');
    expect(status).toHaveTextContent('38,000 / 128,000');
  });
  it('does not present missing measurements as zero', () => {
    state.usage = { total: null, context: null, max: 128000 };
    render(
      <I18nProvider>
        <StatusBar />
        <TokenUsageLine usage={state.usage} />
      </I18nProvider>,
    );
    expect(screen.getByLabelText('Token usage')).toHaveTextContent('— / 128,000');
  });
});

it('shows connection status without an empty diagnostics control', () => {
  render(
    <I18nProvider>
      <StatusBar />
    </I18nProvider>,
  );
  expect(screen.getByLabelText('Connected')).toHaveTextContent('Connected');
  expect(screen.queryByRole('button', { name: 'Connected' })).not.toBeInTheDocument();
  expect(screen.queryByText('Notifications')).not.toBeInTheDocument();
});

it('opens notification details from a labelled trigger and dismisses on Escape', async () => {
  state.activity = [{ id: 'reconnect', label: 'Restored session', at: '2026-12-24T12:00:00Z' }];
  try {
    render(
      <I18nProvider>
        <StatusBar />
      </I18nProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Connected — notifications' });
    await act(() => fireEvent.click(trigger));
    const panel = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(panel).toHaveTextContent('Restored session');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const close = screen.getByRole('button', { name: 'Close notifications' });
    await waitFor(() => expect(close).toHaveFocus());
    await act(() => fireEvent.keyDown(close, { key: 'Escape' }));
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
    await waitFor(() => expect(trigger).toHaveFocus());
  } finally {
    state.activity = [];
  }
});
