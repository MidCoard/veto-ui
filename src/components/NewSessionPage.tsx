import { FAlert, FButton, FCard, FCheckbox, FInput, FSelect, FTag } from '@focess/ui';
import BusyIndicator from './BusyIndicator';
import { defineComponent, onBeforeUnmount, onMounted, shallowRef } from 'vue';
import { ApiError } from '../api/client';
import { getBackendAddress } from '../config/backend';
import { getSessionOptions, listPatterns, type SessionOptions } from '../api/endpoints';
import type { AgentPatternEntity, SystemInfo } from '../api/types';
import { useI18n, type Translate } from '../i18n/I18nContext';
import { loadSystemInfo } from '../lib/systemInfo';
import { appendRoot, recentWorkspaces, removeRoot, splitRoots } from '../lib/workspaces';
import { useSessions } from '../state/SessionContext';
import WorkspacePicker from './WorkspacePicker';

function errorText(error: unknown, t: Translate): string {
  return error instanceof ApiError
    ? error.message
    : t('error.backendUnreachable', { address: getBackendAddress() });
}

export default defineComponent(
  (props: { onCreated: () => void; onCancel: () => void }) => {
    const options = shallowRef<SessionOptions | null>(null);
    const pluginIds = shallowRef<string[]>([]);
    const patterns = shallowRef<AgentPatternEntity[] | null>(null);
    const pattern = shallowRef('');
    const name = shallowRef('');
    const roots = shallowRef('');
    const detailed = shallowRef(false);
    const systemInfo = shallowRef<SystemInfo | null>(null);
    const error = shallowRef<unknown>(null);
    const submitting = shallowRef(false);
    const browseOpen = shallowRef(false);
    const lifetime = new AbortController();

    async function load() {
      error.value = null;
      try {
        const [available, list] = await Promise.all([getSessionOptions(lifetime.signal), listPatterns()]);
        if (lifetime.signal.aborted) return;
        options.value = available;
        pluginIds.value = available.plugins.map((plugin) => plugin.id);
        patterns.value = list;
        pattern.value = list[0]?.name ?? '';
        if (available.workspaceRequired) {
          void loadSystemInfo()
            .then((info) => {
              systemInfo.value = info;
            })
            .catch(() => undefined);
        }
      } catch (reason) {
        if (!lifetime.signal.aborted) error.value = reason;
      }
    }

    onMounted(load);
    onBeforeUnmount(() => lifetime.abort());
    const addRoot = (root: string) => {
      roots.value = appendRoot(roots.value, root);
    };
    const dropRoot = (root: string) => {
      roots.value = removeRoot(roots.value, root);
    };

    return () => {
      const { sessions, create } = useSessions();
      const { t } = useI18n();
      const available = options.value;
      const recentRoots = available?.workspaceRequired ? recentWorkspaces(sessions) : [];
      const rootChips = available?.workspaceRequired ? splitRoots(roots.value) : [];
      const ready = available && pattern.value && (!available.workspaceRequired || rootChips.length > 0);
      const handleCreate = async (event: Event) => {
        event.preventDefault();
        if (submitting.value || !ready) return;
        submitting.value = true;
        error.value = null;
        try {
          await create(
            pattern.value,
            name.value.trim() || undefined,
            rootChips,
            detailed.value ? 'DETAILED' : 'BASIC',
            pluginIds.value,
          );
          if (!lifetime.signal.aborted) props.onCreated();
        } catch (reason) {
          error.value = reason;
        } finally {
          submitting.value = false;
        }
      };

      return (
        <section class="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
          <FCard class="session-sheet mx-auto w-full max-w-2xl">
            <form
              novalidate
              onSubmit={(event) => void handleCreate(event)}
              aria-label={t('rail.newSession')}
              class="space-y-5"
            >
              <header class="border-b border-rule pb-4">
                <h1 class="font-display text-lg font-semibold text-paper">{t('rail.newSession')}</h1>
                <p class="mt-1 text-xs text-dim">
                  {t(available?.workspaceRequired ? 'rail.newSessionDescription' : 'rail.chatDescription')}
                </p>
                {available?.workspaceRead && !available.workspaceWrite && (
                  <p class="mt-2 text-xs text-dim">{t('rail.readOnlyWorkspace')}</p>
                )}
                {available && !available.processExecution && (
                  <p class="mt-2 text-xs text-accent">{t('rail.noShell')}</p>
                )}
              </header>
              <div class="session-fields grid gap-4">
                <div class="space-y-1">
                  <FSelect
                    id="session-pattern"
                    label={t('rail.pattern')}
                    modelValue={pattern.value}
                    placeholder={t(
                      patterns.value !== null
                        ? 'rail.noPatterns'
                        : error.value !== null
                          ? 'rail.patternsUnavailable'
                          : 'rail.loadingPatterns',
                    )}
                    options={(patterns.value ?? []).map((candidate) => ({
                      value: candidate.name,
                      label: candidate.name + ' (' + candidate.tier + ')',
                    }))}
                    onUpdate:modelValue={(next: string) => {
                      pattern.value = next;
                    }}
                  />
                </div>

                <div class="space-y-1">
                  <label for="session-name" class="block text-xs text-dim">
                    {t('rail.name')} <span class="text-dim/70">{t('rail.optional')}</span>
                  </label>
                  <FInput
                    id="session-name"
                    modelValue={name.value}
                    onUpdate:modelValue={(value) => {
                      name.value = value;
                    }}
                    placeholder={t('rail.namePlaceholder')}
                  />
                </div>
              </div>

              {available?.workspaceRequired && (
                <div class="space-y-1">
                  <label for="session-roots" class="block text-xs text-dim">
                    {t('rail.workspaceRoots')}
                  </label>
                  <div class="session-workspace flex items-end gap-2">
                    <div class="min-w-0 flex-1">
                      <FInput
                        id="session-roots"
                        type="text"
                        modelValue={roots.value}
                        onUpdate:modelValue={(next: string) => {
                          roots.value = next;
                        }}
                        placeholder={systemInfo.value?.pathExample ?? ''}
                      />
                    </div>
                    {available.workspaceRead && (
                      <FButton
                        variant="secondary"
                        size="md"
                        onClick={() => {
                          browseOpen.value = true;
                        }}
                        class="shrink-0 whitespace-nowrap text-xs text-dim hover:text-paper hover:bg-raised border border-rule rounded-md px-3 py-2.5"
                      >
                        {t('rail.browse')}
                      </FButton>
                    )}
                  </div>
                  {rootChips.length > 0 && (
                    <div class="flex flex-wrap gap-1 pt-0.5">
                      {rootChips.map((root) => (
                        <span
                          key={root}
                          title={root}
                          class="inline-flex max-w-full items-center gap-1 font-mono text-[11px] text-dim border border-rule rounded px-1.5 py-0.5"
                        >
                          <span class="truncate">{root}</span>
                          <FButton
                            variant="ghost"
                            size="sm"
                            aria-label={t('rail.removeWorkspaceRoot', { root })}
                            onClick={() => dropRoot(root)}
                            class="shrink-0 leading-none text-dim/70 hover:text-verdict"
                          >
                            ×
                          </FButton>
                        </span>
                      ))}
                    </div>
                  )}
                  {recentRoots.length > 0 && (
                    <div class="space-y-1 pt-0.5">
                      <span class="block text-[10px] uppercase tracking-wider text-dim/70">
                        {t('rail.recentWorkspaces')}
                      </span>
                      <div class="flex flex-wrap gap-1">
                        {recentRoots.map((root) => (
                          <FButton
                            variant="secondary"
                            size="sm"
                            key={root}
                            title={root}
                            onClick={() => addRoot(root)}
                            class="recent-root max-w-full"
                          >
                            <span class="truncate">{root}</span>
                          </FButton>
                        ))}
                      </div>
                    </div>
                  )}
                  {browseOpen.value && (
                    <WorkspacePicker
                      onSelect={addRoot}
                      onClose={() => {
                        browseOpen.value = false;
                      }}
                    />
                  )}
                </div>
              )}

              <div>
                <FCheckbox
                  label={t('rail.additionalToolResultInfo')}
                  description={t('rail.additionalToolResultInfoDescription')}
                  modelValue={detailed.value}
                  onUpdate:modelValue={(next) => {
                    detailed.value = next;
                  }}
                />
              </div>

              {((!available && error.value == null) || (available && available.plugins.length > 0)) && (
                <fieldset disabled={submitting.value} class="space-y-2">
                  <legend class="mb-2 text-xs text-dim">{t('pluginManagement.sessionSelection')}</legend>
                  {!available ? (
                    <BusyIndicator label={t('pluginManagement.loading')} />
                  ) : (
                    available.plugins.map((plugin) => (
                      <div key={plugin.id} class="session-plugin">
                        <FCheckbox
                          label={plugin.name || plugin.id}
                          modelValue={pluginIds.value.includes(plugin.id)}
                          onUpdate:modelValue={(checked) => {
                            pluginIds.value = checked
                              ? [...pluginIds.value, plugin.id]
                              : pluginIds.value.filter((id) => id !== plugin.id);
                          }}
                          v-slots={{
                            description: () => (
                              <span class="flex flex-wrap items-center gap-2 text-xs text-dim">
                                <span class="break-all">{plugin.id}</span>
                                <FTag color="muted">{t('plugins.tools', { count: plugin.toolCount })}</FTag>
                              </span>
                            ),
                          }}
                        />
                      </div>
                    ))
                  )}
                </fieldset>
              )}
              {error.value != null && (
                <FAlert tone="danger">
                  {errorText(error.value, t)}
                  {!available && (
                    <FButton variant="ghost" size="sm" class="ml-2 underline" onClick={load}>
                      {t('pluginFrontend.retry')}
                    </FButton>
                  )}
                </FAlert>
              )}
              <div class="flex gap-3 border-t border-rule pt-5">
                <FButton
                  variant="primary"
                  type="submit"
                  disabled={!ready || submitting.value}
                  loading={submitting.value}
                >
                  {t(submitting.value ? 'rail.creating' : 'rail.create')}
                </FButton>
                <FButton variant="secondary" type="button" disabled={submitting.value} onClick={props.onCancel}>
                  {t('rail.cancel')}
                </FButton>
              </div>
            </form>
          </FCard>
        </section>
      );
    };
  },
  { name: 'NewSessionPage', props: ['onCreated', 'onCancel'] },
);
