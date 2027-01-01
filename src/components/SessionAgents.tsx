import { useSubscription, memoize } from '../state/vue';
import { defineComponent } from 'vue';
import BusyIndicator from './BusyIndicator';

import type { SessionRecord } from '../api/types';
import { useSessionResource } from '../state/useSessionResource';
import { tokenUsageFromHistory } from '../lib/tokenUsage';
import { useI18n } from '../i18n/I18nContext';
import { useSessions } from '../state/SessionContext';
import AgentCard from './AgentCard';

const NO_RECORDS: SessionRecord[] = [];

const SessionAgents = defineComponent(
  (props: {
    onSelectAgent?: (id: string | null) => void;
    selectedAgent?: string | null;
    onCount?: (count: number | null) => void;
  }) => {
    const readAgentSnapshot = useSessionResource();
    const readRecordSnapshot = useSessionResource();
    const reportAgentCount = useSubscription();
    const cacheUsages = memoize();
    return () => {
      const { onSelectAgent, selectedAgent, onCount } = props;

      const { currentSessionId, sessions, busStatus } = useSessions();
      const { t } = useI18n();
      const agentSnapshot = readAgentSnapshot(currentSessionId, 'agents');
      const recordSnapshot = readRecordSnapshot(currentSessionId, 'records');
      const agents = agentSnapshot.data;
      const records = recordSnapshot.data?.records ?? NO_RECORDS;
      const failed =
        agentSnapshot.error !== null ||
        recordSnapshot.error !== null ||
        (busStatus !== undefined && busStatus !== 'connected');
      reportAgentCount(() => {
        onCount?.(currentSessionId === null ? 0 : failed || agents === null ? null : agents.length);
      }, [currentSessionId, failed, agents, onCount]);
      const usages = cacheUsages(() => {
        const byAgent = new Map<string, SessionRecord[]>();
        for (const record of records) {
          const group = byAgent.get(record.agentId) ?? [];
          group.push(record);
          byAgent.set(record.agentId, group);
        }
        return new Map(
          [...byAgent].map(([id, turns]) => [
            id,
            tokenUsageFromHistory(turns.sort((a, b) => a.turnNumber - b.turnNumber)).total,
          ]),
        );
      }, [records]);
      if (currentSessionId === null) return null;
      const primaryAgentId = sessions.find((session) => session.id === currentSessionId)?.primaryAgentId;
      const active =
        agents?.filter(
          (agent) => agent.live && agent.state !== null && !['IDLE', 'TERMINATED'].includes(agent.state),
        ).length ?? 0;

      return (
        <section class="agent-window" aria-label={t('agents.title')}>
          <header class="agent-window-header">
            <div class="flex items-center gap-2 text-paper">
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
              >
                <rect x="4" y="6" width="16" height="14" rx="4" />
                <path d="M12 2v4M8 11v3m8-3v3M9 17h6" />
              </svg>
              <h2 class="text-xs font-semibold tracking-wide">{t('agents.title')}</h2>
            </div>
            <p class="mt-2 font-mono text-[10px] text-dim">
              {agents !== null && !failed && !agentSnapshot.stale
                ? t('agents.count', { active, total: agents.length })
                : ''}
            </p>
          </header>
          <div class="agent-window-body" tabindex={0} aria-label={t('agents.title')}>
            {failed && (
              <p role="alert" class="mt-2 text-xs text-verdict">
                {t('agents.unavailable')}
              </p>
            )}
            {agents === null ? (
              !failed && (
                <p class="mt-2 text-xs text-dim">
                  <BusyIndicator label={t('app.loading')} />
                </p>
              )
            ) : agents.length === 0 ? (
              <p class="mt-2 text-xs text-dim">{t('agents.empty')}</p>
            ) : (
              <ul class="flex flex-col gap-2.5" aria-label={t('agents.title')}>
                {[...agents]
                  .sort((a, b) => Number(b.live) - Number(a.live))
                  .map((agent) => {
                    return (
                      <AgentCard
                        key={agent.id}
                        agent={agent}
                        stale={failed || agentSnapshot.stale}
                        primaryAgentId={primaryAgentId}
                        parent={agents.find((candidate) => candidate.id === agent.parentAgentId)}
                        selected={selectedAgent == null ? agent.id === primaryAgentId : selectedAgent === agent.id}
                        onSelect={
                          onSelectAgent
                            ? () => onSelectAgent(agent.id === primaryAgentId ? null : agent.id)
                            : undefined
                        }
                        usedTokens={usages.get(agent.id) ?? null}
                      />
                    );
                  })}
              </ul>
            )}
          </div>
        </section>
      );
    };
  },
  { name: 'SessionAgents', props: ['onSelectAgent', 'selectedAgent', 'onCount'], inheritAttrs: false },
);

export default SessionAgents;
