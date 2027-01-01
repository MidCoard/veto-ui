import { shallowRef, defineComponent } from 'vue';

import { fireEvent, render, screen, waitFor, within } from '../test/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import SessionRail from './SessionRail';
import NewSessionPage from './NewSessionPage';
import { ApiError } from '../api/client';
import { browseFs, getSessionOptions } from '../api/endpoints';
import type { SessionEntity } from '../api/types';

const { create, remove, state } = vi.hoisted(() => ({
  create: vi.fn(),
  remove: vi.fn(),
  state: { sessions: [] as SessionEntity[] },
}));
vi.mock('../state/SessionContext', () => ({
  useSessions: () => ({
    sessions: state.sessions,
    currentSessionId: null,
    select: vi.fn(),
    create,
    remove,
    sessionStates: {},
  }),
}));
vi.mock('../api/endpoints', () => ({
  browseFs: vi.fn(),
  getSessionOptions: vi.fn().mockResolvedValue({
    workspaceRequired: true,
    workspaceRead: true,
    workspaceWrite: true,
    processExecution: true,
    plugins: [],
  }),
  listPatterns: vi.fn().mockResolvedValue([{ id: 'pattern', name: 'default', tier: 'LOW' }]),
}));
vi.mock('../lib/systemInfo', () => ({
  loadSystemInfo: vi.fn().mockResolvedValue({ pathExample: 'D:/workspace' }),
}));

const SessionFlow = defineComponent(
  () => {
    const creatingState = shallowRef(false);
    return () => {
      const creating = creatingState.value;
      return creating ? (
        <NewSessionPage
          onCreated={() => (creatingState.value = false)}
          onCancel={() => (creatingState.value = false)}
        />
      ) : (
        <SessionRail onNewSession={() => (creatingState.value = true)} />
      );
    };
  },
  { name: 'SessionFlow', inheritAttrs: false },
);

