import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '../../test/render';
import { I18nProvider } from '../../i18n/I18nContext';
import {
  activateModelTierProfile,
  deleteModelTierProfile,
  getTierBindings,
  putTierBinding,
} from '../../api/endpoints';
import ModelTiersSection from './ModelTiersSection';

vi.mock('../../api/endpoints', () => ({
  listModelTierProfiles: async () => [
    { name: 'Example', active: true, createdAt: 0 },
    { name: 'Second', active: false, createdAt: 1 },
  ],
  getTierBindings: vi.fn(async () => []),
  activateModelTierProfile: vi.fn(),
  deleteModelTierProfile: vi.fn(),
  listVaultNotes: async () => ['Example name', 'Another name'],
  putTierBinding: vi.fn(),
}));

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

it.each(['selected', 'manual'])('saves a %s credential name on just the edited model tier', async (mode) => {
  render(
    <I18nProvider>
      <ModelTiersSection />
    </I18nProvider>,
  );
  const fields = await screen.findAllByRole('combobox', { name: 'Credential' });
  const field = fields[0];
  expect(screen.getAllByText('Credential', { selector: 'label' })).toHaveLength(fields.length);
  expect(screen.getAllByLabelText('Credential')[0]).toBe(field);
  await fireEvent.input(field, { target: { value: 'exa' } });
  const option = await screen.findByRole('option', { name: 'Example name' });
  expect(screen.queryByRole('option', { name: 'Another name' })).toBeNull();
  await fireEvent.click(option);
  expect(field).toHaveValue('Example name');
  expect(screen.queryByRole('listbox')).toBeNull();
  if (mode === 'manual') {
    await fireEvent.click(screen.getByRole('button', { name: 'Clear credential name' }));
    expect(field).toHaveValue('');
    await fireEvent.input(field, { target: { value: 'Custom name' } });
    await fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  }
  const expected = mode === 'manual' ? 'Custom name' : 'Example name';
  expect(field).toHaveValue(expected);
  expect(fields[1]).toHaveValue('');
  const save = screen
    .getAllByRole('button', { name: 'Save' })
    .filter((button) => !button.hasAttribute('disabled'));
  expect(save).toHaveLength(1);
  await fireEvent.click(save[0]);
  await waitFor(() =>
    expect(putTierBinding).toHaveBeenCalledExactlyOnceWith('Example', 'TOP', { credKey: expected }),
  );
});

it('keeps unsaved edits in other tiers and edits made during a save', async () => {
  let finish!: () => void;
  vi.mocked(putTierBinding).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  render(
    <I18nProvider>
      <ModelTiersSection />
    </I18nProvider>,
  );
  const [top, mid] = await screen.findAllByRole('textbox', { name: 'Model' });
  await fireEvent.input(top, { target: { value: 'first' } });
  await fireEvent.input(mid, { target: { value: 'draft' } });
  const [saveTop, saveMid] = screen.getAllByRole('button', { name: 'Save' });
  await fireEvent.click(saveTop);
  expect(putTierBinding).toHaveBeenCalledExactlyOnceWith('Example', 'TOP', { model: 'first' });
  await fireEvent.input(top, { target: { value: 'second' } });
  finish();
  await waitFor(() => expect(saveMid).toBeEnabled());
  expect(saveTop).toBeEnabled();
  expect(top).toHaveValue('second');
  expect(mid).toHaveValue('draft');
  await fireEvent.input(top, { target: { value: 'first' } });
  expect(saveTop).toBeDisabled();
  expect(getTierBindings).toHaveBeenCalledTimes(1);
});

it('keeps profile selection separate from activation and cancels a named deletion', async () => {
  render(
    <I18nProvider>
      <ModelTiersSection />
    </I18nProvider>,
  );
  const selector = await screen.findByRole('combobox', { name: 'Viewing profile' });
  await fireEvent.keyDown(selector, { key: 'Enter' });
  const option = await screen.findByRole('option', { name: 'Second' });
  await fireEvent.keyDown(option, { key: 'Enter' });
  expect(await screen.findByRole('button', { name: 'Activate' })).toBeEnabled();
  expect(activateModelTierProfile).not.toHaveBeenCalled();
  expect(getTierBindings).toHaveBeenLastCalledWith('Second');
  await fireEvent.click(screen.getByRole('button', { name: 'Delete profile Second' }));
  expect(screen.getByText('Delete profile “Second”?')).toBeVisible();
  await fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
  expect(deleteModelTierProfile).not.toHaveBeenCalled();
  expect(screen.queryByText('Delete profile “Second”?')).toBeNull();
});

it('retries loading bindings for the selected profile after a failed read', async () => {
  vi.mocked(getTierBindings).mockRejectedValueOnce(new Error('Fixture read failed'));
  render(
    <I18nProvider>
      <ModelTiersSection />
    </I18nProvider>,
  );

  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('textbox', { name: 'Model' })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findAllByRole('textbox', { name: 'Model' })).toHaveLength(4);
  expect(vi.mocked(getTierBindings).mock.calls).toEqual([['Example'], ['Example']]);
});
