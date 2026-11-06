import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import Composer from './Composer';
import { RequestRejected } from '../bus/VetoBus';
const mocks = vi.hoisted(() => ({ sendPrompt: vi.fn(), declineApprovals: vi.fn(), pending: false, executionWait: null as string | null, approvals: false, busStatus: 'connected', currentName: 's' as string | null, sessionId: 'original' }));
beforeEach(() => { mocks.sendPrompt.mockReset(); mocks.declineApprovals.mockReset(); mocks.pending = false; mocks.executionWait = null; mocks.approvals = false; mocks.busStatus = 'connected'; mocks.currentName = 's'; mocks.sessionId = 'original'; localStorage.clear(); });
afterEach(cleanup);
import StatusBar from './StatusBar';
vi.mock('../state/AuthContext', () => ({ useAuth: () => ({ username: 'test', signOut: vi.fn() }) }));
vi.mock('../state/SessionContext', () => ({ useSessions: () => ({ currentName: mocks.currentName, sendPrompt: mocks.sendPrompt, declineApprovals: mocks.declineApprovals, pending: mocks.pending, elapsedSeconds: 3600, vetoes: mocks.approvals ? [{ callId: 'approval' }] : [], sessions: [{ id: mocks.sessionId, name: 's', primaryAgentId: 'primary' }], busStatus: mocks.busStatus, busActivity: [], tokenUsage: { total: 120, context: 100, max: 128000 } }) }));
vi.mock('../state/useSessionResource', () => ({ useSessionResource: () => ({ data: [{ id: 'primary', state: mocks.executionWait ? 'WAITING' : 'RUNNING', executionWait: mocks.executionWait }] }) }));

it('allows explicit continuation at the call limit without pretending the agent is still running', async () => {
  mocks.pending = true;
  mocks.executionWait = 'BREAKER';
  mocks.sendPrompt.mockResolvedValue(undefined);
  render(<I18nProvider><Composer /></I18nProvider>);
  expect(screen.getByRole('status')).toHaveTextContent('Call limit reached');
  expect(screen.getByText(/Send.*continue/)).toBeInTheDocument();
  expect(screen.queryByText('60:00')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Decline approvals' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'continue' } });
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  await act(async () => {});
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith('continue');
});

it('keeps Send available during execution and shows approval refusal only for pending approvals', async () => {
  mocks.pending = true;
  mocks.sendPrompt.mockResolvedValue(undefined);
  const view = render(<I18nProvider><Composer /></I18nProvider>);
  expect(screen.queryByRole('button', { name: 'Decline approvals' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'New instruction' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await act(async () => {});
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith('New instruction');
  mocks.approvals = true;
  view.rerender(<I18nProvider><Composer /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Decline approvals' }));
  expect(mocks.declineApprovals).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  mocks.busStatus = 'reconnecting';
  view.rerender(<I18nProvider><Composer /></I18nProvider>);
  expect(screen.getByRole('button', { name: 'Decline approvals' })).toBeDisabled();
});
it('places current-agent usage below the input and removes the footer shortcut and header usage', () => {
  render(<I18nProvider><StatusBar /><Composer /></I18nProvider>);
  const usage = screen.getByLabelText('Token usage');
  expect(usage).toHaveTextContent('120');
  expect(usage).toHaveTextContent('100 / 128,000');
  expect(screen.getByRole('banner')).not.toContainElement(usage);
  expect(screen.getByRole('textbox').compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText('Enter to send · Shift+Enter for newline')).not.toBeInTheDocument();
});

it('retains the draft until acknowledgement and prevents duplicate sends', async () => {
  let accepted!: () => void;
  mocks.sendPrompt.mockReturnValue(new Promise<void>(resolve => { accepted = resolve; }));
  render(<I18nProvider><Composer /></I18nProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '  synthetic draft  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(input).toHaveValue('  synthetic draft  ');
  expect(input).toBeDisabled();
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith('  synthetic draft  ');
  await act(async () => { accepted(); });
  expect(input).toHaveValue('');
  expect(input).toBeEnabled();
});

it('keeps rejected protected input and allows an explicit retry', async () => {
  mocks.sendPrompt.mockRejectedValueOnce(new RequestRejected('opaque backend message', 'PROTECTED_INPUT_UNAVAILABLE'));
  render(<I18nProvider><Composer /></I18nProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'synthetic draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Your draft is retained');
  expect(input).toHaveValue('synthetic draft');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveFocus();
  mocks.sendPrompt.mockResolvedValueOnce(undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await act(async () => {});
  expect(input).toHaveValue('');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('does not send while the input method is composing', () => {
  render(<I18nProvider><Composer /></I18nProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '输入中' } });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(mocks.sendPrompt).not.toHaveBeenCalled();
  expect(input).toHaveValue('输入中');
});

it.each(['/compact', '/signup alice', '/unknown', '/compact extra'])('submits slash input %s unchanged for backend interpretation', async draft => {
  mocks.sendPrompt.mockResolvedValue(undefined);
  render(<I18nProvider><Composer /></I18nProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: `  ${draft}  ` } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await act(async () => {});
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith(`  ${draft}  `);
  expect(input).toHaveValue('');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('does not duplicate a pending submission or clear a draft after changing scope', async () => {
  let finish!: () => void;
  mocks.sendPrompt.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<I18nProvider><Composer /></I18nProvider>);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '/compact' } });
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith('/compact');
  mocks.currentName = 'other'; view.rerender(<I18nProvider><Composer /></I18nProvider>);
  mocks.currentName = 's'; view.rerender(<I18nProvider><Composer /></I18nProvider>);
  await act(async () => { finish(); });
  expect(screen.getByRole('textbox')).toHaveValue('/compact');
});

it('keeps an editable draft across disconnection and blocks both button and Enter submission', async () => {
  const view = render(<I18nProvider><Composer /></I18nProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Help me plan dinner' } });
  mocks.busStatus = 'reconnecting';
  view.rerender(<I18nProvider><Composer /></I18nProvider>);
  expect(input).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  expect(screen.getByText('Reconnecting')).toBeInTheDocument();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(mocks.sendPrompt).not.toHaveBeenCalled();
  mocks.busStatus = 'connected';
  view.rerender(<I18nProvider><Composer /></I18nProvider>);
  expect(input).toHaveValue('Help me plan dinner');
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
});


it('does not clear a replacement session with the same display name after acceptance', async () => {
  let accepted!: () => void;
  mocks.sendPrompt.mockReturnValue(new Promise<void>(resolve => { accepted = resolve; }));
  const view = render(<I18nProvider><Composer /></I18nProvider>);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'original draft' } });
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  mocks.sessionId = 'replacement'; view.rerender(<I18nProvider><Composer /></I18nProvider>);
  await act(async () => { accepted(); });
  expect(screen.getByRole('textbox')).toHaveValue('original draft');
});
