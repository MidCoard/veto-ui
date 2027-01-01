import { act, fireEvent, render, screen, waitFor } from '../test/render';
import { beforeEach, expect, it, vi } from 'vitest';
import AgentComposer from './AgentComposer';
import { RequestRejected } from '../bus/VetoBus';
import { I18nProvider } from '../i18n/I18nContext';

const context = vi.hoisted(() => ({
  sessions: [],
  notices: {},
  dismissNotice: vi.fn(),
  sendAgentPrompt: vi.fn(),
}));
vi.mock('../state/SessionContext', () => ({ useSessions: () => context }));
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});

it('sends to the selected mate and confirms submission without claiming execution scope', async () => {
  context.sendAgentPrompt.mockResolvedValue(undefined);
  const refresh = vi.fn();
  render(
    <I18nProvider>
      <AgentComposer sessionId="session-id" agentId="mate-1" onSubmitted={refresh} />
    </I18nProvider>,
  );
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: '  Check the implementation  ' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByText('Submitted.');
  expect(context.sendAgentPrompt).toHaveBeenCalledWith('session-id', 'mate-1', '  Check the implementation  ');
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(refresh).toHaveBeenCalledOnce();
});

it('retains the prompt when submission is rejected', async () => {
  context.sendAgentPrompt.mockRejectedValue(new RequestRejected('Agent is read-only', null));
  render(
    <I18nProvider>
      <AgentComposer sessionId="session-id" agentId="reader" onSubmitted={vi.fn()} />
    </I18nProvider>,
  );
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'Review' } });
  await fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(await screen.findByRole('alert')).toHaveTextContent('Agent is read-only');
  await waitFor(() => expect(screen.getByRole('textbox')).toBeEnabled());
  expect(screen.getByRole('textbox')).toHaveValue('Review');
});

it('retains editable child-agent drafts and blocks offline sends', async () => {
  const view = render(
    <I18nProvider>
      <AgentComposer sessionId="session-id" agentId="mate" busStatus="disconnected" onSubmitted={vi.fn()} />
    </I18nProvider>,
  );
  const input = screen.getByRole('textbox');
  await fireEvent.input(input, { target: { value: 'Review this project' } });
  await fireEvent.keyDown(input, { key: 'Enter' });
  expect(context.sendAgentPrompt).not.toHaveBeenCalled();
  expect(input).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  await view.rerender(
    <I18nProvider>
      <AgentComposer sessionId="session-id" agentId="mate" busStatus="connected" onSubmitted={vi.fn()} />
    </I18nProvider>,
  );
  expect(input).toHaveValue('Review this project');
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
});

it.each(['/compact', '/signup alice', '/unknown', '/compact extra'])(
  'submits slash input %s to the selected agent unchanged',
  async (draft) => {
    context.sendAgentPrompt.mockResolvedValue(undefined);
    render(
      <I18nProvider>
        <AgentComposer sessionId="session-id" agentId="mate" onSubmitted={vi.fn()} />
      </I18nProvider>,
    );
    const input = screen.getByRole('textbox');
    await fireEvent.input(input, { target: { value: `  ${draft}  ` } });
    await fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(context.sendAgentPrompt).not.toHaveBeenCalled();
    await fireEvent.keyDown(input, { key: 'Enter' });
    await act(async () => {});
    expect(context.sendAgentPrompt).toHaveBeenCalledExactlyOnceWith('session-id', 'mate', `  ${draft}  `);
    expect(input).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  },
);

it('preserves the child draft until admission and ignores acceptance after UUID replacement', async () => {
  let accept!: () => void;
  context.sendAgentPrompt.mockReturnValue(
    new Promise<void>((resolve) => {
      accept = resolve;
    }),
  );
  const submitted = vi.fn();
  const view = render(
    <I18nProvider>
      <AgentComposer sessionId="original" agentId="child" onSubmitted={submitted} />
    </I18nProvider>,
  );
  const input = screen.getByRole('textbox');
  await fireEvent.input(input, { target: { value: 'draft' } });
  await fireEvent.keyDown(input, { key: 'Enter' });
  await fireEvent.keyDown(input, { key: 'Enter' });
  expect(context.sendAgentPrompt).toHaveBeenCalledExactlyOnceWith('original', 'child', 'draft');
  expect(input).toHaveValue('draft');
  expect(input).toBeDisabled();
  await view.rerender(
    <I18nProvider>
      <AgentComposer sessionId="replacement" agentId="child" onSubmitted={submitted} />
    </I18nProvider>,
  );
  await act(async () => {
    accept();
  });
  expect(input).toHaveValue('draft');
  expect(submitted).not.toHaveBeenCalled();
});

it('retains a child draft after an uncertain disconnect and never retries automatically', async () => {
  context.sendAgentPrompt.mockRejectedValue(new Error('Submission outcome is unconfirmed'));
  const view = render(
    <I18nProvider>
      <AgentComposer sessionId="session-id" agentId="child" onSubmitted={vi.fn()} />
    </I18nProvider>,
  );
  await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'private draft' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByRole('alert');
  await view.rerender(
    <I18nProvider>
      <AgentComposer sessionId="session-id" agentId="child" busStatus="reconnecting" onSubmitted={vi.fn()} />
    </I18nProvider>,
  );
  await view.rerender(
    <I18nProvider>
      <AgentComposer sessionId="session-id" agentId="child" busStatus="connected" onSubmitted={vi.fn()} />
    </I18nProvider>,
  );
  expect(screen.getByRole('textbox')).toHaveValue('private draft');
  expect(context.sendAgentPrompt).toHaveBeenCalledOnce();
});
