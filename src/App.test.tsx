import type { SetupContext } from 'vue';
import { act, fireEvent, render, screen } from './test/render';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';

vi.mock('./state/AuthContext', () => ({
  AuthProvider: (_: unknown, { slots }: SetupContext) => slots.default?.(),
  useAuth: () => ({ status: 'signedIn' }),
}));
vi.mock('./state/SessionContext', () => ({
  useSessions: () => ({ currentSessionId: 'test-session' }),
  SessionProvider: (_: unknown, { slots }: SetupContext) => slots.default?.(),
}));
vi.mock('./components/StatusBar', () => ({
  default: ({ onToggleRecords, onToggleRail }: { onToggleRecords: () => void; onToggleRail: () => void }) => (
    <header>
      <button onClick={onToggleRail}>Sessions</button>
      <button onClick={onToggleRecords}>Records</button>
    </header>
  ),
}));
vi.mock('./components/SessionRail', () => ({
  default: ({ onNewSession, onSelectSession }: { onNewSession: () => void; onSelectSession: () => void }) => (
    <nav aria-label="Workspaces">
      <button onClick={onNewSession}>New session</button>
      <button onClick={onSelectSession}>Existing session</button>
    </nav>
  ),
}));
vi.mock('./components/NewSessionPage', () => ({
  default: ({ onCancel }: { onCancel: () => void }) => (
    <form novalidate aria-label="Create session">
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  ),
}));
vi.mock('./components/ledger/LedgerStream', () => ({ default: () => <div>Conversation content</div> }));
vi.mock('./components/ConversationPane', () => ({
  default: ({ onToggleInspector, inspectorOpen }: { onToggleInspector: () => void; inspectorOpen: boolean }) => (
    <div>
      Conversation content
      <button onClick={onToggleInspector} aria-expanded={inspectorOpen}>
        Toggle inspector
      </button>
    </div>
  ),
}));
vi.mock('./components/Composer', () => ({ default: () => <div>Composer</div> }));
vi.mock('./components/inspector/InspectorPanel', () => ({ default: () => <div>Inspector content</div> }));
vi.mock('./components/records/SessionRecordsView', () => ({ default: () => <div>Session records</div> }));
vi.mock('./components/settings/SettingsView', () => ({ default: () => null }));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

it('keeps side panels mounted while creating and returns to a selected session', async () => {
  render(<App />);
  const sidebar = screen.getByRole('navigation', { name: 'Workspaces' });
  await fireEvent.click(screen.getByRole('button', { name: 'New session' }));
  expect(screen.getByRole('navigation', { name: 'Workspaces' })).toBe(sidebar);
  expect(screen.getByRole('main')).toContainElement(screen.getByRole('form', { name: 'Create session' }));
  expect(screen.getByText('Inspector content')).toBeInTheDocument();
  expect(screen.getByRole('separator')).toBeInTheDocument();
  await fireEvent.click(screen.getByRole('button', { name: 'Existing session' }));
  expect(screen.queryByRole('form')).not.toBeInTheDocument();
  expect(screen.getByText('Conversation content')).toBeInTheDocument();
});

it('preserves records mode when selecting another session', async () => {
  render(<App />);
  await fireEvent.click(screen.getByRole('button', { name: 'Records' }));
  expect(screen.getByText('Session records')).toBeInTheDocument();
  await fireEvent.click(screen.getByRole('button', { name: 'Existing session' }));
  expect(screen.getByText('Session records')).toBeInTheDocument();
  expect(screen.queryByText('Conversation content')).not.toBeInTheDocument();
  await fireEvent.click(screen.getByRole('button', { name: 'Records' }));
  expect(screen.getByText('Conversation content')).toBeInTheDocument();
});

it('opens and dismisses the inspector on a narrow window', async () => {
  vi.stubGlobal('innerWidth', 390);
  render(<App />);
  const toggle = screen.getByRole('button', { name: 'Toggle inspector' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Inspector content').closest('aside')).toHaveClass('block');
  await fireEvent.click(screen.getByRole('button', { name: 'Close sidebar' }));
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await fireEvent.click(toggle);
  await fireEvent.keyDown(window, { key: 'Escape' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

it('moves focus into the mobile session list, respects nested Escape and restores its opener', async () => {
  vi.stubGlobal('innerWidth', 375);
  render(<App />);
  const opener = screen.getByRole('button', { name: 'Sessions' });
  opener.focus();
  await act(() => fireEvent.click(opener));
  const close = screen.getByRole('button', { name: 'Close session list' });
  expect(close).toHaveFocus();
  expect(screen.getByRole('dialog', { name: 'Sessions' })).toHaveAttribute('aria-modal', 'true');
  expect(screen.getByRole('main')).toHaveAttribute('inert');
  const nested = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  nested.preventDefault();
  await act(() => fireEvent(close, nested));
  expect(close).toHaveFocus();
  await act(() => fireEvent.keyDown(close, { key: 'Escape' }));
  expect(opener).toHaveFocus();
  expect(screen.getByRole('main')).not.toHaveAttribute('inert');
});

it('keeps a mobile inspector open for height changes and releases the background at desktop width', async () => {
  vi.stubGlobal('innerWidth', 390);
  render(<App />);
  await act(() => fireEvent.click(screen.getByRole('button', { name: 'Toggle inspector' })));
  await act(() => fireEvent.resize(window));
  expect(screen.getByRole('button', { name: 'Close sidebar' })).toHaveFocus();
  vi.stubGlobal('innerWidth', 1280);
  await act(() => fireEvent.resize(window));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('main')).not.toHaveAttribute('inert');
  expect(screen.getByText('Inspector content')).toBeInTheDocument();
});
