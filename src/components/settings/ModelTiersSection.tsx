import { FAlert, FButton, FCard, FCombobox, FInput, FSelect, FTag } from '@focess/ui';
import { memoize, useSubscription } from '../../state/vue';
import { shallowRef, defineComponent } from 'vue';
import BusyIndicator from '../BusyIndicator';

import { ApiError } from '../../api/client';
import {
  activateModelTierProfile,
  createModelTierProfile,
  deleteModelTierProfile,
  getTierBindings,
  listModelTierProfiles,
  listVaultNotes,
  putTierBinding,
} from '../../api/endpoints';
import type { ModelTier, ModelTierProfile } from '../../api/types';
import { useI18n } from '../../i18n/I18nContext';
import type { Translate } from '../../i18n/I18nContext';
import {
  dirtyFields,
  formsFromBindings,
  PROVIDERS,
  TIERS,
  type TierBindingForm,
  type TierBindingForms,
} from '../../lib/modelTiers';

/**
 * ModelTiersSection — profile list (select / create / activate / two-step
 * delete) plus the selected profile's binding editor: one card per tier
 * (TOP/MID/LOW/LOCAL), sparse backend rows merged onto empty forms, saving
 * PUTs only the dirty fields. Field-level 400 messages render inline.
 */
function errorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError) return error.message;
  return t('error.backendUnreachable');
}

