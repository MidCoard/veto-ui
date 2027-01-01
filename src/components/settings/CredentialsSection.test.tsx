import { beforeEach, expect, it, vi } from 'vitest';
import { getVaultNote, listVaultNotes } from '../../api/endpoints';
import { I18nProvider } from '../../i18n/I18nContext';
import { fireEvent, render, screen, within } from '../../test/render';
import CredentialsSection from './CredentialsSection';

vi.mock('../../api/endpoints', () => ({
  listVaultNotes: vi.fn(),
  getVaultNote: vi.fn(),
  deleteVaultNote: vi.fn(),
  putVaultNote: vi.fn(),
}));

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
});

it('masks a title matching an inherited object property until explicitly revealed', async () => {
  vi.mocked(listVaultNotes).mockResolvedValue(['constructor']);
  vi.mocked(getVaultNote).mockResolvedValue({ title: 'constructor', value: 'sample-value' });
  render(
    <I18nProvider>
      <CredentialsSection />
    </I18nProvider>,
  );

  const row = within(await screen.findByRole('listitem'));
  expect(row.getByText('••••••')).toBeVisible();
  const reveal = row.getByRole('button', { name: 'Show credential constructor' });
  expect(getVaultNote).not.toHaveBeenCalled();

  await fireEvent.click(reveal);
  expect(await row.findByText('sample-value')).toBeVisible();
  await fireEvent.click(row.getByRole('button', { name: 'Hide credential constructor' }));
  expect(row.queryByText('sample-value')).toBeNull();
});
