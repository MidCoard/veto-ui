import { FButton } from '@focess/ui';
import { memoize, useSubscription } from '../state/vue';
import { shallowRef, defineComponent } from 'vue';
import { connectionLabelKeys } from '../lib/connectionStatus';
import BusyIndicator from './BusyIndicator';

import { useSessionResource } from '../state/useSessionResource';
import { sessionResources } from '../state/sessionResources';
import { useSessions } from '../state/SessionContext';
import { combineToolEntries, entriesFromHistory } from '../state/ledger';
import { useI18n } from '../i18n/I18nContext';
import LedgerStream from './ledger/LedgerStream';
import ConversationTimeline from './ledger/ConversationTimeline';
import { PendingVetoCards } from './ledger/VetoPromptCard';
import Composer from './Composer';
import AgentComposer from './AgentComposer';
import TokenUsageLine from './TokenUsageLine';
import SessionPluginsLine from './SessionPluginsLine';
import AgentWaitNotice from './AgentWaitNotice';
import { tokenUsageFromHistory } from '../lib/tokenUsage';
import { useSessionPluginEnvironment } from '../state/useSessionPluginEnvironment';

const ConversationPane = defineComponent(
  (props: { selectedAgent: string | null; inspectorOpen?: boolean; onToggleInspector?: () => void }) => {
    const readPluginEnvironment = useSessionPluginEnvironment();
    const readRecordSnapshot = useSessionResource();
    const readAgentSnapshot = useSessionResource();
    const cacheData = memoize();
    const limitState = shallowRef(40);
    const resetTimeline = useSubscription();
    const cacheAgents = memoize();
    const cacheRecords = memoize();
    const cacheEntries = memoize();
    return () => {
      const { selectedAgent, inspectorOpen = false, onToggleInspector } = props;

      const { currentSessionId, sessions, busStatus } = useSessions();
      const { t } = useI18n();
      const offline = busStatus !== undefined && busStatus !== 'connected';
      const pluginEnvironment = readPluginEnvironment(currentSessionId, busStatus);
      const recordSnapshot = readRecordSnapshot(currentSessionId, 'records');
      const agentSnapshot = readAgentSnapshot(currentSessionId, 'agents');
      const error = recordSnapshot.error !== null || agentSnapshot.error !== null;
      const data = cacheData(
        () =>
          recordSnapshot.data === null
            ? null
            : {
                records: recordSnapshot.data,
                agents: agentSnapshot.data ?? [],
              },
        [recordSnapshot.data, agentSnapshot.data],
      );
      const limit = limitState.value;
      resetTimeline(() => {
        limitState.value = 40;
      }, [currentSessionId, selectedAgent]);
      const primaryId = sessions.find((session) => session.id === currentSessionId)?.primaryAgentId;
      const agentId = selectedAgent ?? primaryId;
      const isPrimary = selectedAgent === null || selectedAgent === primaryId;
      const agents = cacheAgents(() => {
        const result = new Map((data?.agents ?? []).map((agent) => [agent.id, agent.name]));
        for (const record of data?.records.records ?? [])
          if (!result.has(record.agentId)) result.set(record.agentId, record.agentId.slice(0, 8));
        return [...result];
      }, [data]);
      const records = cacheRecords(
        () => (recordSnapshot.data?.records ?? []).filter((record) => record.agentId === agentId),
        [recordSnapshot.data, agentId],
      );
      const rejectedResponses = records.filter(
        (record) => record.type === 'EXECUTION_ERROR' && record.payload.recoverable === true,
      ).length;
      const entries = cacheEntries(
        () => combineToolEntries(entriesFromHistory(records.filter((record) => record.active))),
        [records],
      );
      const nextHiddenTurn = entries.length > limit ? Number(entries[limit].id.slice(2)) : Infinity;
      const timelineRecords = records.filter((record) => record.turnNumber < nextHiddenTurn);
      const selectedMetadata = agentSnapshot.data?.find((agent) => agent.id === agentId);
      const agentRunning = !offline && !agentSnapshot.stale && selectedMetadata?.state === 'RUNNING';
      const canInteract =
        selectedMetadata?.live === true &&
        selectedMetadata.userInteractionEnabled === true &&
        selectedMetadata.state !== 'TERMINATED';

      return (
        <>
          {currentSessionId !== null && (
            <header class="shrink-0 border-b border-rule bg-panel px-4 py-3">
              <div class="flex items-center gap-3">
                <span class="min-w-0 flex-1 truncate text-sm font-medium text-paper">
                  {isPrimary
                    ? t('agents.identity.primary')
                    : (agents.find(([id]) => id === agentId)?.[1] ?? agentId)}
                </span>
                {rejectedResponses > 0 && (
                  <span role="status" class="shrink-0 font-mono text-xs tabular-nums text-dim">
                    {t('conversation.responseRetries', { count: rejectedResponses })}
                  </span>
                )}
                {onToggleInspector && (
                  <FButton
                    variant="ghost"
                    size="sm"
                    onClick={onToggleInspector}
                    aria-label={t('status.toggleInspector')}
                    title={t('status.toggleInspector')}
                    aria-expanded={inspectorOpen}
                    aria-controls="inspector"
                    class="ml-auto shrink-0 rounded-md p-1.5 text-dim hover:bg-raised hover:text-paper"
                  >
                    <svg
                      aria-hidden="true"
                      class="h-4 w-4"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      viewBox="0 0 24 24"
                    >
                      <rect x="3" y="4" width="18" height="16" rx="2" />
                      <path d="M15 4v16" />
                    </svg>
                  </FButton>
                )}
              </div>
              <SessionPluginsLine
                plugins={pluginEnvironment.plugins}
                loading={pluginEnvironment.loading}
                failed={pluginEnvironment.failed}
                offline={offline}
                onRetry={pluginEnvironment.retry}
              />
              {!offline && error && (
                <p role="alert" class="mt-2 text-xs text-verdict">
                  {t('records.loadFailed')}
                </p>
              )}
              {offline ? (
                <p role="status" class="mt-2 text-xs text-dim">
                  {t(connectionLabelKeys[busStatus])} · {t('connection.staleHint')}
                </p>
              ) : (
                <AgentWaitNotice agent={selectedMetadata} stale={agentSnapshot.stale} />
              )}
            </header>
          )}
          {isPrimary ? (
            <>
              <LedgerStream key={currentSessionId ?? undefined} records={records} />
              <Composer key={`composer-${currentSessionId}`} pluginEnvironment={pluginEnvironment} />
            </>
          ) : (
            <>
              <div
                class="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6"
                key={`history-${currentSessionId}-${agentId}`}
              >
                <div class="w-full min-w-0">
                  {data === null ? (
                    <p class="text-sm text-dim">
                      {offline ? (
                        t('connection.unavailable')
                      ) : error ? (
                        t('records.loadFailed')
                      ) : (
                        <BusyIndicator label={t('records.loading')} />
                      )}
                    </p>
                  ) : entries.length === 0 &&
                    !records.some((record) => !record.active && record.rewoundByTurnNumber > 0) ? (
                    <>
                      <p class="text-sm text-dim">{t('records.agentEmpty')}</p>
                      <ConversationTimeline
                        agentId={agentId ?? undefined}
                        sessionId={currentSessionId ?? undefined}
                        entries={[]}
                      />
                    </>
                  ) : (
                    <ConversationTimeline
                      agentId={agentId ?? undefined}
                      sessionId={currentSessionId ?? undefined}
                      entries={entries.slice(0, limit)}
                      records={timelineRecords}
                      running={agentRunning}
                    />
                  )}
                  {entries.length > limit && (
                    <FButton
                      variant="secondary"
                      size="sm"
                      onClick={() => (limitState.value = limitState.value + 40)}
                      class="mt-4 rounded border border-rule px-3 py-2 text-xs"
                    >
                      {t('records.loadMore', { count: entries.length - limit })}
                    </FButton>
                  )}
                  <PendingVetoCards agents={agentSnapshot.data} />
                </div>
              </div>
              {canInteract && currentSessionId !== null && agentId ? (
                <AgentComposer
                  key={`composer-${currentSessionId}-${agentId}`}
                  sessionId={currentSessionId}
                  agentId={agentId}
                  busStatus={busStatus}
                  pluginEnvironment={pluginEnvironment}
                  onSubmitted={() => {
                    const resources = sessionResources(currentSessionId);
                    resources.records.invalidate();
                    resources.agents.invalidate();
                  }}
                />
              ) : (
                <div class="border-t border-rule bg-panel px-4 py-3 text-xs text-dim">
                  <p class="mb-2">{t('conversation.agentReadOnly')}</p>
                </div>
              )}
              <div class="bg-panel px-4 pb-3 text-xs text-dim">
                <TokenUsageLine usage={tokenUsageFromHistory(records)} />
              </div>
            </>
          )}
        </>
      );
    };
  },
  {
    name: 'ConversationPane',
    props: ['selectedAgent', 'inspectorOpen', 'onToggleInspector'],
    inheritAttrs: false,
  },
);
export default ConversationPane;
