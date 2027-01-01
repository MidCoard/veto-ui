import { cleanup, fireEvent, render, screen, waitFor } from '../test/render';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import WorkspacePicker from './WorkspacePicker';
import { browseFs, createFsDirectory } from '../api/endpoints';
import { ApiError } from '../api/client';
vi.mock('../api/endpoints', () => ({ browseFs: vi.fn(), createFsDirectory: vi.fn() }));
beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  vi.mocked(browseFs).mockResolvedValue({
    path: '/workspace',
    parent: '/',
    entries: [],
    selectable: true,
    canCreate: true,
  });
});
afterEach(cleanup);
const mount = (onSelect = vi.fn()) =>
  render(
    <I18nProvider>
      <WorkspacePicker onSelect={onSelect} onClose={vi.fn()} />
    </I18nProvider>,
  );
it('keeps internal server errors out of directory and folder messages', async () => {
  const failure = new ApiError(500, 'top/focess/veto/security/HostPathInput');
  vi.mocked(browseFs).mockRejectedValueOnce(failure);
  vi.mocked(createFsDirectory).mockRejectedValueOnce(failure);
  mount();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Directory temporarily unavailable');
  expect(alert).not.toHaveTextContent(failure.message);
  await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'New folder' })).toBeEnabled());
  await fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
  await fireEvent.input(screen.getByLabelText('Folder name'), { target: { value: 'project' } });
  await fireEvent.keyDown(screen.getByLabelText('Folder name'), { key: 'Enter' });
  const creationAlert = await screen.findByRole('alert');
  expect(creationAlert).toHaveTextContent('Check the directory before trying again');
  expect(creationAlert).not.toHaveTextContent(failure.message);
  expect(screen.getByLabelText('Folder name')).toHaveValue('project');
});