describe('workspace cards and new session page', () => {
  beforeEach(() => {
    localStorage.clear();
    state.sessions = [];
    create.mockReset().mockResolvedValue(undefined);
    remove.mockReset().mockResolvedValue(undefined);
    // jsdom has no native dialog implementation; browser QA covers top-layer behavior.
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });

  it('creates a conversation without browsing or sending server paths when no workspace is allowed', async () => {
    vi.mocked(getSessionOptions).mockResolvedValueOnce({
      workspaceRequired: false,
      workspaceRead: false,
      workspaceWrite: false,
      processExecution: false,
      plugins: [{ id: 'chat', name: 'Chat tools', toolCount: 2 }],
    });
    vi.mocked(browseFs).mockClear();
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    await fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    const plugin = await screen.findByRole('checkbox', { name: 'Chat tools' });
    expect(plugin).toHaveAccessibleDescription('chat Tools 2');
    expect(plugin).toBeChecked();
    await fireEvent.click(screen.getByText('Tools 2'));
    expect(plugin).not.toBeChecked();
    await fireEvent.click(screen.getByText('chat'));
    expect(plugin).toBeChecked();
    expect(screen.getByText(/Shell commands are unavailable/)).toBeVisible();
    expect(screen.queryByLabelText('Workspace roots')).toBeNull();
    expect(screen.queryByRole('button', { name: /Browse server/ })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith('default', undefined, [], 'BASIC', ['chat']));
    expect(browseFs).not.toHaveBeenCalled();
  });

  it('keeps creation disabled on failure and retries with the returned permissions', async () => {
    vi.mocked(getSessionOptions).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
      workspaceRequired: true,
      workspaceRead: true,
      workspaceWrite: false,
      processExecution: false,
      plugins: [],
    });
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    await fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getByRole('combobox')).not.toHaveTextContent('Loading patterns');
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
    expect(screen.queryByLabelText('Workspace roots')).toBeNull();
    await fireEvent.click(retry);
    await screen.findByText('File tools can only read existing directories and files.');
    expect(screen.getByText(/Shell commands are unavailable/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
    await fireEvent.input(screen.getByLabelText('Workspace roots'), { target: { value: 'D:/project' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledExactlyOnceWith('default', undefined, ['D:/project'], 'BASIC', []),
    );
  });

  it('opens the directory picker as a modal and returns the selected root to the form', async () => {
    vi.mocked(browseFs).mockResolvedValue({
      path: 'D:/workspace',
      parent: 'D:/',
      entries: [],
      selectable: true,
      canCreate: true,
    });
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    await fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('default (LOW)'));
    await fireEvent.click(screen.getByRole('button', { name: 'Browse server…' }));
    const picker = screen.getByRole('dialog', { name: 'Workspace roots' });
    await waitFor(() => expect(within(picker).getByRole('button', { name: 'Use this directory' })).toBeEnabled());
    await fireEvent.click(within(picker).getByRole('button', { name: 'Use this directory' }));
    expect(screen.queryByRole('dialog', { name: 'Workspace roots' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Workspace roots')).toHaveValue('D:/workspace');
    await fireEvent.click(screen.getByRole('button', { name: 'Browse server…' }));
    // jsdom does not run the native default action after an uncancelled Escape.
    const reopened = screen.getByRole<HTMLDialogElement>('dialog', { name: 'Workspace roots' });
    const cancel = new Event('cancel', { cancelable: true });
    if (fireEvent(reopened, cancel)) reopened.close();
    await waitFor(() => expect(reopened).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'New session', level: 1 })).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('selects the new-session card independently of the existing session', async () => {
    const view = render(
      <I18nProvider>
        <SessionRail creating={false} onNewSession={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByRole('button', { name: 'New session' })).toHaveAttribute('aria-pressed', 'false');
    await view.rerender(
      <I18nProvider>
        <SessionRail creating onNewSession={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByRole('button', { name: 'New session' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('marks only sessions with additional tool-result information', () => {
    state.sessions = [
      {
        id: 'detailed',
        name: 'Detailed session',
        userId: '00000000-0000-0000-0000-000000000003',
        workspaceRoots: 'D:/project',
        currentWorkspaceRootIndex: 0,
        primaryAgentId: null,
        toolResultPresentation: 'DETAILED',
        createdAt: 0,
        lastActiveAt: 1000,
      },
      {
        id: 'basic',
        name: 'Basic session',
        userId: '00000000-0000-0000-0000-000000000003',
        workspaceRoots: 'D:/project',
        currentWorkspaceRootIndex: 0,
        primaryAgentId: null,
        toolResultPresentation: 'BASIC',
        createdAt: 0,
        lastActiveAt: 1000,
      },
    ];
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    const detailed = screen.getByText('Detailed session').closest('li')!;
    const basic = screen.getByText('Basic session').closest('li')!;
    expect(within(detailed).getByRole('img', { name: 'Additional tool-result information' })).toHaveAttribute(
      'title',
      'Additional tool-result information',
    );
    expect(
      within(basic).queryByRole('img', { name: 'Additional tool-result information' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Plan execution' })).not.toBeInTheDocument();
  });

  it('prevents duplicate deletion and keeps a failed confirmation available to retry', async () => {
    state.sessions = [
      {
        id: 'one',
        name: 'Project',
        userId: '00000000-0000-0000-0000-000000000003',
        workspaceRoots: 'D:/project',
        currentWorkspaceRootIndex: 0,
        primaryAgentId: null,
        toolResultPresentation: 'BASIC',
        createdAt: 0,
        lastActiveAt: 1000,
      },
    ];
    let fail!: (error: Error) => void;
    remove.mockReturnValueOnce(new Promise<void>((_resolve, reject) => (fail = reject)));
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Delete session Project' });
    await fireEvent.click(trigger);
    const confirm = screen.getByRole('button', { name: 'Delete' });
    await fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(trigger).toBeDisabled();
    await fireEvent.click(confirm);
    expect(remove).toHaveBeenCalledTimes(1);
    fail(new ApiError(503, 'Try again'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
    expect(confirm).toBeEnabled();
    await fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(trigger).toHaveFocus();
  });

  it('deletes only the selected ID when names match across workspaces', async () => {
    state.sessions = ['one', 'two'].map((id) => ({
      id,
      name: 'same',
      userId: '00000000-0000-0000-0000-000000000003',
      workspaceRoots: `D:/${id}`,
      currentWorkspaceRootIndex: 0,
      primaryAgentId: null,
      toolResultPresentation: 'BASIC',
      createdAt: 0,
      lastActiveAt: 1000,
    }));
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    const rows = screen.getAllByText('same').map((label) => label.closest('li')!);
    await fireEvent.click(within(rows[0]).getByRole('button', { name: 'Delete session same #one' }));
    expect(within(rows[1]).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    await fireEvent.click(within(rows[0]).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('one'));
  });

  it('groups sessions under collapsible workspace headings', async () => {
    state.sessions = ['first', 'second'].map((name) => ({
      id: name,
      name,
      userId: '00000000-0000-0000-0000-000000000003',
      workspaceRoots: 'D:/project',
      currentWorkspaceRootIndex: 0,
      primaryAgentId: null,
      toolResultPresentation: 'BASIC',
      createdAt: 0,
      lastActiveAt: 1000,
    }));
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    const group = screen.getByRole('button', { name: 'project D:/project 2' });
    expect(screen.getByText('first')).toBeVisible();
    await fireEvent.click(group);
    expect(group).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('first')).not.toBeInTheDocument();
    await fireEvent.click(group);
    expect(screen.getByText('second')).toBeVisible();
  });

  it('returns from the creation page without creating a session', async () => {
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    await fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('default (LOW)'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New session' })).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  });

  it('preserves the form when creation fails so the user can retry', async () => {
    create.mockRejectedValueOnce(new ApiError(500, 'Creation failed'));
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    await fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('default (LOW)'));
    await fireEvent.input(screen.getByLabelText('Workspace roots'), { target: { value: 'D:/project' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Creation failed');
    expect(screen.getByLabelText('Workspace roots')).toHaveValue('D:/project');
    await fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument());
  });

  it('creates a session without a planning feature flag', async () => {
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    await fireEvent.click(screen.getByRole('button', { name: /new/i }));
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('default (LOW)'));
    expect(screen.queryByRole('checkbox', { name: /Plan execution/ })).not.toBeInTheDocument();
    await fireEvent.input(screen.getByLabelText('Workspace roots'), { target: { value: 'D:/workspace' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith('default', undefined, ['D:/workspace'], 'BASIC', []));
    await fireEvent.click(screen.getByRole('button', { name: /new/i }));
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('default (LOW)'));
    expect(screen.queryByRole('checkbox', { name: /Plan execution/ })).not.toBeInTheDocument();
  });

  it('submits the remaining workspace roots as an ordered list after picker edits', async () => {
    vi.mocked(browseFs).mockReset();
    vi.mocked(browseFs)
      .mockResolvedValueOnce({ path: 'D:/one', parent: 'D:/', entries: [], selectable: true, canCreate: true })
      .mockResolvedValueOnce({ path: 'D:/two', parent: 'D:/', entries: [], selectable: true, canCreate: true })
      .mockResolvedValue({ path: 'D:/', parent: null, entries: [], selectable: true, canCreate: true });
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    await fireEvent.click(screen.getByRole('button', { name: 'New session' }));
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('default (LOW)'));
    await fireEvent.input(screen.getByLabelText('Workspace roots'), { target: { value: 'D:/typed' } });

    await fireEvent.click(screen.getByRole('button', { name: 'Browse server…' }));
    let picker = screen.getByRole('dialog', { name: 'Workspace roots' });
    await waitFor(() => expect(within(picker).getByRole('button', { name: 'Use this directory' })).toBeEnabled());
    await fireEvent.click(within(picker).getByRole('button', { name: 'Use this directory' }));
    expect(screen.getByLabelText('Workspace roots')).toHaveValue('D:/typed, D:/one');

    await fireEvent.click(screen.getByRole('button', { name: 'Browse server…' }));
    picker = screen.getByRole('dialog', { name: 'Workspace roots' });
    await waitFor(() => expect(within(picker).getByRole('button', { name: 'Use this directory' })).toBeEnabled());
    await fireEvent.click(within(picker).getByRole('button', { name: 'Use this directory' }));
    expect(screen.getByLabelText('Workspace roots')).toHaveValue('D:/typed, D:/one, D:/two');

    await fireEvent.click(screen.getByRole('button', { name: 'Remove workspace root D:/one' }));
    expect(screen.getByLabelText('Workspace roots')).toHaveValue('D:/typed, D:/two');
    await fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('default', undefined, ['D:/typed', 'D:/two'], 'BASIC', []),
    );
  });

  it('renders a multi-root workspace as the primary basename plus a +N indicator', () => {
    state.sessions = [
      {
        id: 'multi',
        name: 'Multi session',
        userId: '00000000-0000-0000-0000-000000000003',
        workspaceRoots: 'D:/alpha, D:/beta, D:/gamma',
        currentWorkspaceRootIndex: 1,
        primaryAgentId: null,
        toolResultPresentation: 'BASIC',
        createdAt: 0,
        lastActiveAt: 1000,
      },
      {
        id: 'single',
        name: 'Single session',
        userId: '00000000-0000-0000-0000-000000000003',
        workspaceRoots: 'D:/solo',
        currentWorkspaceRootIndex: 0,
        primaryAgentId: null,
        toolResultPresentation: 'BASIC',
        createdAt: 0,
        lastActiveAt: 500,
      },
    ];
    render(
      <I18nProvider>
        <SessionFlow />
      </I18nProvider>,
    );
    const multiGroup = screen.getByRole('button', { name: /beta \+2/ });
    expect(within(multiGroup).getByText('+2')).toHaveAttribute('title', 'D:/alpha, D:/beta, D:/gamma');
    expect(multiGroup).toHaveAttribute('title', 'D:/alpha, D:/beta, D:/gamma');
    const singleGroup = screen.getByRole('button', { name: /solo D:\/solo 1/ });
    expect(within(singleGroup).queryByText(/^\+\d+$/)).not.toBeInTheDocument();
  });
});
