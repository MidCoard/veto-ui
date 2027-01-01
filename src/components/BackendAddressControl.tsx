import { FButton, FInput } from '@focess/ui';
import { useSubscription } from '../state/vue';
import { shallowRef, defineComponent, nextTick } from 'vue';

import { normalizeBackendAddress } from '../config/backend';
import { useAuth } from '../state/AuthContext';
import { useI18n } from '../i18n/I18nContext';

const BackendAddressControl = defineComponent(
  () => {
    const addressField = shallowRef<InstanceType<typeof FInput> | null>(null);
    const draftState = shallowRef(useAuth().addressInput);
    const invalidDraftState = shallowRef(false);
    const syncAddress = useSubscription();
    return () => {
      const { t } = useI18n();
      const { addressInput, changeAddress, connection, status } = useAuth();
      const draft = draftState.value;
      const invalidDraft = invalidDraftState.value;
      const signedIn = status === 'signedIn';
      syncAddress(() => {
        draftState.value = addressInput;
        invalidDraftState.value = false;
      }, [addressInput]);
      const connect = (): void => {
        let address: string;
        try {
          address = normalizeBackendAddress(draft);
        } catch {
          invalidDraftState.value = true;
          void nextTick(() => addressField.value?.focus());
          return;
        }
        invalidDraftState.value = false;
        draftState.value = address;
        if (address !== addressInput) changeAddress(address);
      };
      const invalid = invalidDraft || connection === 'invalid';
      return (
        <section aria-label={t('backend.connection')} class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <label for="backend-address" class="min-w-0 text-xs font-medium text-dim">
              {t('backend.address')}
            </label>
            <span role="status" class="flex items-center gap-1.5 text-xs text-dim">
              <span
                aria-hidden="true"
                class={`h-1.5 w-1.5 shrink-0 rounded-full ${connection === 'online' ? 'bg-emerald-400' : connection === 'checking' ? 'bg-accent animate-pulse motion-reduce:animate-none' : 'bg-dim/60'}`}
              />
              {t(`backend.${connection}`)}
            </span>
          </div>
          <div class="flex items-center gap-2">
            <div class="flex-1 min-w-0">
              <FInput
                ref={addressField}
                id="backend-address"
                name="backend-address"
                type="url"
                inputmode="url"
                autocomplete="off"
                spellcheck={false}
                modelValue={signedIn ? draft : addressInput}
                onUpdate:modelValue={(next: string) => {
                  invalidDraftState.value = false;
                  if (signedIn) draftState.value = next;
                  else changeAddress(next);
                }}
                onKeydown={(event: KeyboardEvent) => {
                  if (signedIn && event.key === 'Enter' && !event.isComposing) {
                    event.preventDefault();
                    connect();
                  }
                }}
                aria-invalid={invalid}
                aria-describedby={invalid ? 'backend-address-help' : undefined}
              />
            </div>
            {signedIn && (
              <FButton
                variant="primary"
                size="sm"
                class="shrink-0 rounded-md bg-accent px-3 py-2 text-xs font-medium text-onaccent hover:bg-accent/85 disabled:opacity-50"
                onClick={connect}
                disabled={draft === addressInput}
              >
                {t('backend.connect')}
              </FButton>
            )}
          </div>
          <p
            id="backend-address-help"
            aria-live="polite"
            class="text-xs leading-relaxed text-verdict empty:hidden"
          >
            {invalid ? t('backend.invalidAddress') : ''}
          </p>
        </section>
      );
    };
  },
  { name: 'BackendAddressControl', inheritAttrs: false },
);

export default BackendAddressControl;