it('retries a failed directory load from the same location', async () => {
  vi.mocked(browseFs)
    .mockResolvedValueOnce({
      path: '/workspace',
      parent: '/',
      selectable: true,
      canCreate: true,
      entries: [
        { name: 'project', path: '/workspace/project', declared: false, selectable: true, expandable: true },
      ],
    })
    .mockRejectedValueOnce(new ApiError(503, 'Directory temporarily unavailable'))
    .mockResolvedValueOnce({
      path: '/workspace/project',
      parent: '/workspace',
      entries: [],
      selectable: true,
      canCreate: true,
    });
  mount();
  await fireEvent.click(await screen.findByRole('button', { name: 'project' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Directory temporarily unavailable');
  await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('/workspace/project')).toBeVisible();
  expect(browseFs).toHaveBeenLastCalledWith('/workspace/project');
});

it('creates a folder in the current parent, opens it, then allows selection', async () => {
  const select = vi.fn();
  vi.mocked(createFsDirectory).mockResolvedValue({ path: '/workspace/new-project', expandable: true });
  mount(select);
  await waitFor(() => expect(screen.getByRole('button', { name: 'New folder' })).toBeEnabled());
  await fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
  await fireEvent.input(screen.getByLabelText('Folder name'), { target: { value: 'new-project' } });
  vi.mocked(browseFs).mockResolvedValue({
    path: '/workspace/new-project',
    parent: '/workspace',
    entries: [],
    selectable: true,
    canCreate: true,
  });
  await fireEvent.click(screen.getByRole('button', { name: 'Create folder' }));
  await waitFor(() => expect(createFsDirectory).toHaveBeenCalledWith('/workspace', 'new-project'));
  await waitFor(() => expect(browseFs).toHaveBeenLastCalledWith('/workspace/new-project'));
  expect(select).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Use this directory' })).toBeEnabled());
  await fireEvent.click(screen.getByRole('button', { name: 'Use this directory' }));
  expect(select).toHaveBeenCalledWith('/workspace/new-project');
});
it('keeps the name and current folder after a duplicate error', async () => {
  vi.mocked(createFsDirectory).mockRejectedValue(new ApiError(409, 'Folder already exists'));
  mount();
  await waitFor(() => expect(screen.getByRole('button', { name: 'New folder' })).toBeEnabled());
  await fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
  await fireEvent.input(screen.getByLabelText('Folder name'), { target: { value: 'existing' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Create folder' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Folder already exists');
  expect(screen.getByLabelText('Folder name')).toHaveValue('existing');
  expect(screen.getByText('/workspace')).toBeInTheDocument();
});
it('rejects path traversal without calling the creation API', async () => {
  mount();
  await waitFor(() => expect(screen.getByRole('button', { name: 'New folder' })).toBeEnabled());
  await fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
  await fireEvent.input(screen.getByLabelText('Folder name'), { target: { value: '../outside' } });
  await fireEvent.keyDown(screen.getByLabelText('Folder name'), { key: 'Enter' });
  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(createFsDirectory).not.toHaveBeenCalled();
});
it('does not offer creation at the virtual drive list', async () => {
  vi.mocked(browseFs).mockResolvedValue({
    path: null,
    parent: null,
    entries: [],
    selectable: false,
    canCreate: false,
  });
  mount();
  await screen.findByText(/No subdirectories/);
  expect(screen.getByRole('button', { name: 'New folder' })).toBeDisabled();
});

it('uses policy flags for base actions and selects a tenant child without browsing it', async () => {
  const select = vi.fn();
  vi.mocked(browseFs).mockResolvedValue({
    path: '/0',
    parent: null,
    selectable: false,
    canCreate: true,
    entries: [{ name: 'project', path: '/0/project', declared: false, selectable: true, expandable: false }],
  });
  mount(select);
  const project = await screen.findByRole('button', { name: /project.*Select as workspace/ });
  expect(screen.getByRole('button', { name: 'Use this directory' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'New folder' })).toBeEnabled();
  await fireEvent.click(project);
  expect(select).toHaveBeenCalledWith('/0/project');
  expect(browseFs).toHaveBeenCalledTimes(1);
});

it('shows a claimed unavailable folder without allowing selection or expansion', async () => {
  const select = vi.fn();
  vi.mocked(browseFs).mockResolvedValue({
    path: '/0',
    parent: null,
    selectable: false,
    canCreate: false,
    entries: [{ name: 'occupied', path: '/0/occupied', declared: true, selectable: false, expandable: false }],
  });
  mount(select);
  const occupied = await screen.findByRole('button', { name: /occupied.*Declared workspace · unavailable/ });
  expect(occupied).toBeDisabled();
  expect(screen.getByRole('button', { name: 'New folder' })).toBeDisabled();
  await fireEvent.click(occupied);
  expect(select).not.toHaveBeenCalled();
  expect(browseFs).toHaveBeenCalledTimes(1);
});

it('selects a newly created tenant folder without requesting its contents', async () => {
  const select = vi.fn();
  vi.mocked(browseFs).mockResolvedValue({
    path: '/0',
    parent: null,
    entries: [],
    selectable: false,
    canCreate: true,
  });
  vi.mocked(createFsDirectory).mockResolvedValue({ path: '/0/new-project', expandable: false });
  mount(select);
  await waitFor(() => expect(screen.getByRole('button', { name: 'New folder' })).toBeEnabled());
  await fireEvent.click(screen.getByRole('button', { name: 'New folder' }));
  await fireEvent.input(screen.getByLabelText('Folder name'), { target: { value: 'new-project' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Create folder' }));
  await waitFor(() => expect(select).toHaveBeenCalledWith('/0/new-project'));
  expect(createFsDirectory).toHaveBeenCalledWith('/0', 'new-project');
  expect(browseFs).toHaveBeenCalledTimes(1);
});

it('shows unavailable workspace guidance in Chinese', async () => {
  localStorage.setItem('veto.lang', 'zh-CN');
  vi.mocked(browseFs).mockResolvedValue({
    path: '/0',
    parent: null,
    selectable: false,
    canCreate: true,
    entries: [{ name: 'project', path: '/0/project', declared: true, selectable: false, expandable: false }],
  });
  mount();
  expect(await screen.findByText('已声明的工作区 · 不可用')).toBeInTheDocument();
});
