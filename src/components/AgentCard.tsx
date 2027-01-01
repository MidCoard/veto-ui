import { FButton, FDisclosure } from '@focess/ui';
import type { SessionAgent } from '../api/types';
import { useI18n } from '../i18n/I18nContext';
import { formatFullTimestamp, toDate } from '../lib/time';
import { agentWait } from '../lib/agentWait';

function agentTone(agent: SessionAgent): string {
  if (agentWait(agent) !== null) return 'attention';
  if (!agent.live || agent.state === 'TERMINATED') return 'offline';
  if (agent.state === 'INTERCEPTED' || agent.state === 'PAUSED') return 'attention';
  if (agent.state === 'RUNNING' || agent.state === 'WAITING') return 'active';
  return 'idle';
}

export default function AgentCard({
  agent,
  primaryAgentId,
  parent,
  selected,
  onSelect,
  usedTokens,
  ariaLabel,
  stale = false,
}: {
  agent: SessionAgent;
  primaryAgentId?: string | null;
  parent?: SessionAgent;
  selected: boolean;
  onSelect?: () => void;
  usedTokens: number | null;
  ariaLabel?: string;
  stale?: boolean;
}) {
  const { t, lang } = useI18n();
  const identity =
    agent.id === primaryAgentId
      ? 'primary'
      : agent.parentAgentId !== null && agent.parentCallId !== null
        ? 'tool'
        : agent.role === 'MATE'
          ? 'mate'
          : 'other';
  const wait = agentWait(agent);
  const dormantPrimary = identity === 'primary' && !agent.live && wait === null;
  const summary = (
    <>
      <div class="flex items-center gap-2.5 min-w-0">
        <span class="agent-avatar" aria-hidden="true">
          {agent.name.slice(0, 2).toUpperCase()}
        </span>
        <div class="min-w-0 flex-1">
          <h3 class="truncate text-xs font-semibold text-paper" title={agent.name}>
            {agent.name}
          </h3>
          <p class="agent-identity mt-1 text-[10px]">
            {t(`agents.identity.${identity}`)}
            {agent.role === 'LEADER' && ` · ${t('agents.role.LEADER')}`}
          </p>
        </div>
      </div>
      <div class="mt-3 flex items-center justify-between gap-2">
        <span class="agent-status">
          <span class="agent-status-light" aria-hidden="true" />
          {stale
            ? t('agents.statusUnconfirmed')
            : wait
              ? t(`agents.wait.${wait}`)
              : t(`agents.state.${dormantPrimary ? 'DORMANT' : (agent.state ?? 'UNLOADED')}`)}
        </span>
        <span class="font-mono text-[10px] text-dim" title={agent.id}>
          {agent.id.slice(0, 8)}
        </span>
      </div>
      {agent.role === 'MATE' && agent.responsibility && (
        <p class="mt-2 text-[11px] leading-relaxed text-dim line-clamp-3" title={agent.responsibility}>
          {agent.responsibility}
        </p>
      )}
      {agent.parentAgentId !== null && (
        <p
          class="text-dim mt-2 truncate text-[10px]"
          title={t('agents.childOf', { name: parent?.name ?? agent.parentAgentId })}
        >
          {t('agents.childOf', { name: parent?.name ?? agent.parentAgentId.slice(0, 8) })}
        </p>
      )}
      <p class="mt-3 border-t border-rule/50 pt-2 font-mono text-[11px] tabular-nums text-dim">
        {t('status.tokensUsed')}: {usedTokens?.toLocaleString(lang) ?? '—'}
      </p>
    </>
  );
  return (
    <li
      class="agent-card"
      data-selected={Boolean(onSelect && selected)}
      data-identity={identity}
      data-tone={stale ? 'offline' : agentTone(agent)}
    >
      {onSelect ? (
        <FButton
          variant="ghost"
          size="sm"
          aria-label={ariaLabel ?? `${t('conversation.viewAgent')}: ${agent.name}`}
          aria-pressed={selected}
          onClick={onSelect}
          class="agent-card-select block w-full p-3 text-left"
        >
          {summary}
        </FButton>
      ) : (
        <div class="agent-card-select">{summary}</div>
      )}
      <FDisclosure
        class="agent-card-details"
        summaryAttrs={{ class: 'cursor-pointer px-3 py-2.5 text-[10px] text-dim hover:bg-paper/5' }}
        summary={t('agents.details')}
      >
        <dl class="space-y-2 px-3 pb-3 text-[10px] text-dim">
          {(
            [
              ['createdAt', agent.createdAt],
              ['startedAt', agent.startedAt],
              ['endedAt', agent.endedAt],
            ] as const
          ).map(
            ([label, value]) =>
              value != null && (
                <div key={label} class="flex flex-wrap gap-x-2">
                  <dt>{t(`agents.${label}`)}</dt>
                  <dd>
                    <time datetime={toDate(value)?.toISOString()}>{formatFullTimestamp(value)}</time>
                  </dd>
                </div>
              ),
          )}
        </dl>
      </FDisclosure>
    </li>
  );
}
