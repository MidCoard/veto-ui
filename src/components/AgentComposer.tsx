import { FButton, FInput } from '@focess/ui';
import { useSubscription } from '../state/vue';
import { shallowRef, useId, defineComponent } from 'vue';

import type { BusStatus } from '../bus/VetoBus';
import { connectionLabelKeys } from '../lib/connectionStatus';
import { useI18n } from '../i18n/I18nContext';
import { promptSubmissionError } from '../lib/promptSubmissionError';
import SessionNotice from './SessionNotice';
import { useSessions } from '../state/SessionContext';
import PluginEnvironmentGate from './PluginEnvironmentGate';
import { AVAILABLE_PLUGIN_ENVIRONMENT, type SessionPluginEnvironment } from '../state/useSessionPluginEnvironment';

/** Submit text to the selected agent; the backend interprets the input. */
const AgentComposer = defineComponent(
  (props: {
    busStatus?: BusStatus;
    sessionId: string;
    agentId: string;
    onSubmitted: () => void;
    pluginEnvironment?: SessionPluginEnvironment;
  }) => {
    const textState = shallowRef('');
    const sendingState = shallowRef(false);
    let inFlight = false;
    const input = shallowRef<InstanceType<typeof FInput> | null>(null);
    const errorId = useId();
    const errorState = shallowRef<string | null>(null);
    const queuedState = shallowRef(false);
    let scope = { key: '', generation: 0 };
    const resetSubmission = useSubscription();
    const focusAfterError = useSubscription();
    return () => {
      const {
        sessionId,
        agentId,
        onSubmitted,
        pluginEnvironment = AVAILABLE_PLUGIN_ENVIRONMENT,
        busStatus = 'connected',
      } = props;

      const { t } = useI18n();
      const { sendAgentPrompt } = useSessions();
      const offline = busStatus !== 'connected';
      const text = textState.value;
      const sending = sendingState.value;

      const error = errorState.value;
      const queued = queuedState.value;
      const scopeKey = JSON.stringify([sessionId, agentId]);

      if (scope.key !== scopeKey) scope = { key: scopeKey, generation: scope.generation + 1 };
      resetSubmission(() => {
        errorState.value = null;
        queuedState.value = false;
      }, [scopeKey]);
      const pluginBlocked =
        !pluginEnvironment.acknowledged || pluginEnvironment.loading || pluginEnvironment.failed;
      focusAfterError(() => {
        if (error && !sending) input.value?.focus();
      }, [error, sending]);
      const submit = async () => {
        const prompt = text.trim();
        if (!prompt || offline || pluginBlocked || inFlight) return;
        const generation = scope.generation;
        inFlight = true;
        sendingState.value = true;
        errorState.value = null;
        queuedState.value = false;
        try {
          await sendAgentPrompt(sessionId, agentId, text);
          if (scope.generation !== generation) return;
          textState.value = textState.value === text ? '' : textState.value;
          queuedState.value = true;
          onSubmitted();
        } catch (failure) {
          if (scope.generation === generation) errorState.value = promptSubmissionError(failure, t);
        } finally {
          inFlight = false;
          sendingState.value = false;
        }
      };
      return (
        <div class="shrink-0 border-t border-rule bg-panel px-4 py-3 md:px-6">
          <PluginEnvironmentGate environment={pluginEnvironment} />
          <SessionNotice sessionId={sessionId} agentId={agentId} />
          <div class="flex items-end gap-2">
            <div class="min-w-0 flex-1">
              <FInput
                type="textarea"
                ref={input}
                aria-invalid={error !== null}
                aria-describedby={error ? errorId : undefined}
                autoGrow
                minRows={2}
                maxRows={8}
                modelValue={text}
                disabled={sending}
                aria-label={t('conversation.messageAgent')}
                placeholder={t('conversation.messageAgent')}
                onUpdate:modelValue={(next: string) => {
                  textState.value = next;
                  queuedState.value = false;
                  errorState.value = null;
                }}
                onKeydown={(event: KeyboardEvent) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                    event.preventDefault();
                    void submit();
                  }
                }}
              />
            </div>
            <FButton
              variant="primary"
              size="md"
              aria-busy={sending}
              disabled={offline || sending || !text.trim() || pluginBlocked}
              onClick={() => void submit()}
              class="rounded-md bg-accent px-4 py-2 text-sm text-onaccent disabled:opacity-50"
            >
              {t('composer.send')}
            </FButton>
          </div>
          <p class="mt-2 text-xs text-dim" role="status">
            {offline
              ? t(connectionLabelKeys[busStatus])
              : t(queued ? 'conversation.agentQueued' : 'conversation.agentQueueNote')}
          </p>
          {error && (
            <p id={errorId} role="alert" class="mt-2 text-xs text-verdict">
              {error}
            </p>
          )}
        </div>
      );
    };
  },
  {
    name: 'AgentComposer',
    props: ['sessionId', 'agentId', 'onSubmitted', 'pluginEnvironment', 'busStatus'],
    inheritAttrs: false,
  },
);
export default AgentComposer;
