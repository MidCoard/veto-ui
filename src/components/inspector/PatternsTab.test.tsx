import { expect, it, vi } from 'vitest';
import { deletePattern, listPatterns } from '../../api/endpoints';
import { I18nProvider } from '../../i18n/I18nContext';
import { fireEvent, render, screen, waitFor, within } from '../../test/render';
import PatternsTab from './PatternsTab';

vi.mock('../../api/endpoints', () => ({
  listPatterns: vi.fn(),
  createPattern: vi.fn(),
  deletePattern: vi.fn(),
}));

it('keeps pattern deletion on the selected row while the request is pending', async () => {
  localStorage.clear();
  const pattern = {
    tier: 'MID' as const,
    provider: 'test',
    model: 'sample',
    userId: 'sample-user',
    createdAt: 0,
    topModel: 'sample',
    credentialKey: 'sample-credential',
  };
  vi.mocked(listPatterns).mockResolvedValue([
    { ...pattern, name: 'First', id: 'first-pattern' },
    { ...pattern, name: 'Second', id: 'second-pattern' },
  ]);
  let finish!: () => void;
  vi.mocked(deletePattern).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  render(
    <I18nProvider>
      <PatternsTab />
    </I18nProvider>,
  );

  const [first, second] = (await screen.findAllByRole('listitem')).map((row) => within(row));
  await fireEvent.click(first.getByRole('button', { name: 'Delete pattern First' }));
  expect(first.getByRole('button', { name: 'Keep' })).toBeVisible();
  expect(second.queryByRole('button', { name: 'Keep' })).toBeNull();
  await fireEvent.click(first.getByRole('button', { name: 'Delete' }));
  expect(first.getByRole('button', { name: 'Keep' })).toBeDisabled();
  expect(second.getByRole('button', { name: 'Delete pattern Second' })).toBeDisabled();
  expect(deletePattern).toHaveBeenCalledExactlyOnceWith('First');
  finish();
  await waitFor(() => expect(first.queryByRole('button', { name: 'Keep' })).toBeNull());
});
