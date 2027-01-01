import { FButton, FDisclosure } from '@focess/ui';
import { useI18n } from '../i18n/I18nContext';
import type { BoundPluginStatus } from '../state/useSessionPluginEnvironment';

/** Persisted session bindings, independent of the selected agent's runtime. */
export default function SessionPluginsLine({
  plugins,
  loading,
  failed,
  offline,
  onRetry,
}: {
  plugins: BoundPluginStatus[] | null;
  loading: boolean;
  failed: boolean;
  offline: boolean;
  onRetry: () => void;
}) {
  const { t, lang } = useI18n();
  if (plugins === null)
    return (
      <p role="status" aria-label={t('plugins.label')} class="mt-2 text-xs text-dim">
        {t(failed ? 'plugins.failed' : 'plugins.loading')}
        {failed && (
          <FButton variant="ghost" size="sm" class="ml-2 underline" onClick={onRetry}>
            {t('plugins.environmentRetry')}
          </FButton>
        )}
      </p>
    );
  return (
    <FDisclosure
      class="group mt-2 min-w-0 text-xs text-dim"
      summaryAttrs={{
        class:
          'flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded py-1 hover:text-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden',
      }}
      v-slots={{
        summary: () => (
          <>
            <svg
              aria-hidden="true"
              class="h-3.5 w-3.5 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
            >
              <path d="M9 3v4m6-4v4M6 7h12v4a6 6 0 0 1-12 0V7Zm6 10v4" />
            </svg>
            <span class="font-medium text-paper">
              {t('plugins.count', { count: plugins.length.toLocaleString(lang) })}
            </span>
            {(offline || failed) && <span>· {t('plugins.stale')}</span>}
            {loading && <span>· {t('plugins.loading')}</span>}
            <svg
              aria-hidden="true"
              class="h-3 w-3 group-open:rotate-180"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
            >
              <path d="m3 4.5 3 3 3-3" />
            </svg>
          </>
        ),
      }}
    >
      <div class="mt-1 max-h-48 overflow-y-auto rounded-md border border-rule bg-raised p-3">
        {plugins.length === 0 ? (
          <p>{t('plugins.empty')}</p>
        ) : (
          <ul class="space-y-3">
            {plugins.map((plugin) => (
              <li key={plugin.id} class="min-w-0">
                <div class="flex flex-wrap gap-x-2">
                  <span class="break-all font-medium text-paper">{plugin.name}</span>
                  <span class="font-mono">v{plugin.version}</span>
                </div>
                {plugin.name !== plugin.id && <p class="mt-1 break-all font-mono text-[11px]">{plugin.id}</p>}
                <p class={plugin.available ? 'mt-1' : 'mt-1 text-verdict'}>
                  {t(
                    `plugins.environmentReason.${plugin.availability ?? (plugin.available ? 'AVAILABLE' : 'INACTIVE')}`,
                  )}
                </p>
                {plugin.available &&
                  (plugin.tools.length > 0 ? (
                    <FDisclosure
                      class="mt-2"
                      summaryAttrs={{ class: 'cursor-pointer hover:text-paper' }}
                      summary={t('plugins.tools', { count: plugin.tools.length })}
                    >
                      <ul class="mt-1 space-y-1 pl-3 font-mono">
                        {plugin.tools.map((tool) => (
                          <li key={tool} class="break-all">
                            {tool}
                          </li>
                        ))}
                      </ul>
                    </FDisclosure>
                  ) : (
                    <p class="mt-1">{t('plugins.noTools')}</p>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </div>
    </FDisclosure>
  );
}
