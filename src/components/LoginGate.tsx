import { FButton, FInput } from '@focess/ui';
import { useSubscription } from '../state/vue';
import { shallowRef, defineComponent, nextTick } from 'vue';
import BusyIndicator from './BusyIndicator';

import { useAuth } from '../state/AuthContext';
import { useI18n } from '../i18n/I18nContext';
import BackendAddressControl from './BackendAddressControl';

/**
 * LoginGate — full-screen gate for the 'setup' and 'signedOut' states.
 * Centered card on ink, Veto icon and Space Mono wordmark,
 * IBM Plex Sans form. Errors render inline and say what to do.
 */
const LoginGate = defineComponent(
  () => {
    const usernameState = shallowRef('');
    const passwordState = shallowRef('');
    const submittingState = shallowRef(false);
    const invalidUsernameState = shallowRef(false);
    const passwordErrorState = shallowRef<'required' | 'short' | null>(null);
    const usernameInput = shallowRef<InstanceType<typeof FInput> | null>(null);
    const passwordInput = shallowRef<InstanceType<typeof FInput> | null>(null);
    let submission = 0;
    const resetCredentials = useSubscription();
    return () => {
      const { status, connection, addressInput, authError, signIn, firstRunSetup } = useAuth();
      const { t } = useI18n();
      const isSetup = status === 'setup';

      const username = usernameState.value;
      const password = passwordState.value;
      const submitting = submittingState.value;
      const invalidUsername = invalidUsernameState.value;
      const passwordError = passwordErrorState.value;

      resetCredentials(() => {
        submission += 1;
        passwordState.value = '';
        submittingState.value = false;
        invalidUsernameState.value = false;
        passwordErrorState.value = null;
      }, [addressInput]);

      const handleSubmit = async (event: Event): Promise<void> => {
        event.preventDefault();
        if (submittingState.value || connection !== 'online') return;
        const missingUsername = username.trim() === '';
        const invalidPassword = password === '' ? 'required' : isSetup && password.length < 8 ? 'short' : null;
        invalidUsernameState.value = missingUsername;
        passwordErrorState.value = invalidPassword;
        if (missingUsername || invalidPassword !== null) {
          await nextTick();
          (missingUsername ? usernameInput : passwordInput).value?.focus();
          return;
        }
        const current = ++submission;
        submittingState.value = true;
        try {
          if (isSetup) {
            await firstRunSetup(username.trim(), password);
          } else {
            await signIn(username.trim(), password);
          }
        } finally {
          if (current === submission) submittingState.value = false;
        }
      };

      return (
        <div class="min-h-screen bg-ink flex items-center justify-center px-5 py-12">
          <div class="w-full max-w-md rounded-2xl border border-rule bg-panel p-7 shadow-xl sm:p-8">
            <div class="mb-6 space-y-3">
              <h1 class="flex items-center gap-3 font-display text-3xl font-bold tracking-widest text-paper">
                <img src="/veto-icon.svg" alt="" width={36} height={36} class="shrink-0" />
                VETO
              </h1>
              <p class="text-sm leading-relaxed text-dim">{t('login.entranceHint')}</p>
            </div>

            <div class="mb-6 border-b border-rule pb-5">
              <BackendAddressControl />
            </div>

            {connection === 'online' ? (
              <form novalidate onSubmit={(event) => void handleSubmit(event)} class="space-y-5">
                <p class="text-sm text-dim">{isSetup ? t('login.subtitleSetup') : t('login.subtitleSignIn')}</p>

                <div class="space-y-1">
                  <label for="veto-username" class="block text-xs font-medium text-dim uppercase tracking-wider">
                    {t('login.username')}
                  </label>
                  <FInput
                    id="veto-username"
                    name="username"
                    spellcheck={false}
                    ref={usernameInput}
                    aria-invalid={invalidUsername || undefined}
                    aria-describedby={invalidUsername ? 'veto-username-error' : undefined}
                    type="text"
                    autocomplete="username"
                    required
                    modelValue={username}
                    onUpdate:modelValue={(next: string) => {
                      usernameState.value = next;
                      invalidUsernameState.value = false;
                    }}

                    placeholder={t('login.usernamePlaceholder')}
                  />
                  {invalidUsername && (
                    <p id="veto-username-error" role="alert" class="text-xs text-verdict">
                      {t('login.usernameRequired')}
                    </p>
                  )}
                </div>

                <div class="space-y-1">
                  <label for="veto-password" class="block text-xs font-medium text-dim uppercase tracking-wider">
                    {t('login.password')}
                  </label>
                  <FInput
                    id="veto-password"
                    name="password"
                    ref={passwordInput}
                    aria-invalid={passwordError !== null || undefined}
                    aria-describedby={
                      passwordError !== null ? 'veto-password-error' : isSetup ? 'veto-password-hint' : undefined
                    }
                    type="password"
                    autocomplete={isSetup ? 'new-password' : 'current-password'}
                    required
                    modelValue={password}
                    onUpdate:modelValue={(next: string) => {
                      passwordState.value = next;
                      passwordErrorState.value = null;
                    }}

                    placeholder={isSetup ? t('login.passwordPlaceholderSetup') : '••••••••'}
                  />
                  {isSetup && (
                    <p id="veto-password-hint" class="text-xs text-dim">
                      {t('login.passwordHint')}
                    </p>
                  )}
                  {passwordError !== null && (
                    <p id="veto-password-error" role="alert" class="text-xs text-verdict">
                      {passwordError === 'required'
                        ? t('login.passwordRequired')
                        : t('error.passwordTooShort', { min: 8 })}
                    </p>
                  )}
                </div>

                {authError !== null && (
                  <p
                    role="alert"
                    class="text-sm text-verdict border border-verdict/40 rounded-md px-3 py-2 break-words"
                  >
                    {authError}
                  </p>
                )}

                <FButton type="submit" variant="primary" class="w-full" disabled={submitting}>
                  {submitting ? (
                    <BusyIndicator label={t('login.working')} icon={false} />
                  ) : isSetup ? (
                    t('login.submitSetup')
                  ) : (
                    t('login.submitSignIn')
                  )}
                </FButton>
              </form>
            ) : (
              <div class="py-4">
                <p class="text-sm font-medium text-paper">{t('login.waitingTitle')}</p>
                <p class="mt-2 text-xs leading-relaxed text-dim">{t('login.waitingHint')}</p>
              </div>
            )}
          </div>
        </div>
      );
    };
  },
  { name: 'LoginGate', inheritAttrs: false },
);

export default LoginGate;
