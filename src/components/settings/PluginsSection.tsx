import { FButton, FDisclosure } from '@focess/ui';
import { memoize, useSubscription } from '../../state/vue';
import { shallowRef, defineComponent } from 'vue';

import { ApiError, apiRequest } from '../../api/client';
import { useI18n } from '../../i18n/I18nContext';
import BusyIndicator from '../BusyIndicator';

import { setPluginEnabled, type InstalledPlugin } from '../../api/plugins';

const buttonClass =
  'rounded-md border border-rule px-3 py-1.5 text-sm text-paper hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 disabled:cursor-not-allowed';

const PluginsSection = defineComponent(
  () => {
    const pluginsState = shallowRef<InstalledPlugin[] | null>(null);
    const busyState = shallowRef(false);
    const errorState = shallowRef<string | null>(null);
    const noticeState = shallowRef<string | null>(null);
    const changingState = shallowRef<string | null>(null);
    let activeRequest: AbortController | null = null;
    let mounted = true;
    const cacheMessage = memoize();
    const cacheRefresh = memoize();
    const cacheChangeState = memoize();
    const loadPackages = useSubscription();
    return () => {
      const { t } = useI18n();
      const plugins = pluginsState.value;
      const busy = busyState.value;
      const error = errorState.value;
      const notice = noticeState.value;
      const changing = changingState.value;

      const message = cacheMessage(
        () => (reason: unknown) =>
          reason instanceof ApiError && reason.status === 403
            ? t('pluginManagement.denied')
            : reason instanceof ApiError
              ? reason.message
              : t('error.backendUnreachable'),
        [t],
      );

      const refresh = cacheRefresh(
        () => async () => {
          activeRequest?.abort();
          const controller = new AbortController();
          activeRequest = controller;
          busyState.value = true;
          errorState.value = null;
          try {
            const result = await apiRequest<InstalledPlugin[]>('/api/plugins', { signal: controller.signal });
            if (!controller.signal.aborted) pluginsState.value = result;
          } catch (reason) {
            if (!controller.signal.aborted) errorState.value = message(reason);
          } finally {
            if (!controller.signal.aborted) busyState.value = false;
          }
        },
        [message],
      );

      const changeState = cacheChangeState(
        () => async (plugin: InstalledPlugin) => {
          if (busyState.value || changingState.value !== null) return;
          changingState.value = plugin.id;
          errorState.value = null;
          noticeState.value = null;
          try {
            await setPluginEnabled(plugin.id, !plugin.enabledOnNextStart);
            const result = await apiRequest<InstalledPlugin[]>('/api/plugins');
            if (mounted) {
              pluginsState.value = result;
              noticeState.value = t('pluginManagement.updated');
            }
          } catch (reason) {
            if (mounted) errorState.value = message(reason);
          } finally {
            if (mounted) changingState.value = null;
          }
        },
        [message, t],
      );

      loadPackages(() => {
        mounted = true;
        void refresh();
        return () => {
          mounted = false;
          activeRequest?.abort();
        };
      }, [refresh]);

      return (
        <section class="space-y-4" aria-busy={busy}>
          <p class="text-xs text-dim">{t('pluginManagement.restartHint')}</p>
          <div class="flex flex-wrap items-start justify-end gap-3">
            <FButton
              variant="ghost"
              size="sm"
              class={buttonClass}
              disabled={busy || changing !== null}
              onClick={() => void refresh()}
            >
              {t('pluginManagement.refresh')}
            </FButton>
          </div>
          {error && (
            <p role="alert" class="text-sm text-verdict break-words">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" class="text-sm text-dim">
              {notice}
            </p>
          )}
          {busy && <BusyIndicator label={t('pluginManagement.loading')} />}
          {plugins?.length === 0 && <p class="text-sm text-dim">{t('pluginManagement.emptyList')}</p>}
          <ul class="space-y-3">
            {plugins?.map((plugin) => (
              <li key={plugin.id} class="rounded-md border border-rule bg-panel p-4">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div class="min-w-0 flex-1">
                    <h2 class="break-all text-sm font-medium text-paper" translate="no">
                      {plugin.name || plugin.id}
                    </h2>
                    <p class="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-dim">
                      <span class="break-all font-mono">{plugin.id}</span>
                      <span class="break-all font-mono" translate="no">
                        v{plugin.version}
                      </span>
                      <span>{t(plugin.active ? 'pluginManagement.available' : 'pluginManagement.failed')}</span>
                      {((plugin.state === 'ACTIVE' && !plugin.enabledOnNextStart) ||
                        (plugin.state === 'DISABLED' && plugin.enabledOnNextStart)) && (
                        <span>{t('pluginManagement.pendingRestart')}</span>
                      )}
                    </p>
                  </div>
                  <FButton
                    variant="ghost"
                    size="sm"
                    class={buttonClass}
                    disabled={busy || changing !== null}
                    onClick={() => void changeState(plugin)}
                  >
                    {changing === plugin.id
                      ? t('pluginManagement.saving')
                      : t(plugin.enabledOnNextStart ? 'pluginManagement.disable' : 'pluginManagement.enable')}
                  </FButton>
                </div>
                <FDisclosure
                  class="mt-3 text-xs text-dim"
                  summaryAttrs={{
                    class:
                      'cursor-pointer rounded py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent',
                  }}
                  v-slots={{
                    summary: () => (
                      <>
                        {t('pluginManagement.details')} · {t('plugins.tools', { count: plugin.tools.length })}
                      </>
                    ),
                  }}
                >
                  <dl class="mt-2 space-y-2">
                    <div>
                      <dt>{t('pluginManagement.state')}</dt>
                      <dd class="font-mono text-paper">{plugin.state}</dd>
                    </div>
                    <div>
                      <dt>{t('pluginManagement.nextStart')}</dt>
                      <dd class="text-paper">
                        {t(plugin.enabledOnNextStart ? 'pluginManagement.enabled' : 'pluginManagement.disabled')}
                      </dd>
                    </div>
                    {plugin.sha256 && (
                      <div>
                        <dt>{t('pluginManagement.digest')}</dt>
                        <dd class="break-all font-mono">{plugin.sha256}</dd>
                      </div>
                    )}
                    <div>
                      <dt>{t('pluginManagement.hooks')}</dt>
                      <dd class="break-all font-mono text-paper">{plugin.hooks.join(', ') || '—'}</dd>
                    </div>
                  </dl>
                  {plugin.tools.length ? (
                    <ul class="mt-3 space-y-1">
                      {plugin.tools.map((tool) => (
                        <li class="break-all font-mono text-paper" key={tool}>
                          {tool}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p class="mt-3">{t('pluginManagement.noTools')}</p>
                  )}
                </FDisclosure>
              </li>
            ))}
          </ul>
        </section>
      );
    };
  },
  { name: 'PluginsSection', inheritAttrs: false },
);
export default PluginsSection;
