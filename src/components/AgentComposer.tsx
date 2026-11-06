import { useEffect, useId, useRef, useState } from 'react';
import type { BusStatus } from '../bus/VetoBus';
import { connectionLabelKeys } from '../lib/connectionStatus';
import { useI18n } from '../i18n/I18nContext';
import { promptSubmissionError } from '../lib/promptSubmissionError';
import SessionNotice from './SessionNotice';
import { useSessions } from '../state/SessionContext';
import PluginEnvironmentGate from './PluginEnvironmentGate';
import { AVAILABLE_PLUGIN_ENVIRONMENT, type SessionPluginEnvironment } from '../state/useSessionPluginEnvironment';

/** Submit text to the selected agent; the backend interprets the input. */
export default function AgentComposer({ sessionId, sessionName, agentId, onSubmitted, pluginEnvironment = AVAILABLE_PLUGIN_ENVIRONMENT, busStatus = 'connected' }: {
  busStatus?: BusStatus; sessionId: string; sessionName: string; agentId: string; onSubmitted: () => void;
  pluginEnvironment?: SessionPluginEnvironment;
}) {
  const { t } = useI18n();
  const { sendAgentPrompt } = useSessions();
  const offline = busStatus !== 'connected';
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const errorId = useId();
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const scopeKey = JSON.stringify([sessionId, agentId]);
  const scope = useRef({ key: scopeKey, generation: 0 });
  if (scope.current.key !== scopeKey) scope.current = { key: scopeKey, generation: scope.current.generation + 1 };
  useEffect(() => { setError(null); setQueued(false); }, [scopeKey]);
  const pluginBlocked = !pluginEnvironment.acknowledged || pluginEnvironment.loading || pluginEnvironment.failed;
  useEffect(() => { if (error && !sending) input.current?.focus(); }, [error, sending]);
  const submit = async () => {
    const prompt = text.trim();
    if (!prompt || offline || pluginBlocked || inFlight.current) return;
    const generation = scope.current.generation;
    inFlight.current = true;
    setSending(true);
    setError(null);
    setQueued(false);
    try {
      await sendAgentPrompt(sessionId, agentId, text);
      if (scope.current.generation !== generation) return;
      setText(current => current === text ? '' : current);
      setQueued(true);
      onSubmitted();
    } catch (failure) {
      if (scope.current.generation === generation) setError(promptSubmissionError(failure, t));
    } finally { inFlight.current = false; setSending(false); }
  };
  return <div className="shrink-0 border-t border-rule bg-panel px-4 py-3 md:px-6">
    <PluginEnvironmentGate environment={pluginEnvironment} />
    <SessionNotice sessionName={sessionName} agentId={agentId} />
    <div className="flex items-end gap-2">
      <textarea ref={input} aria-invalid={error !== null} aria-describedby={error ? errorId : undefined} rows={2} value={text} disabled={sending} aria-label={t('conversation.messageAgent')}
        placeholder={t('conversation.messageAgent')} onChange={event => { setText(event.target.value); setQueued(false); setError(null); }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); } }}
        className="ui-control flex-1 resize-none rounded-lg border border-rule bg-raised px-3 py-2 text-paper placeholder-dim/60" />
      <button type="button" aria-busy={sending} disabled={offline || sending || !text.trim() || pluginBlocked} onClick={() => void submit()}
        className="ui-button rounded-md bg-accent px-4 py-2 text-sm text-onaccent disabled:opacity-50">{t('composer.send')}</button>
    </div>
    <p className="mt-2 text-xs text-dim" role="status">{offline ? t(connectionLabelKeys[busStatus]) : t(queued ? 'conversation.agentQueued' : 'conversation.agentQueueNote')}</p>
    {error && <p id={errorId} role="alert" className="mt-2 text-xs text-verdict">{error}</p>}
  </div>;
}
