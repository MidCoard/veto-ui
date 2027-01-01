import { act, cleanup, fireEvent, render, screen } from '../test/render';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import Composer from './Composer';
import { RequestRejected } from '../bus/VetoBus';
const mocks = await vi.hoisted(async () =>
  (await import('vue')).shallowReactive({
    sendPrompt: vi.fn(),
    declineApprovals: vi.fn(),
    pending: false,
    executionWait: null as string | null,
    approvals: false,
    busStatus: 'connected',
    currentSessionId: 'original',
  }),
);
beforeEach(() => {
  mocks.sendPrompt.mockReset();
  mocks.declineApprovals.mockReset();
  mocks.pending = false;
  mocks.executionWait = null;
  mocks.approvals = false;
  mocks.busStatus = 'connected';
  mocks.currentSessionId = 'original';
  localStorage.clear();
});
afterEach(cleanup);
import StatusBar from './StatusBar';
vi.mock('../state/AuthContext', () => ({ useAuth: () => ({ username: 'test', signOut: vi.fn() }) }));
vi.mock('../state/SessionContext', () => ({
  useSessions: () => ({
    currentSessionId: mocks.currentSessionId,
    sendPrompt: mocks.sendPrompt,
    declineApprovals: mocks.declineApprovals,
    pending: mocks.pending,
    elapsedSeconds: 3600,
    vetoes: mocks.approvals ? [{ callId: 'approval' }] : [],
    sessions: [{ id: mocks.currentSessionId, name: 's', primaryAgentId: 'primary' }],
    busStatus: mocks.busStatus,
    busActivity: [],
    tokenUsage: { total: 120, context: 100, max: 128000 },
  }),
}));
vi.mock('../state/useSessionResource', () => ({
  useSessionResource: () => () => ({
    data: [
      { id: 'primary', state: mocks.executionWait ? 'WAITING' : 'RUNNING', executionWait: mocks.executionWait },
    ],
  }),
}));

it('allows explicit continuation at the call limit without pretending the agent is still running', async () => {
  mocks.pending = true;
  mocks.executionWait = 'BREAKER';
  mocks.sendPrompt.mockResolvedValue(undefined);
  render(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Call limit reached');
  expect(screen.getByText(/Send.*continue/)).toBeInTheDocument();
  expect(screen.queryByText('60:00')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Decline approvals' })).not.toBeInTheDocument();
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'continue' } });
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  await fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  await act(async () => {});
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith('continue');
});

it('keeps Send available during execution and shows approval refusal only for pending approvals', async () => {
  mocks.pending = true;
  mocks.sendPrompt.mockResolvedValue(undefined);
  const view = render(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  expect(screen.queryByRole('button', { name: 'Decline approvals' })).not.toBeInTheDocument();
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'New instruction' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await act(async () => {});
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith('New instruction');
  mocks.approvals = true;
  await view.rerender(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  await fireEvent.click(screen.getByRole('button', { name: 'Decline approvals' }));
  expect(mocks.declineApprovals).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  mocks.busStatus = 'reconnecting';
  await view.rerender(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  expect(screen.getByRole('button', { name: 'Decline approvals' })).toBeDisabled();
});
it('places current-agent usage below the input and removes the footer shortcut and header usage', () => {
  render(
    <I18nProvider>
      <StatusBar />
      <Composer />
    </I18nProvider>,
  );
  const usage = screen.getByLabelText('Token usage');
  expect(usage).toHaveTextContent('120');
  expect(usage).toHaveTextContent('100 / 128,000');
  expect(screen.getByRole('banner')).not.toContainElement(usage);
  expect(
    screen.getByRole('textbox').compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.queryByText('Enter to send · Shift+Enter for newline')).not.toBeInTheDocument();
});

it('retains the draft until acknowledgement and prevents duplicate sends', async () => {
  let accepted!: () => void;
  mocks.sendPrompt.mockReturnValue(
    new Promise<void>((resolve) => {
      accepted = resolve;
    }),
  );
  render(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  const input = screen.getByRole('textbox');
  await fireEvent.input(input, { target: { value: '  synthetic draft  ' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(input).toHaveValue('  synthetic draft  ');
  expect(input).toBeDisabled();
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith('  synthetic draft  ');
  await act(async () => {
    accepted();
  });
  expect(input).toHaveValue('');
  expect(input).toBeEnabled();
});

it('keeps rejected protected input and allows an explicit retry', async () => {
  mocks.sendPrompt.mockRejectedValueOnce(
    new RequestRejected('opaque backend message', 'PROTECTED_INPUT_UNAVAILABLE'),
  );
  render(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  const input = screen.getByRole('textbox');
  await fireEvent.input(input, { target: { value: 'synthetic draft' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Your draft is retained');
  expect(input).toHaveValue('synthetic draft');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveFocus();
  mocks.sendPrompt.mockResolvedValueOnce(undefined);
  await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await act(async () => {});
  expect(input).toHaveValue('');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('does not send while the input method is composing', async () => {
  render(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  const input = screen.getByRole('textbox');
  await fireEvent.input(input, { target: { value: '输入中' } });
  await fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(mocks.sendPrompt).not.toHaveBeenCalled();
  expect(input).toHaveValue('输入中');
});

it.each(['/compact', '/signup alice', '/unknown', '/compact extra'])(
  'submits slash input %s unchanged for backend interpretation',
  async (draft) => {
    mocks.sendPrompt.mockResolvedValue(undefined);
    render(
      <I18nProvider>
        <Composer />
      </I18nProvider>,
    );
    const input = screen.getByRole('textbox');
    await fireEvent.input(input, { target: { value: `  ${draft}  ` } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    await act(async () => {});
    expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith(`  ${draft}  `);
    expect(input).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  },
);

it('does not duplicate a pending submission or clear a draft after changing scope', async () => {
  let finish!: () => void;
  mocks.sendPrompt.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: '/compact' } });
  await fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  await fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(mocks.sendPrompt).toHaveBeenCalledExactlyOnceWith('/compact');
  mocks.currentSessionId = 'other';
  await view.rerender(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  mocks.currentSessionId = 'original';
  await view.rerender(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  await act(async () => {
    finish();
  });
  expect(screen.getByRole('textbox')).toHaveValue('/compact');
});

it('keeps an editable draft across disconnection and blocks both button and Enter submission', async () => {
  const view = render(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  const input = screen.getByRole('textbox');
  await fireEvent.input(input, { target: { value: 'Help me plan dinner' } });
  mocks.busStatus = 'reconnecting';
  await view.rerender(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  expect(input).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  expect(screen.getByText('Reconnecting')).toBeInTheDocument();
  await fireEvent.keyDown(input, { key: 'Enter' });
  expect(mocks.sendPrompt).not.toHaveBeenCalled();
  mocks.busStatus = 'connected';
  await view.rerender(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  expect(input).toHaveValue('Help me plan dinner');
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
});

it('does not clear a replacement session with the same display name after acceptance', async () => {
  let accepted!: () => void;
  mocks.sendPrompt.mockReturnValue(
    new Promise<void>((resolve) => {
      accepted = resolve;
    }),
  );
  const view = render(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'original draft' } });
  await fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  mocks.currentSessionId = 'replacement';
  await view.rerender(
    <I18nProvider>
      <Composer />
    </I18nProvider>,
  );
  await act(async () => {
    accepted();
  });
  expect(screen.getByRole('textbox')).toHaveValue('original draft');
});
