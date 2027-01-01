import { FButton, FInput } from '@focess/ui';
import { useSubscription } from '../state/vue';
import { shallowRef, defineComponent } from 'vue';
import { useSessionResource } from '../state/useSessionResource';
import { agentWait } from '../lib/agentWait';

import { useI18n } from '../i18n/I18nContext';
import { useSessions } from '../state/SessionContext';
import { connectionLabelKeys } from '../lib/connectionStatus';
import TokenUsageLine from './TokenUsageLine';
import { promptSubmissionError } from '../lib/promptSubmissionError';
import SessionNotice from './SessionNotice';
import PluginEnvironmentGate from './PluginEnvironmentGate';
import { AVAILABLE_PLUGIN_ENVIRONMENT, type SessionPluginEnvironment } from '../state/useSessionPluginEnvironment';

/**
 * Composer — bottom input. Enter sends, Shift+Enter adds a newline.
 * Execution state describes the agent; it does not block new input. The backend
 * interprets continuation, commands and queued requests. Approval refusal is a
 * separate action and does not cancel the agent's task.
 */
function formatElapsed(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

const Composer = defineComponent(
  (props: { pluginEnvironment?: SessionPluginEnvironment }) => {
    const readAgents = useSessionResource();
    const textState = shallowRef('');
    const sendingState = shallowRef(false);
    let submitting = false;
    const errorState = shallowRef<string | null>(null);
    let scope = { key: '', generation: 0 };
    const resetSubmission = useSubscription();
    const textareaRef = shallowRef<InstanceType<typeof FInput> | null>(null);
    const focusAfterError = useSubscription();
    return () => {
      const { pluginEnvironment = AVAILABLE_PLUGIN_ENVIRONMENT } = props;

      const {
        currentSessionId,
        pending,
        elapsedSeconds,
        sendPrompt,
        declineApprovals,
        busStatus,
        vetoes,
        sessions,
        tokenUsage,
      } = useSessions();
      const { t } = useI18n();
      const session = sessions?.find((item) => item.id === currentSessionId);
      const agents = readAgents(currentSessionId, 'agents');
      const executionWait = agentWait(agents.data?.find((agent) => agent.id === session?.primaryAgentId));
      const text = textState.value;
      const sending = sendingState.value;

      const error = errorState.value;
      const scopeKey = JSON.stringify(currentSessionId);

      if (scope.key !== scopeKey) scope = { key: scopeKey, generation: scope.generation + 1 };
      resetSubmission(() => {
        errorState.value = null;
      }, [scopeKey]);

      focusAfterError(() => {
        if (error && !sending) textareaRef.value?.focus();
      }, [error, sending]);
      const disabled = currentSessionId === null;
      const offline = busStatus !== 'connected';
      const hasApprovals = (vetoes?.length ?? 0) > 0;
      const waiting = hasApprovals || executionWait !== null;
      const pluginBlocked =
        !pluginEnvironment.acknowledged || pluginEnvironment.loading || pluginEnvironment.failed;
      const status = disabled
        ? 'noSession'
        : offline
          ? 'offline'
          : sending
            ? 'sending'
            : waiting
              ? 'waiting'
              : pending
                ? 'running'
                : 'ready';

      const submit = async (): Promise<void> => {
        const trimmed = text.trim();
        if (trimmed === '' || disabled || offline || pluginBlocked || submitting) return;
        const generation = scope.generation;
        submitting = true;
        sendingState.value = true;
        errorState.value = null;

        try {
          await sendPrompt(text);
          if (scope.generation !== generation) return;
          textState.value = textState.value === text ? '' : textState.value;
        } catch (failure) {
          if (scope.generation === generation) errorState.value = promptSubmissionError(failure, t);
        } finally {
          submitting = false;
          sendingState.value = false;
        }
      };
      const handleKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          void submit();
        }
      };

      return (
        <div class="shrink-0 border-t border-rule bg-panel px-4 md:px-6 py-3">
          <div class="w-full min-w-0">
            <PluginEnvironmentGate environment={pluginEnvironment} />
            <SessionNotice sessionId={currentSessionId} />
            <div class="flex flex-wrap items-end gap-2">
              <div class="min-w-0 flex-1">
                <FInput
                  type="textarea"
                  ref={textareaRef}
                  autoGrow
                  minRows={1}
                  maxRows={8}
                  aria-label={t('composer.placeholder')}
                  aria-invalid={error !== null}
                  aria-describedby={error ? 'composer-submit-error' : undefined}
                  modelValue={text}
                  disabled={disabled || sending}
                  onUpdate:modelValue={(next: string) => {
                    textState.value = next;
                    errorState.value = null;
                  }}
                  onKeydown={handleKeyDown}
                  placeholder={disabled ? t('composer.placeholderDisabled') : t('composer.placeholder')}
                />
              </div>
              {hasApprovals && (
                <FButton
                  variant="ghost"
                  size="sm"
                  onClick={declineApprovals}
                  disabled={offline}
                  class="text-sm text-verdict border border-verdict/50 rounded-md px-4 py-2 hover:bg-verdict/10"
                >
                  {t('composer.declineApprovals')}
                </FButton>
              )}
              <FButton
                variant="primary"
                size="md"
                aria-busy={sending}
                onClick={() => void submit()}
                disabled={disabled || offline || sending || text.trim() === '' || pluginBlocked}
                class="bg-accent text-onaccent text-sm font-medium rounded-md px-4 py-2 hover:bg-accent/85 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t('composer.send')}
              </FButton>
            </div>
            <div class="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 text-[11px] text-dim">
              <span role="status" class="inline-flex shrink-0 items-center gap-2 py-1">
                <span
                  aria-hidden="true"
                  class={`h-1.5 w-1.5 rounded-full ${status === 'ready' ? 'bg-pass' : status === 'running' ? 'bg-accent animate-pulse motion-reduce:animate-none' : status === 'waiting' || status === 'offline' ? 'bg-amber-400' : 'bg-dim'}`}
                />
                {status === 'offline'
                  ? t(connectionLabelKeys[busStatus])
                  : status === 'waiting' && executionWait
                    ? t(`agents.wait.${executionWait}`)
                    : t(`composer.status.${status}`)}
              </span>
              {pending && !waiting && !offline && (
                <span class="font-mono tabular-nums">{formatElapsed(elapsedSeconds)}</span>
              )}
              {currentSessionId !== null && <TokenUsageLine usage={tokenUsage} />}
            </div>
            {executionWait && !offline && (
              <p class="mt-1 text-xs text-dim">{t(`agents.waitHint.${executionWait}`)}</p>
            )}
            {error && (
              <p id="composer-submit-error" role="alert" class="mt-2 text-xs text-verdict">
                {error}
              </p>
            )}
          </div>
        </div>
      );
    };
  },
  { name: 'Composer', props: ['pluginEnvironment'], inheritAttrs: false },
);

export default Composer;