const ModelTiersSection = defineComponent(
  () => {
    const profilesState = shallowRef<ModelTierProfile[] | null>(null);
    const listErrorState = shallowRef<string | null>(null);
    const selectedState = shallowRef<string | null>(null);
    const formOpenState = shallowRef(false);
    const newNameState = shallowRef('');
    const formErrorState = shallowRef<string | null>(null);
    const creatingState = shallowRef(false);
    const confirmingDeleteState = shallowRef<string | null>(null);
    const profileActionErrorState = shallowRef<string | null>(null);
    const activatingState = shallowRef(false);
    const initialState = shallowRef<TierBindingForms | null>(null);
    const formsState = shallowRef<TierBindingForms | null>(null);
    const bindingsAttempt = shallowRef(0);
    const bindingsErrorState = shallowRef<string | null>(null);
    const savingTierState = shallowRef<ModelTier | null>(null);
    const savedTierState = shallowRef<ModelTier | null>(null);
    const tierErrorsState = shallowRef<Partial<Record<ModelTier, string>>>({});
    const credTitlesState = shallowRef<string[]>([]);
    const setCredTitles = (value: typeof credTitlesState.value) => {
      credTitlesState.value = value;
    };
    const cacheLoadProfiles = memoize();
    const refreshProfiles = useSubscription();
    const deletingState = shallowRef(false);
    const refreshBindings = useSubscription();
    return () => {
      const { t } = useI18n();

      const profiles = profilesState.value;
      const listError = listErrorState.value;
      const selected = selectedState.value;

      const formOpen = formOpenState.value;
      const newName = newNameState.value;
      const formError = formErrorState.value;
      const creating = creatingState.value;

      const confirmingDelete = confirmingDeleteState.value;
      const profileActionError = profileActionErrorState.value;
      const activating = activatingState.value;

      const initial = initialState.value;
      const forms = formsState.value;
      const bindingsError = bindingsErrorState.value;
      const savingTier = savingTierState.value;
      const savedTier = savedTierState.value;
      const tierErrors = tierErrorsState.value;

      const credTitles = credTitlesState.value;

      const loadProfiles = cacheLoadProfiles(
        () => async (): Promise<void> => {
          try {
            listErrorState.value = null;
            const list = await listModelTierProfiles();
            profilesState.value = list;
            if (!list.some((profile) => profile.name === selectedState.value)) {
              selectedState.value = (list.find((profile) => profile.active) ?? list[0])?.name ?? null;
            }
          } catch (error) {
            listErrorState.value = errorText(error, t);
          }
        },
        [t],
      );

      refreshProfiles(() => {
        void loadProfiles();
        void listVaultNotes()
          .then(setCredTitles)
          .catch(() => undefined);
      }, [loadProfiles]);

      refreshBindings(() => {
        initialState.value = null;
        formsState.value = null;
        tierErrorsState.value = {};
        savedTierState.value = null;
        bindingsErrorState.value = null;
        if (selected === null) return;
        let cancelled = false;
        void getTierBindings(selected)
          .then((rows) => {
            if (cancelled || selectedState.value !== selected) return;
            const merged = formsFromBindings(rows);
            initialState.value = merged;
            formsState.value = merged;
          })
          .catch((error) => {
            if (!cancelled && selectedState.value === selected) bindingsErrorState.value = errorText(error, t);
          });
        return () => {
          cancelled = true;
        };
      }, [selected, bindingsAttempt.value]);

      const isBusy = () =>
        creatingState.value || activatingState.value || deletingState.value || savingTierState.value !== null;
      const busy = isBusy();
      const selectProfile = (name: string | null) => {
        if (name === selectedState.value) return;
        confirmingDeleteState.value = null;
        profileActionErrorState.value = null;
        formsState.value = null;
        selectedState.value = name;
      };

      const handleCreate = async (event: Event): Promise<void> => {
        event.preventDefault();
        const trimmed = newName.trim();
        if (trimmed === '' || isBusy()) return;
        creatingState.value = true;
        formErrorState.value = null;
        try {
          await createModelTierProfile(trimmed);
          newNameState.value = '';
          formOpenState.value = false;
          selectProfile(trimmed);
          await loadProfiles();
        } catch (error) {
          formErrorState.value = errorText(error, t);
        } finally {
          creatingState.value = false;
        }
      };

      const handleActivate = async (name: string): Promise<void> => {
        if (isBusy()) return;
        activatingState.value = true;
        profileActionErrorState.value = null;
        try {
          await activateModelTierProfile(name);
          await loadProfiles();
        } catch (error) {
          profileActionErrorState.value = errorText(error, t);
        } finally {
          activatingState.value = false;
        }
      };

      const handleDelete = async (name: string): Promise<void> => {
        if (isBusy() || confirmingDeleteState.value !== name) return;
        deletingState.value = true;
        profileActionErrorState.value = null;
        try {
          await deleteModelTierProfile(name);
          confirmingDeleteState.value = null;
          selectProfile(null);
          await loadProfiles();
        } catch (error) {
          profileActionErrorState.value = errorText(error, t);
          confirmingDeleteState.value = null;
        } finally {
          deletingState.value = false;
        }
      };

      const setField = (tier: ModelTier, field: keyof TierBindingForm, value: string): void => {
        formsState.value =
          formsState.value === null
            ? formsState.value
            : { ...formsState.value, [tier]: { ...formsState.value[tier], [field]: value } };
        savedTierState.value = savedTierState.value === tier ? null : savedTierState.value;
      };

      const handleSaveTier = async (tier: ModelTier): Promise<void> => {
        if (selected === null || initial === null || forms === null || isBusy()) return;
        const body = dirtyFields(initial[tier], forms[tier]);
        if (Object.keys(body).length === 0) return;
        savingTierState.value = tier;
        tierErrorsState.value = { ...tierErrorsState.value, [tier]: undefined };
        try {
          await putTierBinding(selected, tier, body);
          // Only the submitted snapshot is clean. Other drafts may have changed during the PUT.
          if (selectedState.value !== selected) return;
          initialState.value = { ...initial, [tier]: forms[tier] };
          savedTierState.value = tier;
        } catch (error) {
          // 400s carry "field: reason" — render inline on the tier card.
          tierErrorsState.value = {
            ...tierErrorsState.value,
            [tier]: errorText(error, t),
          };
        } finally {
          savingTierState.value = null;
        }
      };

      const selectedProfile = profiles?.find((profile) => profile.name === selected);
      const profileOptions =
        profiles?.map(({ name, active }) => ({
          value: name,
          label: active ? name + ' · ' + t('tiers.active') : name,
        })) ?? [];

      return (
        <div class="tier-editor">
          <FCard class="tier-profiles">
            <div class="tier-toolbar">
              {profiles === null ? (
                listError ? null : (
                  <BusyIndicator label={t('tiers.loading')} />
                )
              ) : selectedProfile ? (
                <FSelect
                  id="tier-profile"
                  label={t('tiers.profile')}
                  modelValue={selectedProfile.name}
                  options={profileOptions}
                  disabled={busy}
                  onUpdate:modelValue={selectProfile}
                  v-slots={{
                    value: () => (
                      <span class="flex items-center gap-2">
                        <span class="min-w-0 truncate" translate="no">
                          {selectedProfile.name}
                        </span>
                        {selectedProfile.active && <FTag color="success">{t('tiers.active')}</FTag>}
                      </span>
                    ),
                  }}
                />
              ) : (
                !listError && <span class="text-sm text-dim">{t('tiers.empty')}</span>
              )}
              <div class="tier-actions">
                {!formOpen && confirmingDelete === null && (
                  <FButton
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      formErrorState.value = null;
                      profileActionErrorState.value = null;
                      formOpenState.value = true;
                    }}
                  >
                    {t('tiers.new')}
                  </FButton>
                )}
                {selectedProfile && !formOpen && confirmingDelete === null && (
                  <>
                    {!selectedProfile.active && (
                      <FButton
                        variant="primary"
                        size="sm"
                        disabled={busy}
                        loading={activating}
                        onClick={() => void handleActivate(selectedProfile.name)}
                      >
                        {t('tiers.activate')}
                      </FButton>
                    )}
                    <FButton
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      aria-label={t('tiers.deleteAria', { name: selectedProfile.name })}
                      onClick={() => {
                        confirmingDeleteState.value = selectedProfile.name;
                      }}
                    >
                      {t('tiers.delete')}
                    </FButton>
                  </>
                )}
              </div>
            </div>
            {confirmingDelete && (
              <div class="tier-actions border-t border-rule pt-3">
                <span class="flex-1 break-words text-sm">
                  {t('tiers.deleteConfirm', { name: confirmingDelete })}
                </span>
                <FButton
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => (confirmingDeleteState.value = null)}
                >
                  {t('tiers.keep')}
                </FButton>
                <FButton
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  loading={deletingState.value}
                  onClick={() => void handleDelete(confirmingDelete)}
                >
                  {t('tiers.delete')}
                </FButton>
              </div>
            )}
            {formOpen && (
              <form
                novalidate
                onSubmit={(event) => void handleCreate(event)}
                class="tier-toolbar border-t border-rule pt-3"
              >
                <FInput
                  id="tier-new-profile"
                  name="tier-profile-name"
                  autocomplete="off"
                  label={t('tiers.namePlaceholder')}
                  modelValue={newName}
                  disabled={creating}
                  onUpdate:modelValue={(name: string) => (newNameState.value = name)}
                />
                <div class="tier-actions">
                  <FButton
                    variant="ghost"
                    type="button"
                    size="sm"
                    disabled={creating}
                    onClick={() => {
                      newNameState.value = '';
                      formOpenState.value = false;
                      formErrorState.value = null;
                    }}
                  >
                    {t('tiers.closeForm')}
                  </FButton>
                  <FButton type="submit" variant="primary" size="sm" disabled={busy || !newName.trim()}>
                    {creating ? t('tiers.creating') : t('tiers.create')}
                  </FButton>
                </div>
              </form>
            )}
            {formError && <FAlert tone="danger">{formError}</FAlert>}
            {listError && (
              <FAlert
                tone="danger"
                v-slots={{
                  actions: () => (
                    <FButton size="sm" disabled={busy} onClick={() => void loadProfiles()}>
                      {t('common.retry')}
                    </FButton>
                  ),
                }}
              >
                {listError}
              </FAlert>
            )}
            {profileActionError && <FAlert tone="danger">{profileActionError}</FAlert>}
          </FCard>
          {selectedProfile &&
            (bindingsError ? (
              <FAlert
                tone="danger"
                v-slots={{
                  actions: () => (
                    <FButton size="sm" disabled={busy} onClick={() => (bindingsAttempt.value += 1)}>
                      {t('common.retry')}
                    </FButton>
                  ),
                }}
              >
                {bindingsError}
              </FAlert>
            ) : !forms || !initial ? (
              <BusyIndicator label={t('tiers.loadingBindings')} />
            ) : (
              TIERS.map((tier) => {
                const form = forms[tier];
                const dirty = Object.keys(dirtyFields(initial[tier], form)).length > 0;
                const providers = new Set<string>(PROVIDERS);
                if (form.provider) providers.add(form.provider);
                const prefix = 'tier-' + tier + '-';
                return (
                  <FCard key={tier} class="model-tier">
                    <header class="flex items-center gap-3">
                      <h2 class="mr-auto font-semibold">{tier}</h2>
                      {savedTier === tier && !dirty && (
                        <span role="status" class="text-sm text-pass">
                          {t('tiers.saved')}
                        </span>
                      )}
                      <FButton
                        variant={dirty ? 'primary' : 'secondary'}
                        size="sm"
                        disabled={!dirty || busy}
                        onClick={() => void handleSaveTier(tier)}
                      >
                        {savingTier === tier ? <BusyIndicator label={t('tiers.saving')} /> : t('tiers.save')}
                      </FButton>
                    </header>
                    {tierErrors[tier] && <FAlert tone="danger">{tierErrors[tier]}</FAlert>}
                    <div class="tier-fields">
                      <FSelect
                        id={prefix + 'provider'}
                        label={t('tiers.field.provider')}
                        modelValue={form.provider || 'unset'}
                        options={[
                          { label: t('tiers.unset'), value: 'unset' },
                          ...Array.from(providers, (value) => ({ label: value, value })),
                        ]}
                        onUpdate:modelValue={(value: string) =>
                          setField(tier, 'provider', value === 'unset' ? '' : value)
                        }
                      />
                      <FInput
                        id={prefix + 'model'}
                        label={t('tiers.field.model')}
                        modelValue={form.model}
                        onUpdate:modelValue={(value: string) => setField(tier, 'model', value)}
                      />
                      <FInput
                        id={prefix + 'baseUrl'}
                        label={t('tiers.field.baseUrl')}
                        hint={t('tiers.baseUrlHint')}
                        modelValue={form.baseUrl}
                        onUpdate:modelValue={(value: string) => setField(tier, 'baseUrl', value)}
                      />
                      <FCombobox
                        visibleLabel
                        id={prefix + 'credKey'}
                        label={t('tiers.field.credKey')}
                        clearLabel={t('tiers.clearCredKey')}
                        emptyLabel={t('tiers.noMatchingCredentials')}
                        loadingLabel={t('vault.loading')}
                        options={credTitles.filter((title) =>
                          title.toLowerCase().includes(form.credKey.toLowerCase()),
                        )}
                        optionKey={(title: string) => title}
                        optionText={(title: string) => title}
                        modelValue={form.credKey}
                        onUpdate:modelValue={(value: string) => setField(tier, 'credKey', value)}
                      />
                    </div>
                    <div class="tier-fields tier-limits">
                      <FInput
                        id={prefix + 'temp'}
                        label={t('tiers.field.temp')}
                        inputmode="decimal"
                        modelValue={form.temp}
                        onUpdate:modelValue={(value: string) => setField(tier, 'temp', value)}
                      />
                      <FInput
                        id={prefix + 'max'}
                        label={t('tiers.field.max')}
                        inputmode="numeric"
                        modelValue={form.max}
                        onUpdate:modelValue={(value: string) => setField(tier, 'max', value)}
                      />
                      <FInput
                        id={prefix + 'contextWindow'}
                        label={t('tiers.field.contextWindow')}
                        type="number"
                        min="1"
                        step="1"
                        placeholder="128000"
                        modelValue={form.contextWindow}
                        aria-describedby={prefix + 'context-help'}
                        onUpdate:modelValue={(value: string) => setField(tier, 'contextWindow', value)}
                      />
                      <small id={prefix + 'context-help'}>{t('tiers.contextDefault')}</small>
                    </div>
                  </FCard>
                );
              })
            ))}
        </div>
      );
    };
  },
  { name: 'ModelTiersSection', inheritAttrs: false },
);

export default ModelTiersSection;
