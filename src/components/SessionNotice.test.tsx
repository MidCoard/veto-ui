import { fireEvent, render, screen } from '../test/render';
import { beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import SessionNotice from './SessionNotice';

const state = vi.hoisted(() => ({
  sessions: [{ id: 'session-id', name: 'Example', primaryAgentId: 'primary' }],
  notices: {} as Record<string, { text: string; level: 'INFO' | 'WARNING' | 'ERROR' }>,
  dismissNotice: vi.fn(),
}));
vi.mock('../state/SessionContext', () => ({ useSessions: () => state }));
beforeEach(() => {
  state.notices = {};
  state.dismissNotice.mockReset();
  localStorage.clear();
});

it('renders inert server guidance without exposing another agent notice', async () => {
  state.notices[JSON.stringify(['session-id', 'child'])] = { text: 'Child-only guidance', level: 'INFO' };
  const view = render(
    <I18nProvider>
      <SessionNotice sessionId="session-id" />
    </I18nProvider>,
  );
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  await view.rerender(
    <I18nProvider>
      <SessionNotice sessionId="session-id" agentId="child" />
    </I18nProvider>,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Child-only guidance');
  await fireEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }));
  expect(state.dismissNotice).toHaveBeenCalledExactlyOnceWith(JSON.stringify(['session-id', 'child']));
});

it('shows session-wide guidance as plain text in both composer scopes', async () => {
  state.notices[JSON.stringify(['session-id', null])] = {
    text: '<script>Server guidance</script>',
    level: 'INFO',
  };
  const view = render(
    <I18nProvider>
      <SessionNotice sessionId="session-id" />
    </I18nProvider>,
  );
  expect(screen.getByRole('status')).toHaveTextContent('<script>Server guidance</script>');
  expect(document.querySelector('script')).toBeNull();
  await view.rerender(
    <I18nProvider>
      <SessionNotice sessionId="session-id" agentId="child" />
    </I18nProvider>,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Server guidance');
});

it('does not reuse a notice for a replacement session with the same name', () => {
  state.notices[JSON.stringify(['old-session-id', null])] = { text: 'Old guidance', level: 'INFO' };
  render(
    <I18nProvider>
      <SessionNotice sessionId="session-id" />
    </I18nProvider>,
  );
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it.each([
  ['WARNING', 'text-tone-amber', 'status'],
  ['ERROR', 'text-tone-red', 'alert'],
] as const)('renders %s severity from the backend', (level, color, role) => {
  state.notices[JSON.stringify(['session-id', 'primary'])] = { text: 'Backend message', level };
  render(
    <I18nProvider>
      <SessionNotice sessionId="session-id" />
    </I18nProvider>,
  );
  expect(screen.getByRole(role)).toHaveTextContent('Backend message');
  expect(screen.getByRole(role).parentElement).toHaveClass(color);
});
