import { render, screen, fireEvent } from '../test/render';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import SessionPluginsLine from './SessionPluginsLine';

it('shows provider packages without requiring tools or a live agent', async () => {
  const { container } = render(
    <I18nProvider>
      <SessionPluginsLine
        plugins={[
          {
            id: 'top.focess.llm-providers',
            name: 'LLM Providers',
            tools: [],
            version: '1.0.100',
            revision: 'a',
            available: true,
          },
          {
            id: 'text',
            name: 'text',
            tools: [],
            version: '1',
            revision: 'b',
            available: false,
            availability: 'ABSENT',
          },
        ]}
        loading={false}
        failed={false}
        offline={false}
        onRetry={vi.fn()}
      />
    </I18nProvider>,
  );
  expect(screen.getByText('Plugins 2')).toBeInTheDocument();
  await fireEvent.click(container.querySelector('summary')!);
  expect(screen.getByText('LLM Providers')).toBeVisible();
  expect(screen.getByText('top.focess.llm-providers')).toBeVisible();
  expect(screen.getByText('Loaded')).toBeVisible();
  expect(screen.getByText('No tools provided')).toBeVisible();
  expect(screen.getByText('Package is not installed')).toBeVisible();
});

it('distinguishes empty bindings, loading and failed retrieval with retry', async () => {
  const retry = vi.fn();
  const view = render(
    <I18nProvider>
      <SessionPluginsLine plugins={[]} loading={false} failed={false} offline={false} onRetry={retry} />
    </I18nProvider>,
  );
  expect(screen.getByText('Plugins 0')).toBeInTheDocument();
  await view.rerender(
    <I18nProvider>
      <SessionPluginsLine plugins={null} loading failed={false} offline={false} onRetry={retry} />
    </I18nProvider>,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Loading session plugins');
  expect(screen.queryByText('Plugins 0')).not.toBeInTheDocument();
  await view.rerender(
    <I18nProvider>
      <SessionPluginsLine plugins={null} loading={false} failed offline={false} onRetry={retry} />
    </I18nProvider>,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Session plugins could not be loaded');
  await fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  expect(retry).toHaveBeenCalledOnce();
});

it('expands registered tools under the plugin display name', async () => {
  const { container } = render(
    <I18nProvider>
      <SessionPluginsLine
        plugins={[
          {
            id: 'tools.plugin',
            name: 'Workspace tools',
            tools: ['read_file', 'write_file'],
            version: '1',
            revision: 'a',
            available: true,
          },
        ]}
        loading={false}
        failed={false}
        offline={false}
        onRetry={vi.fn()}
      />
    </I18nProvider>,
  );
  await fireEvent.click(container.querySelector('summary')!);
  expect(screen.getByText('Workspace tools')).toBeVisible();
  expect(screen.getByText('read_file')).not.toBeVisible();
  await fireEvent.click(screen.getByText('Tools 2'));
  expect(screen.getByText('read_file')).toBeVisible();
  expect(screen.getByText('write_file')).toBeVisible();
});
