import { FButton, FInput } from '@focess/ui';
import { memoize, useSubscription } from '../../state/vue';
import { ref, shallowRef, defineComponent } from 'vue';
import BusyIndicator from '../BusyIndicator';

import { ApiError } from '../../api/client';
import { deleteVaultNote, getVaultNote, listVaultNotes, putVaultNote } from '../../api/endpoints';
import { useI18n } from '../../i18n/I18nContext';
import type { Translate } from '../../i18n/I18nContext';

/**
 * CredentialsSection — vault note titles with create + two-step delete +
 * per-row value reveal (fetched on first toggle; hide returns to the mask).
 * Values are sensitive: they are never listed, only fetched on demand.
 */
function errorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError) return error.message;
  return t('error.backendUnreachable');
}

const EyeIcon = ({ open }: { open: boolean }) =>
  open ? (
    <svg aria-hidden="true" class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width={2}
        d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"
      />
    </svg>
  ) : (
    <svg aria-hidden="true" class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width={2}
        d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
      />
    </svg>
  );

const CredentialsSection = defineComponent(
  () => {
    const titlesState = shallowRef<string[] | null>(null);
    const listErrorState = shallowRef<string | null>(null);
    const formOpenState = shallowRef(false);
    const titleState = shallowRef('');
    const valueState = shallowRef('');
    const showValueState = shallowRef(false);
    const formErrorState = shallowRef<string | null>(null);
    const savingState = shallowRef(false);
    const confirmingDeleteState = shallowRef<string | null>(null);
    const deleteErrorState = shallowRef<string | null>(null);
    const revealedState = ref(new Map<string, string>());
    const revealErrorsState = ref(new Map<string, string>());
    const revealing = ref(new Set<string>());
    const deletingState = shallowRef<string | null>(null);
    const cacheLoad = memoize();
    const loadCredentials = useSubscription();
    return () => {
      const { t } = useI18n();
      const titles = titlesState.value;
      const listError = listErrorState.value;

      const formOpen = formOpenState.value;
      const title = titleState.value;
      const value = valueState.value;
      const showValue = showValueState.value;
      const formError = formErrorState.value;
      const saving = savingState.value;

      const confirmingDelete = confirmingDeleteState.value;
      const deleteError = deleteErrorState.value;

      const deleting = deletingState.value;
      const revealed = revealedState.value;
      const revealErrors = revealErrorsState.value;

      const load = cacheLoad(
        () => async (): Promise<void> => {
          try {
            listErrorState.value = null;
            titlesState.value = await listVaultNotes();
          } catch (error) {
            listErrorState.value = errorText(error, t);
          }
        },
        [t],
      );

      loadCredentials(() => {
        void load();
      }, [load]);

      const handleSave = async (event: Event): Promise<void> => {
        event.preventDefault();
        const trimmedTitle = title.trim();
        if (
          trimmedTitle === '' ||
          value === '' ||
          savingState.value ||
          deletingState.value !== null ||
          revealing.value.size
        )
          return;
        savingState.value = true;
        formErrorState.value = null;
        try {
          await putVaultNote(trimmedTitle, value);
          revealed.delete(trimmedTitle);
          revealErrors.delete(trimmedTitle);
          titleState.value = '';
          valueState.value = '';
          showValueState.value = false;
          formOpenState.value = false;
          await load();
        } catch (error) {
          formErrorState.value = errorText(error, t);
        } finally {
          savingState.value = false;
        }
      };

      const handleDelete = async (noteTitle: string): Promise<void> => {
        if (deletingState.value !== null || savingState.value || revealing.value.has(noteTitle)) return;
        deletingState.value = noteTitle;
        deleteErrorState.value = null;
        try {
          await deleteVaultNote(noteTitle);
          confirmingDeleteState.value = null;
          revealed.delete(noteTitle);
          revealErrors.delete(noteTitle);
          await load();
        } catch (error) {
          deleteErrorState.value = errorText(error, t);
          confirmingDeleteState.value = null;
        } finally {
          deletingState.value = null;
        }
      };

      const toggleReveal = async (noteTitle: string): Promise<void> => {
        if (deletingState.value === noteTitle || savingState.value || revealing.value.has(noteTitle)) return;
        if (revealed.delete(noteTitle)) return;
        revealing.value.add(noteTitle);
        revealErrors.delete(noteTitle);
        try {
          const note = await getVaultNote(noteTitle);
          revealed.set(noteTitle, note.value);
        } catch (error) {
          revealErrors.set(noteTitle, errorText(error, t));
        } finally {
          revealing.value.delete(noteTitle);
        }
      };

      return (
        <div class="space-y-3">
          <p class="text-xs text-dim">{t('vault.hint')}</p>

          <FButton
            variant="secondary"
            size="sm"
            aria-expanded={formOpen}
            disabled={saving}
            onClick={() => (formOpenState.value = !formOpenState.value)}
            class="text-xs text-accent hover:bg-accent/10 border border-rule rounded-md px-2 py-1.5"
          >
            {formOpen ? t('vault.closeForm') : t('vault.new')}
          </FButton>

          {formOpen && (
            <form
              novalidate
              onSubmit={(event) => void handleSave(event)}
              class="space-y-2 bg-raised/40 border border-rule rounded-lg p-2.5"
            >
              <FInput
                type="text"
                name="credential-title"
                autocomplete="off"
                label={t('vault.titlePlaceholder')}
                disabled={saving}
                modelValue={title}
                onUpdate:modelValue={(next: string) => (titleState.value = next)}
              />
              <div class="flex items-end gap-2">
                <div class="min-w-0 flex-1">
                  <FInput
                    type={showValue ? 'text' : 'password'}
                    modelValue={value}
                    onUpdate:modelValue={(next: string) => (valueState.value = next)}
                    label={t('vault.valuePlaceholder')}
                    name="credential-value"
                    disabled={saving}
                    autocomplete="new-password"
                  />
                </div>
                <FButton
                  variant="secondary"
                  size="sm"
                  onClick={() => (showValueState.value = !showValueState.value)}
                  class="text-xs text-dim hover:text-paper hover:bg-raised border border-rule rounded-md px-2 py-1.5 shrink-0"
                >
                  {showValue ? t('vault.hide') : t('vault.show')}
                </FButton>
              </div>
              {formError !== null && (
                <p
                  role="alert"
                  class="text-xs text-verdict border border-verdict/40 rounded-md px-2 py-1.5 break-words"
                >
                  {formError}
                </p>
              )}
              <FButton
                variant="primary"
                size="sm"
                type="submit"
                disabled={
                  saving || deleting !== null || revealing.value.size > 0 || title.trim() === '' || value === ''
                }
                class="bg-accent text-onaccent text-sm font-medium rounded-md px-3 py-1.5 hover:bg-accent/85 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? <BusyIndicator label={t('vault.saving')} /> : t('vault.save')}
              </FButton>
            </form>
          )}

          {listError !== null && (
            <div class="space-y-2">
              <p
                role="alert"
                class="text-xs text-verdict border border-verdict/40 rounded-md px-2 py-1.5 break-words"
              >
                {listError}
              </p>
              <FButton
                variant="secondary"
                size="sm"
                disabled={saving || deleting !== null}
                onClick={() => void load()}
              >
                {t('common.retry')}
              </FButton>
            </div>
          )}
          {deleteError !== null && (
            <p
              role="alert"
              class="text-xs text-verdict border border-verdict/40 rounded-md px-2 py-1.5 break-words"
            >
              {deleteError}
            </p>
          )}

          {listError === null && titles === null && (
            <p class="text-sm text-dim">
              <BusyIndicator label={t('vault.loading')} />
            </p>
          )}
          {listError === null && titles?.length === 0 && <p class="text-sm text-dim">{t('vault.empty')}</p>}
          {titles && titles.length > 0 && (
            <ul class="divide-y divide-rule/60 border border-rule rounded-lg">
              {titles.map((noteTitle) => (
                <li key={noteTitle} class="px-2.5 py-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="min-w-0 font-mono text-sm text-paper break-all" translate="no">
                      {noteTitle}
                    </span>
                    <div class="flex items-center gap-1 shrink-0">
                      <FButton
                        variant="ghost"
                        size="sm"
                        aria-label={t(revealed.has(noteTitle) ? 'vault.hideAria' : 'vault.showAria', {
                          name: noteTitle,
                        })}
                        title={revealed.has(noteTitle) ? t('vault.hide') : t('vault.show')}
                        disabled={revealing.value.has(noteTitle) || deleting === noteTitle || saving}
                        aria-busy={revealing.value.has(noteTitle)}
                        onClick={() => void toggleReveal(noteTitle)}
                        class="text-dim/70 hover:text-paper p-0.5"
                      >
                        <EyeIcon open={revealed.has(noteTitle)} />
                      </FButton>
                      <FButton
                        variant="ghost"
                        size="sm"
                        aria-label={t('vault.deleteAria', { name: noteTitle })}
                        aria-expanded={confirmingDelete === noteTitle}
                        disabled={deleting !== null || saving || revealing.value.has(noteTitle)}
                        onClick={() => (confirmingDeleteState.value = noteTitle)}
                        class="text-dim/70 hover:text-verdict p-0.5"
                      >
                        <svg
                          aria-hidden="true"
                          class="w-3.5 h-3.5"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width={2}
                            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3M4 7h16"
                          />
                        </svg>
                      </FButton>
                    </div>
                  </div>
                  <div class="mt-0.5 font-mono text-xs text-dim break-all select-all">
                    {revealed.get(noteTitle) ?? '••••••'}
                  </div>
                  {revealErrors.has(noteTitle) && (
                    <p role="alert" class="mt-1 text-xs text-verdict break-words">
                      {revealErrors.get(noteTitle)}
                    </p>
                  )}
                  {confirmingDelete === noteTitle && (
                    <div class="mt-2 flex flex-wrap items-center gap-2">
                      <span class="text-xs text-dim flex-1">{t('vault.deleteConfirm')}</span>
                      <FButton
                        variant="ghost"
                        size="sm"
                        disabled={deleting !== null || saving || revealing.value.has(noteTitle)}
                        loading={deleting === noteTitle}
                        onClick={() => void handleDelete(noteTitle)}
                        class="text-xs text-verdict border border-verdict/50 rounded-md px-2 py-0.5 hover:bg-verdict/10"
                      >
                        {t('vault.delete')}
                      </FButton>
                      <FButton
                        variant="ghost"
                        size="sm"
                        disabled={deleting !== null}
                        onClick={() => (confirmingDeleteState.value = null)}
                        class="text-xs text-dim hover:text-paper hover:bg-raised rounded-md px-2 py-0.5"
                      >
                        {t('vault.keep')}
                      </FButton>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    };
  },
  { name: 'CredentialsSection', inheritAttrs: false },
);

export default CredentialsSection;
