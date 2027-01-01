import { FButton, FInput, FSelect } from '@focess/ui';
import { memoize, useSubscription } from '../../state/vue';
import { shallowRef, defineComponent } from 'vue';
import BusyIndicator from '../BusyIndicator';

import { ApiError } from '../../api/client';
import { createPattern, deletePattern, listPatterns } from '../../api/endpoints';
import type { AgentPatternEntity, ModelTier } from '../../api/types';
import { useI18n } from '../../i18n/I18nContext';
import type { Translate } from '../../i18n/I18nContext';

/**
 * PatternsTab — agent pattern list with inline create and two-step delete.
 * API errors render inline and list failures can be retried.
 */

const TIERS: ModelTier[] = ['TOP', 'MID', 'LOW', 'LOCAL'];

function errorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError) return error.message;
  return t('error.backendUnreachable');
}

const tierBadge: Record<ModelTier, string> = {
  TOP: 'text-accent border-accent/40',
  MID: 'text-paper/80 border-rule',
  LOW: 'text-dim border-rule',
  LOCAL: 'text-dim/70 border-rule',
};

const PatternsTab = defineComponent(
  () => {
    const patternsState = shallowRef<AgentPatternEntity[] | null>(null);
    const listErrorState = shallowRef<string | null>(null);
    const formOpenState = shallowRef(false);
    const nameState = shallowRef('');
    const tierState = shallowRef<ModelTier>('MID');
    const formErrorState = shallowRef<string | null>(null);
    const submittingState = shallowRef(false);
    const confirmingDeleteState = shallowRef<string | null>(null);
    const deletingState = shallowRef(false);
    const deleteErrorState = shallowRef<string | null>(null);
    const cacheLoad = memoize();
    const loadPatterns = useSubscription();
    return () => {
      const { t } = useI18n();
      const patterns = patternsState.value;
      const listError = listErrorState.value;

      const formOpen = formOpenState.value;
      const name = nameState.value;
      const tier = tierState.value;
      const formError = formErrorState.value;
      const submitting = submittingState.value;

      const confirmingDelete = confirmingDeleteState.value;
      const deleteError = deleteErrorState.value;
      const deleting = deletingState.value;
      const nameCounts = new Map<string, number>();
      for (const pattern of patterns ?? []) {
        nameCounts.set(pattern.name, (nameCounts.get(pattern.name) ?? 0) + 1);
      }

      const load = cacheLoad(
        () => async (): Promise<void> => {
          try {
            listErrorState.value = null;
            patternsState.value = await listPatterns();
          } catch (error) {
            listErrorState.value = errorText(error, t);
          }
        },
        [t],
      );

      loadPatterns(() => {
        void load();
      }, [load]);

      const handleCreate = async (event: Event): Promise<void> => {
        event.preventDefault();
        const trimmed = name.trim();
        if (trimmed === '' || submittingState.value || deletingState.value) return;
        submittingState.value = true;
        formErrorState.value = null;
        try {
          await createPattern(trimmed, tier);
          nameState.value = '';
          formOpenState.value = false;
          await load();
        } catch (error) {
          formErrorState.value = errorText(error, t);
        } finally {
          submittingState.value = false;
        }
      };

      const handleDelete = async (patternName: string): Promise<void> => {
        if (deletingState.value || submittingState.value) return;
        deletingState.value = true;
        deleteErrorState.value = null;
        try {
          await deletePattern(patternName);
          confirmingDeleteState.value = null;
          await load();
        } catch (error) {
          deleteErrorState.value = errorText(error, t);
          confirmingDeleteState.value = null;
        } finally {
          deletingState.value = false;
        }
      };

      return (
        <div class="p-3 space-y-3">
          <FButton
            variant="secondary"
            size="sm"
            aria-expanded={formOpen}
            disabled={submitting}
            onClick={() => (formOpenState.value = !formOpenState.value)}
            class="w-full text-xs text-accent hover:bg-accent/10 border border-rule rounded-md px-2 py-1.5"
          >
            {formOpen ? t('patterns.closeForm') : t('patterns.new')}
          </FButton>

          {formOpen && (
            <form
              novalidate
              onSubmit={(event) => void handleCreate(event)}
              class="space-y-2 bg-raised/40 border border-rule rounded-lg p-2.5"
            >
              <FInput
                type="text"
                name="pattern-name"
                autocomplete="off"
                label={t('patterns.namePlaceholder')}
                disabled={submitting}
                modelValue={name}
                onUpdate:modelValue={(next: string) => (nameState.value = next)}
              />
              <FSelect
                label={t('patterns.tierAria')}
                disabled={submitting}
                modelValue={tier}
                options={TIERS.map((value) => ({ label: value, value }))}
                onUpdate:modelValue={(next: string) => {
                  tierState.value = next as ModelTier;
                }}
              />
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
                disabled={submitting || deleting || name.trim() === ''}
                class="w-full bg-accent text-onaccent text-sm font-medium rounded-md px-3 py-1.5 hover:bg-accent/85 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {submitting ? <BusyIndicator label={t('patterns.creating')} /> : t('patterns.create')}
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
              <FButton variant="secondary" size="sm" disabled={submitting || deleting} onClick={() => void load()}>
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

          {listError === null && patterns === null && (
            <p class="text-sm text-dim">
              <BusyIndicator label={t('patterns.loading')} />
            </p>
          )}
          {listError === null && patterns?.length === 0 && <p class="text-sm text-dim">{t('patterns.empty')}</p>}
          {patterns && patterns.length > 0 && (
            <ul class="divide-y divide-rule/60 border border-rule rounded-lg">
              {patterns.map((pattern) => {
                const duplicated = (nameCounts.get(pattern.name) ?? 0) > 1;
                return (
                  <li key={pattern.id} class="px-2.5 py-2">
                    <div class="flex items-center justify-between gap-2">
                      <span class="min-w-0 text-sm text-paper break-all" translate="no">
                        {pattern.name}
                        {duplicated && (
                          <span class="font-mono text-[10px] text-dim/70"> #{pattern.id.slice(0, 8)}</span>
                        )}
                      </span>
                      <span
                        class={`font-mono text-[10px] uppercase tracking-wider border rounded px-1.5 py-0.5 ${tierBadge[pattern.tier] ?? 'text-dim border-rule'}`}
                      >
                        {pattern.tier}
                      </span>
                    </div>
                    <div class="mt-1 flex items-center justify-between gap-2">
                      <span class="min-w-0 font-mono text-[11px] text-dim break-all" translate="no">
                        {pattern.provider}/{pattern.model}
                      </span>
                      <FButton
                        variant="ghost"
                        size="sm"
                        aria-label={t('patterns.deleteAria', { name: pattern.name })}
                        aria-expanded={confirmingDelete === pattern.id}
                        disabled={deleting || submitting}
                        onClick={() => (confirmingDeleteState.value = pattern.id)}
                        class="text-dim/70 hover:text-verdict p-0.5 shrink-0"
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
                    {confirmingDelete === pattern.id && (
                      <div class="mt-2 flex flex-wrap items-center gap-2">
                        <span class="text-xs text-dim flex-1">{t('patterns.deleteConfirm')}</span>
                        <FButton
                          variant="ghost"
                          size="sm"
                          disabled={deleting || submitting}
                          loading={deleting}
                          onClick={() => void handleDelete(pattern.name)}
                          class="text-xs text-verdict border border-verdict/50 rounded-md px-2 py-0.5 hover:bg-verdict/10"
                        >
                          {t('patterns.delete')}
                        </FButton>
                        <FButton
                          variant="ghost"
                          size="sm"
                          disabled={deleting}
                          onClick={() => (confirmingDeleteState.value = null)}
                          class="text-xs text-dim hover:text-paper hover:bg-raised rounded-md px-2 py-0.5"
                        >
                          {t('patterns.keep')}
                        </FButton>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      );
    };
  },
  { name: 'PatternsTab', inheritAttrs: false },
);

export default PatternsTab;
