import { beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext';
import { initTheme, setTheme } from '../../lib/theme';
import { act, fireEvent, render, screen, within } from '../../test/render';
import PreferencesSection from './PreferencesSection';

vi.mock('../BackendAddressControl', () => ({ default: () => null }));

function renderPreferences() {
  return render(
    <I18nProvider>
      <PreferencesSection />
    </I18nProvider>,
  );
}

beforeEach(() => {
  localStorage.setItem('veto.lang', 'en');
  setTheme('light');
});

it('keeps the dark mode switch in sync with the applied and saved theme', async () => {
  const view = renderPreferences();
  const toggle = screen.getByRole('switch', { name: 'Dark mode' });
  expect(toggle).not.toBeChecked();
  await act(() => fireEvent.click(toggle));
  expect(toggle).toBeChecked();
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(localStorage.getItem('veto.theme')).toBe('dark');

  view.unmount();
  initTheme();
  renderPreferences();
  const restored = screen.getByRole('switch', { name: 'Dark mode' });
  expect(restored).toBeChecked();
  await act(() => fireEvent.click(restored));
  expect(restored).not.toBeChecked();
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(localStorage.getItem('veto.theme')).toBe('light');
});

it('selects and remembers a named language without changing the theme', async () => {
  const view = renderPreferences();
  const choices = within(screen.getByRole('radiogroup', { name: 'Language' }));
  const english = choices.getByRole('radio', { name: 'English' });
  const chinese = choices.getByRole('radio', { name: '中文' });
  expect(english).toHaveAttribute('aria-checked', 'true');
  await act(() => fireEvent.click(chinese));
  expect(chinese).toHaveAttribute('aria-checked', 'true');
  expect(english).toHaveAttribute('aria-checked', 'false');
  expect(localStorage.getItem('veto.lang')).toBe('zh-CN');
  expect(screen.getByRole('switch', { name: '深色模式' })).not.toBeChecked();

  view.unmount();
  renderPreferences();
  const restored = within(screen.getByRole('radiogroup', { name: '语言' }));
  expect(restored.getByRole('radio', { name: '中文' })).toHaveAttribute('aria-checked', 'true');
  await act(() => fireEvent.click(restored.getByRole('radio', { name: 'English' })));
  expect(document.documentElement.lang).toBe('en');
  expect(localStorage.getItem('veto.lang')).toBe('en');
});
