import { useSessionResource } from '../state/useSessionResource';
import { agentWait } from '../lib/agentWait';
import React, { useEffect, useRef, useState } from 'react';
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

const Composer: React.FC<{ pluginEnvironment?: SessionPluginEnvironment }> = ({ pluginEnvironment = AVAILABLE_PLUGIN_ENVIRONMENT }) => {
  const { currentName, pending, elapsedSeconds, sendPrompt, declineApprovals, busStatus, vetoes, sessions, tokenUsage } = useSessions();
  const { t } = useI18n();
  const session = sessions?.find(item => item.name === currentName);
  const agents = useSessionResource(currentName, 'agents', session?.id);
  const executionWait = agentWait(agents.data?.find(agent => agent.id === session?.primaryAgentId));
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const scopeKey = JSON.stringify([currentName, session?.id]);
  const scope = useRef({ key: scopeKey, generation: 0 });
  if (scope.current.key !== scopeKey) scope.current = { key: scopeKey, generation: scope.current.generation + 1 };
  useEffect(() => { setError(null); }, [scopeKey]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { if (error && !sending) textareaRef.current?.focus(); }, [error, sending]);
  const disabled = currentName === null;
  const offline = busStatus !== 'connected';
  const hasApprovals = (vetoes?.length ?? 0) > 0;
  const waiting = hasApprovals || executionWait !== null;
  const pluginBlocked = !pluginEnvironment.acknowledged || pluginEnvironment.loading || pluginEnvironment.failed;
  const status = disabled ? 'noSession' : offline ? 'offline' : sending ? 'sending' : waiting ? 'waiting' : pending ? 'running' : 'ready';

  const autoGrow = (): void => {
    const textarea = textareaRef.current;
    if (textarea === null) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  };

  const submit = async (): Promise<void> => {
    const trimmed = text.trim();
    if (trimmed === '' || disabled || offline || pluginBlocked || submitting.current) return;
    const generation = scope.current.generation;
    submitting.current = true;
    setSending(true);
    setError(null);

    try {
      await sendPrompt(text);
      if (scope.current.generation !== generation) return;
      setText(current => current === text ? '' : current);
      if (textareaRef.current !== null) textareaRef.current.style.height = 'auto';
    } catch (failure) {
      if (scope.current.generation === generation) setError(promptSubmissionError(failure, t));
    } finally {
      submitting.current = false;
      setSending(false);

    }
  };
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div className="shrink-0 border-t border-rule bg-panel px-4 md:px-6 py-3">
      <div className="w-full min-w-0">
        <PluginEnvironmentGate environment={pluginEnvironment} />
        <SessionNotice sessionName={currentName} />
        <div className="flex flex-wrap items-end gap-2">
          <textarea
            ref={textareaRef}
            rows={1}
            aria-label={t('composer.placeholder')}
            aria-invalid={error !== null}
            aria-describedby={error ? 'composer-submit-error' : undefined}
            value={text}
            disabled={disabled || sending}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);

              autoGrow();
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              disabled ? t('composer.placeholderDisabled') : t('composer.placeholder')
            }
            className="ui-control flex-1 resize-none bg-raised border border-rule rounded-lg px-3 py-2 text-paper placeholder-dim/60 focus:outline-none focus:border-dim disabled:opacity-50"
          />
          {hasApprovals && (
            <button
              type="button"
              onClick={declineApprovals}
              disabled={offline}
              className="ui-button text-sm text-verdict border border-verdict/50 rounded-md px-4 py-2 hover:bg-verdict/10"
            >
              {t('composer.declineApprovals')}
            </button>
          )}
          <button
            type="button"
            aria-busy={sending}
            onClick={() => void submit()}
            disabled={disabled || offline || sending || text.trim() === '' || pluginBlocked}
            className="ui-button bg-accent text-onaccent text-sm font-medium rounded-md px-4 py-2 hover:bg-accent/85 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t('composer.send')}
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 text-[11px] text-dim">
          <span role="status" className="inline-flex shrink-0 items-center gap-2 py-1">
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${status === 'ready' ? 'bg-pass' : status === 'running' ? 'bg-accent animate-pulse motion-reduce:animate-none' : status === 'waiting' || status === 'offline' ? 'bg-amber-400' : 'bg-dim'}`} />
            {status === 'offline' ? t(connectionLabelKeys[busStatus]) : status === 'waiting' && executionWait ? t(`agents.wait.${executionWait}`) : t(`composer.status.${status}`)}
          </span>
          {pending && !waiting && !offline && <span className="font-mono tabular-nums">{formatElapsed(elapsedSeconds)}</span>}
          {currentName !== null && <TokenUsageLine usage={tokenUsage} />}
        </div>
        {executionWait && !offline && <p className="mt-1 text-xs text-dim">{t(`agents.waitHint.${executionWait}`)}</p>}
        {error && <p id="composer-submit-error" role="alert" className="mt-2 text-xs text-verdict">{error}</p>}
      </div>
    </div>
  );
};

export default Composer;
