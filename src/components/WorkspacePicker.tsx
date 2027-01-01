import { FButton, FInput } from '@focess/ui';
import { useSubscription } from '../state/vue';
import { shallowRef, defineComponent } from 'vue';
import BusyIndicator from './BusyIndicator';

import { ApiError } from '../api/client';
import { getBackendAddress } from '../config/backend';
import { browseFs, createFsDirectory } from '../api/endpoints';
import type { FsBrowseResponse } from '../api/types';
import { useI18n, type Translate } from '../i18n/I18nContext';
import Modal from './Modal';

function errorText(error: unknown, t: Translate, operation: 'browse' | 'create'): string {
  if (!(error instanceof ApiError)) return t('error.backendUnreachable', { address: getBackendAddress() });
  if (error.status >= 500) return t(operation === 'browse' ? 'rail.browseFailed' : 'rail.createUnconfirmed');
  return error.message;
}

const WorkspacePicker = defineComponent(
  (props: { onSelect: (path: string) => void; onClose: () => void }) => {
    const browseState = shallowRef<FsBrowseResponse | null>(null);
    const browseLoadingState = shallowRef(false);
    const browseErrorState = shallowRef<string | null>(null);
    const newFolderOpenState = shallowRef(false);
    const folderNameState = shallowRef('');
    const creatingState = shallowRef(false);
    const createErrorState = shallowRef<string | null>(null);
    let requestVersion = 0;
    let requestedPath: string | undefined;
    let createPending = false;
    const nameInput = shallowRef<InstanceType<typeof FInput> | null>(null);
    let mounted = true;
    const focusName = useSubscription();
    const loadDirectory = useSubscription();
    return () => {
      const { onSelect, onClose } = props;

      const { t } = useI18n();
      const browse = browseState.value;
      const browseLoading = browseLoadingState.value;
      const browseError = browseErrorState.value;

      const newFolderOpen = newFolderOpenState.value;
      const folderName = folderNameState.value;
      const creating = creatingState.value;
      const createError = createErrorState.value;

      focusName(() => {
        if (newFolderOpen) nameInput.value?.focus();
      }, [newFolderOpen]);

      const createFolder = async () => {
        if (createPending || !browse?.path || !browse.canCreate) return;
        const name = folderName.trim();
        if (!name || /[\\/<>:"|?*\x00-\x1f]/.test(name) || name === '.' || name === '..' || name.endsWith('.')) {
          createErrorState.value = t('rail.folderInvalid');
          return;
        }
        const parent = browse.path;
        createPending = true;
        creatingState.value = true;
        createErrorState.value = null;
        try {
          const created = await createFsDirectory(parent, name);
          if (!mounted) return;
          newFolderOpenState.value = false;
          folderNameState.value = '';
          if (!created.expandable) {
            onSelect(created.path);
            onClose();
          } else {
            await loadBrowse(created.path);
          }
        } catch (error) {
          if (mounted) createErrorState.value = errorText(error, t, 'create');
        } finally {
          createPending = false;
          if (mounted) creatingState.value = false;
        }
      };

      const loadBrowse = async (path?: string): Promise<void> => {
        const version = ++requestVersion;
        requestedPath = path;
        browseLoadingState.value = true;
        newFolderOpenState.value = false;
        createErrorState.value = null;
        browseErrorState.value = null;
        try {
          const result = await browseFs(path);
          if (version === requestVersion && mounted) browseState.value = result;
        } catch (error) {
          if (version === requestVersion && mounted) browseErrorState.value = errorText(error, t, 'browse');
        } finally {
          if (version === requestVersion && mounted) browseLoadingState.value = false;
        }
      };

      loadDirectory(() => {
        mounted = true;
        void loadBrowse();
        return () => {
          mounted = false;
          requestVersion++;
        };
      }, []);

      return (
        <Modal title={t('rail.workspaceRoots')} closeLabel={t('rail.cancel')} onClose={onClose}>
          <div class="p-4 space-y-3">
            <div class="flex flex-wrap items-center gap-2">
              <FButton
                variant="secondary"
                size="md"
                disabled={
                  creating || browseLoading || browse === null || (browse.path == null && browse.parent == null)
                }
                onClick={() =>
                  void loadBrowse(
                    browse !== null && browse.path != null ? (browse.parent ?? undefined) : undefined,
                  )
                }
                class="text-xs text-dim hover:text-paper hover:bg-panel border border-rule rounded-md px-3 py-2 disabled:opacity-40"
              >
                {t('rail.browseUp')}
              </FButton>
              <span class="min-w-0 flex-1 font-mono text-[11px] text-dim truncate" title={browse?.path ?? ''}>
                {browse === null || browse.path == null ? t('rail.browseDrives') : browse.path}
              </span>
              <FButton
                variant="secondary"
                size="sm"
                aria-expanded={newFolderOpen}
                disabled={creating || browseLoading || browseError !== null || !browse?.path || !browse.canCreate}
                onClick={() => {
                  newFolderOpenState.value = !newFolderOpenState.value;
                  createErrorState.value = null;
                }}
                class="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs text-paper hover:bg-raised disabled:opacity-40"
              >
                <svg
                  aria-hidden="true"
                  class="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                >
                  <path d="M3 7V5h6l2 2h10v13H3zM12 11v6M9 14h6" />
                </svg>
                {t('rail.newFolder')}
              </FButton>
              <FButton
                variant="secondary"
                size="md"
                disabled={
                  creating ||
                  browseLoading ||
                  browseError !== null ||
                  browse === null ||
                  browse.path == null ||
                  !browse.selectable
                }
                onClick={() => {
                  if (browse !== null && browse.path != null && browse.selectable) {
                    onSelect(browse.path);
                    onClose();
                  }
                }}
                class="text-xs text-accent hover:bg-accent/10 border border-accent/40 rounded-md px-3 py-2 disabled:opacity-40"
              >
                {t('rail.browseUse')}
              </FButton>
            </div>
            {newFolderOpen && (
              <div
                role="group"
                aria-label={t('rail.newFolder')}
                class="space-y-3 rounded-xl border border-rule bg-ink/30 p-3"
              >
                <label for="workspace-folder-name" class="block text-xs text-dim">
                  {t('rail.folderName')}
                </label>
                <div class="flex items-center gap-2">
                  <div class="min-w-0 flex-1">
                    <FInput
                      ref={nameInput}
                      id="workspace-folder-name"

                      modelValue={folderName}
                      maxlength={255}
                      disabled={creating}
                      aria-invalid={createError !== null}
                      aria-describedby={
                        createError ? 'workspace-folder-error workspace-folder-hint' : 'workspace-folder-hint'
                      }
                      onUpdate:modelValue={(next: string) => {
                        folderNameState.value = next;
                        createErrorState.value = null;
                      }}
                      onKeydown={(event: KeyboardEvent) => {
                        if (event.key === 'Enter' && !event.isComposing) {
                          event.preventDefault();
                          event.stopPropagation();
                          void createFolder();
                        }
                      }}
                    />
                  </div>
                  <FButton
                    variant="ghost"
                    size="sm"
                    disabled={creating || !folderName.trim()}
                    onClick={() => void createFolder()}
                    class="shrink-0 rounded-lg bg-paper px-3 py-2.5 text-xs font-medium text-ink disabled:opacity-40"
                  >
                    {creating ? (
                      <BusyIndicator label={t('rail.folderCreating')} icon={false} />
                    ) : (
                      t('rail.folderCreate')
                    )}
                  </FButton>
                </div>
                {createError && (
                  <p id="workspace-folder-error" role="alert" class="text-xs text-verdict">
                    {createError}
                  </p>
                )}
                <p id="workspace-folder-hint" class="text-xs text-dim">
                  {t('rail.folderHint')}
                </p>
              </div>
            )}
            {browseLoading ? (
              <p class="text-xs text-dim px-1 py-1">
                <BusyIndicator label={t('rail.browseLoading')} />
              </p>
            ) : browseError !== null ? (
              <div class="flex flex-wrap items-center gap-2 px-1 py-1">
                <p role="alert" class="min-w-0 text-xs text-verdict break-words">
                  {browseError}
                </p>
                <FButton variant="secondary" size="sm" onClick={() => void loadBrowse(requestedPath)}>
                  {t('common.retry')}
                </FButton>
              </div>
            ) : browse !== null && browse.entries.length === 0 ? (
              <p class="text-xs text-dim px-1 py-1">{t('rail.browseEmpty')}</p>
            ) : (
              <ul class="max-h-[50dvh] overflow-y-auto space-y-0.5">
                {browse?.entries.map((entry) => (
                  <li key={entry.path}>
                    <FButton
                      variant="ghost"
                      size="sm"
                      disabled={creating || (!entry.expandable && !entry.selectable)}
                      onClick={() => {
                        if (entry.expandable) void loadBrowse(entry.path);
                        else if (entry.selectable) {
                          onSelect(entry.path);
                          onClose();
                        }
                      }}
                      class="w-full text-left text-xs text-paper/80 enabled:hover:text-paper enabled:hover:bg-raised rounded-md px-3 py-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
                      title={entry.path}
                    >
                      <span class="block font-mono break-all">{entry.name}</span>
                      {entry.declared && (
                        <span class="block text-[11px] text-dim">
                          {t(
                            !entry.selectable && !entry.expandable
                              ? 'rail.workspaceClaimedUnavailable'
                              : 'rail.workspaceClaimed',
                          )}
                        </span>
                      )}
                      {!entry.declared && !entry.selectable && !entry.expandable && (
                        <span class="block text-[11px] text-dim">{t('rail.workspaceUnavailable')}</span>
                      )}
                      {!entry.expandable && entry.selectable && (
                        <span class="block text-[11px] text-accent">{t('rail.workspaceSelect')}</span>
                      )}
                    </FButton>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Modal>
      );
    };
  },
  { name: 'WorkspacePicker', props: ['onSelect', 'onClose'], inheritAttrs: false },
);
export default WorkspacePicker;
