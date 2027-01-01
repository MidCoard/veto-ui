import { FButton, FDisclosure, FSegmented } from '@focess/ui';
import { memoize, useSubscription } from '../../state/vue';
import { shallowRef, defineComponent } from 'vue';
import { FrontendPlugins, FrontendTool } from '../plugins/FrontendPlugins';
import { PluginText } from '../plugins/PluginReferences';
import AssistantContent from '../AssistantContent';
import type { RecordLocation } from '../../state/RecordNavigation';
import QuotationSource from './QuotationSource';
import AgentCard from '../AgentCard';
import { tokenUsageFromHistory } from '../../lib/tokenUsage';
import RequestUsage from '../RequestUsage';
import ResponseUsage from '../ResponseUsage';
import ToolOriginTag from '../ToolOriginTag';
import { modelCallUsage, type ModelCallUsage } from '../../lib/modelCallUsage';
import BusyIndicator from '../BusyIndicator';

import { ApiError } from '../../api/client';
import { useSessionResource } from '../../state/useSessionResource';
import type { SessionRecord, SessionAgent, SessionRecordsView as RecordsResponse } from '../../api/types';
import { useI18n } from '../../i18n/I18nContext';
import EntryTimestamp from '../EntryTimestamp';
import { useSessions } from '../../state/SessionContext';
import StreamingMarkdown from '../StreamingMarkdown';
import type { ToolIdentity } from '../../plugins/api';
import { PlainResultBody, ToolCallCard } from '../ledger/ToolCards';

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function shortAgent(agentId: string): string {
  return agentId === 'legacy' ? agentId : agentId.slice(0, 8);
}

interface RecordTone {
  card: string;
  dot: string;
  label: string;
}

function typeTone(type: string, success: unknown, active: boolean): RecordTone {
  if (!active) {
    return {
      card: 'border-slate-500/35 bg-slate-500/5',
      dot: 'bg-slate-500',
      label: 'text-tone-slate',
    };
  }
  if (type === 'AGENT_INIT') {
    return { card: 'border-violet-500/45 bg-violet-500/10', dot: 'bg-violet-400', label: 'text-tone-violet' };
  }
  if (type === 'USER_PROMPT') {
    return { card: 'border-sky-500/45 bg-sky-500/10', dot: 'bg-sky-400', label: 'text-tone-sky' };
  }
  if (type === 'USER_INTERRUPT') {
    return { card: 'border-pink-500/45 bg-pink-500/10', dot: 'bg-pink-400', label: 'text-tone-pink' };
  }
  if (type === 'ASSISTANT_THOUGHT') {
    return { card: 'border-indigo-500/45 bg-indigo-500/10', dot: 'bg-indigo-400', label: 'text-tone-indigo' };
  }
  if (type === 'ASSISTANT_RESPONSE') {
    return { card: 'border-paper/40 bg-paper/5', dot: 'bg-paper', label: 'text-paper' };
  }
  if (type === 'TOOL_CALL') {
    return { card: 'border-fuchsia-500/45 bg-fuchsia-500/10', dot: 'bg-fuchsia-400', label: 'text-tone-fuchsia' };
  }
  if (type === 'TOOL_RESPONSE' && success === true) {
    return { card: 'border-pass/45 bg-pass/10', dot: 'bg-pass', label: 'text-pass' };
  }
  if (type === 'TOOL_RESPONSE' && success === false) {
    return { card: 'border-verdict/45 bg-verdict/10', dot: 'bg-verdict', label: 'text-verdict' };
  }
  if (type === 'TOOL_RESPONSE') {
    return { card: 'border-amber-400/45 bg-amber-400/10', dot: 'bg-amber-400', label: 'text-tone-amber' };
  }
  if (type === 'REWIND') {
    return {
      card: 'border-dashed border-slate-400/45 bg-slate-500/10',
      dot: 'bg-slate-400',
      label: 'text-tone-slate',
    };
  }
  if (type === 'RUNTIME_EVENT' || type === 'MONITOR_EVENT')
    return { card: 'border-teal-400/40 bg-teal-400/5', dot: 'bg-teal-400', label: 'text-tone-teal' };
  if (type === 'COMPACTION_SUMMARY') {
    return { card: 'border-blue-400/45 bg-blue-500/10', dot: 'bg-blue-400', label: 'text-tone-blue' };
  }
  return { card: 'border-rule bg-panel', dot: 'bg-dim', label: 'text-paper' };
}

const ExactPayload = ({ label, value, open = false }: { label: string; value: string; open?: boolean }) => (
  <FDisclosure
    open={open}
    class="group mt-3"
    summaryAttrs={{
      class:
        'cursor-pointer select-none font-mono text-[11px] uppercase tracking-[0.12em] text-dim hover:text-paper',
    }}
    summary={label}
  >
    <div class="mt-2">
      <PlainResultBody text={value} />
    </div>
  </FDisclosure>
);

const SystemPromptPayload = defineComponent(
  (props: { label: string; value: string }) => {
    const modeState = shallowRef<'markdown' | 'raw'>('markdown');
    const expandedState = shallowRef(false);
    return () => {
      const { label, value } = props;

      const { t } = useI18n();
      const mode = modeState.value;
      const expanded = expandedState.value;
      return (
        <FDisclosure
          class="group mt-3"
          onToggle={(event: Event) => (expandedState.value = (event.currentTarget as HTMLDetailsElement).open)}
          summaryAttrs={{
            class:
              'cursor-pointer select-none font-mono text-[11px] uppercase tracking-[0.12em] text-dim hover:text-paper',
          }}
          summary={label}
        >
          {expanded && (
            <div class="mt-2 overflow-hidden rounded-md border border-rule code-surface bg-codebg">
              <div class="record-display flex justify-end border-b border-rule bg-raised/40 px-3 py-2">
                <FSegmented
                  label={t('records.systemPromptDisplay')}
                  modelValue={mode}
                  options={[
                    { value: 'markdown', label: t('records.markdownView') },
                    { value: 'raw', label: t('records.rawView') },
                  ]}
                  onUpdate:modelValue={(next: string | number) => {
                    if (next === 'raw' || next === 'markdown') modeState.value = next;
                  }}
                />
              </div>
              {mode === 'markdown' ? (
                <div class="max-h-[40rem] overflow-auto px-5 py-4 text-sm">
                  <StreamingMarkdown content={value} />
                </div>
              ) : (
                <PlainResultBody text={value} />
              )}
            </div>
          )}
        </FDisclosure>
      );
    };
  },
  { name: 'SystemPromptPayload', props: ['label', 'value'], inheritAttrs: false },
);

type ToolResultPresentation = RecordsResponse['toolResultPresentation'];

interface DetailedToolResult {
  status: string;
  format: string;
  content: string;
  errorCode: string;
  exactModelContent: string | null;
}

function detailedToolResult(payload: Record<string, unknown>): DetailedToolResult {
  const storedContent = stringValue(payload.content);
  try {
    const parsed = JSON.parse(storedContent) as Record<string, unknown>;
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      typeof parsed.status === 'string' &&
      typeof parsed.format === 'string' &&
      typeof parsed.content === 'string' &&
      'errorCode' in parsed
    ) {
      return {
        status: parsed.status,
        format: parsed.format,
        content: parsed.content,
        errorCode: stringValue(parsed.errorCode),
        exactModelContent: storedContent,
      };
    }
  } catch {}
  return {
    status: stringValue(payload.status) || 'unknown',
    format: stringValue(payload.format) || 'unknown',
    content: storedContent,
    errorCode: stringValue(payload.errorCode),
    exactModelContent: null,
  };
}

const RecordBody = ({
  record,
  toolResultPresentation,
  identity,
}: {
  record: SessionRecord;
  toolResultPresentation: ToolResultPresentation;
  identity?: ToolIdentity;
}) => {
  const { t } = useI18n();
  const payload = record.payload;
  switch (record.type) {
    case 'AGENT_INIT': {
      const role = stringValue(payload.role);
      const showRole = role !== '' && role.toLowerCase() !== 'legacy';
      return (
        <div>
          <div class="flex flex-wrap items-center gap-2 text-xs text-dim">
            {showRole && (
              <>
                <span class="rounded-full border border-violet-400/35 bg-violet-400/10 px-2 py-0.5 font-mono uppercase tracking-wider text-tone-violet">
                  {role}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>
              {t('records.provider')}: {stringValue(payload.provider) || '—'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {t('records.model')}: {stringValue(payload.model) || '—'}
            </span>
          </div>
          <SystemPromptPayload label={t('records.openSystemPrompt')} value={stringValue(payload.system_prompt)} />
        </div>
      );
    }
    case 'USER_PROMPT':
      return (
        <p class="whitespace-pre-wrap text-sm leading-6">
          <PluginText text={stringValue(payload.content)} />
        </p>
      );
    case 'USER_INTERRUPT':
      return <p class="whitespace-pre-wrap text-sm leading-6">{stringValue(payload.feedback)}</p>;
    case 'ASSISTANT_THOUGHT':
      return (
        <AssistantContent raw={stringValue(payload.response)} plainText={payload.response_format === 'text'} />
      );
    case 'ASSISTANT_RESPONSE':
      return (
        <p class="whitespace-pre-wrap text-sm leading-6">
          <PluginText text={stringValue(payload.content)} />
        </p>
      );
    case 'EXECUTION_ERROR':
      return (
        <p class="whitespace-pre-wrap break-words text-sm leading-6 text-verdict">
          <PluginText text={stringValue(payload.content)} />
        </p>
      );
    case 'TOOL_CALL':
      return (
        <ToolCallCard
          toolName={stringValue(payload.tool_name)}
          pluginId={stringValue(payload.plugin_id) || undefined}
          localId={stringValue(payload.tool_local_id) || undefined}
          args={
            payload.args !== null && typeof payload.args === 'object' && !Array.isArray(payload.args)
              ? (payload.args as Record<string, unknown>)
              : undefined
          }
        />
      );
    case 'TOOL_RESPONSE': {
      const detailedMode = toolResultPresentation === 'DETAILED';
      const result = detailedToolResult(payload);
      return (
        <div>
          <div class="mb-2 font-mono text-[11px] uppercase tracking-wider text-dim">
            {payload.success === true
              ? t('records.success')
              : payload.success === false
                ? t('records.failed')
                : t('records.unknownToolStatus')}
          </div>
          {detailedMode && (
            <dl class="mb-3 grid gap-2 font-mono text-[11px] sm:grid-cols-3">
              <div class="rounded-md border border-rule bg-ink/45 px-3 py-2">
                <dt class="uppercase tracking-wider text-dim">{t('records.status')}</dt>
                <dd class="mt-1 text-paper">{result.status}</dd>
              </div>
              <div class="rounded-md border border-rule bg-ink/45 px-3 py-2">
                <dt class="uppercase tracking-wider text-dim">{t('records.format')}</dt>
                <dd class="mt-1 text-paper">{result.format}</dd>
              </div>
              <div class="rounded-md border border-rule bg-ink/45 px-3 py-2">
                <dt class="uppercase tracking-wider text-dim">{t('records.errorCode')}</dt>
                <dd class="mt-1 text-paper">{result.errorCode || '—'}</dd>
              </div>
            </dl>
          )}
          <div class={detailedMode ? 'rounded-md border border-rule code-surface bg-codebg p-3' : ''}>
            {detailedMode && (
              <div class="mb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-dim">
                {t('records.content')}
              </div>
            )}
            <FrontendTool
              {...identity}
              kind="result"
              text={stringValue(payload.content)}
              success={typeof payload.success === 'boolean' ? payload.success : undefined}
              fallback={<PlainResultBody text={detailedMode ? result.content : stringValue(payload.content)} />}
            />
          </div>
          {payload.approval != null && (
            <ExactPayload label={t('records.approvalReceipt')} value={JSON.stringify(payload.approval, null, 2)} />
          )}
          {detailedMode && result.exactModelContent !== null && (
            <ExactPayload label={t('records.rawPayload')} value={result.exactModelContent} />
          )}
        </div>
      );
    }
    case 'REWIND':
      return (
        <div class="flex flex-wrap items-center gap-3 text-sm">
          <span>
            {t(payload.record_index === undefined ? 'records.rewindFrom' : 'records.rewindRecordFrom', {
              index: Number(payload.record_index ?? payload.from_index ?? 0),
            })}
          </span>
          <span class="rounded-full border border-rule bg-raised px-2 py-0.5 font-mono text-xs text-dim">
            {t('records.removed', { count: record.rewoundRecords })}
          </span>
          {stringValue(payload.content) !== '' && (
            <ExactPayload label={t('records.reinjectedContent')} value={stringValue(payload.content)} />
          )}
        </div>
      );
    case 'RUNTIME_EVENT':
    case 'MONITOR_EVENT':
    case 'COMPACTION_SUMMARY':
      return <ExactPayload label={t('records.compactionSummary')} value={stringValue(payload.content)} open />;
    default:
      return <ExactPayload label={t('records.rawPayload')} value={json(payload)} open />;
  }
};

const RecordCard = defineComponent(
  (props: {
    record: SessionRecord;
    toolResultPresentation: ToolResultPresentation;
    identity?: ToolIdentity;
    location?: RecordLocation;
    calls: Map<string, ModelCallUsage>;
  }) => {
    const rawState = shallowRef(false);
    return () => {
      const { record, toolResultPresentation, identity, location, calls } = props;

      const { t } = useI18n();
      const raw = rawState.value;
      const isTool = record.type === 'TOOL_CALL' || record.type === 'TOOL_RESPONSE';
      const tone = typeTone(record.type, record.payload.success, record.active);
      const responseUsage = calls.get(stringValue(record.payload.model_call_id));
      const requestMeasurements = (Array.isArray(record.llmUsage) ? record.llmUsage : []).map(
        (usage) =>
          (usage && typeof usage === 'object' && typeof (usage as ModelCallUsage).modelCallId === 'string'
            ? (calls.get((usage as ModelCallUsage).modelCallId) ?? usage)
            : usage) as ModelCallUsage,
      );
      return (
        <li class={`relative pl-10 ${record.active ? '' : 'opacity-60'}`}>
          <span class={`absolute left-[0.42rem] top-5 h-2.5 w-2.5 rounded-full border-2 border-ink ${tone.dot}`} />
          <article
            data-record-state={record.active ? 'active' : 'rewound'}
            class={`relative overflow-hidden rounded-lg border p-4 ${tone.card}`}
          >
            {!record.active && (
              <div class="mb-3 flex justify-end">
                <span class="rounded-full border border-slate-500/50 bg-ink px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-tone-slate no-underline">
                  {record.rewoundByTurnNumber > 0
                    ? t('records.rewoundBy', {
                        turn: String(record.rewoundByTurnNumber).padStart(2, '0'),
                      })
                    : t('records.superseded')}
                </span>
              </div>
            )}
            <div class={record.active ? '' : 'line-through decoration-slate-400/70 decoration-2'}>
              {typeof record.payload.restored_from_turn === 'number' && (
                <p class="mb-2 text-xs text-dim">
                  {t('records.restoredFrom', { index: record.payload.restored_from_turn })}
                </p>
              )}
              <header class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span class={`font-display text-[11px] font-bold uppercase tracking-[0.14em] ${tone.label}`}>
                  {record.type}
                </span>
                <span class="font-mono text-[11px] text-dim">T-{String(record.turnNumber).padStart(2, '0')}</span>
                <span class="font-mono text-[11px] text-dim" title={record.agentId}>
                  {t('records.agent')} {shortAgent(record.agentId)}
                </span>
                <ToolOriginTag origin={record.payload.tool_origin} pluginId={record.payload.plugin_id} />
                {record.payload.restored_from_turn === undefined &&
                  (record.type === 'USER_PROMPT' || record.type === 'TOOL_RESPONSE') && (
                    <RequestUsage measurements={requestMeasurements} />
                  )}
                {(record.type === 'TOOL_CALL' || record.type === 'ASSISTANT_RESPONSE') && (
                  <ResponseUsage
                    usage={responseUsage}
                    runtimeOutputTokens={record.payload.runtimeOutputTokens === 0 ? 0 : undefined}
                  />
                )}
                <span class="ml-auto">
                  <EntryTimestamp value={record.timestamp} />
                </span>
              </header>
              {isTool && (
                <div class="record-display mb-3">
                  <FSegmented
                    label={t('records.toolDisplay') + ' ' + record.type}
                    modelValue={raw ? 'raw' : 'rendered'}
                    options={[
                      { value: 'rendered', label: t('records.renderedView') },
                      { value: 'raw', label: t('records.rawView') },
                    ]}
                    onUpdate:modelValue={(next: string | number) => (rawState.value = next === 'raw')}
                  />
                </div>
              )}
              {location && <QuotationSource record={record} location={location} />}
              {isTool && raw ? (
                <PlainResultBody text={json(record.payload)} />
              ) : (
                <RecordBody record={record} toolResultPresentation={toolResultPresentation} identity={identity} />
              )}
            </div>
          </article>
        </li>
      );
    };
  },
  {
    name: 'RecordCard',
    props: ['record', 'toolResultPresentation', 'identity', 'location', 'calls'],
    inheritAttrs: false,
  },
);

const EmptyRecords = ({ text }: { text: string }) => (
  <div class="flex flex-1 items-center justify-center p-8 text-center text-sm text-dim">{text}</div>
);

export function recordToolIdentities(records: SessionRecord[]) {
  const calls = new Map<string, ToolIdentity>();
  const identities = new Map<SessionRecord, ToolIdentity>();
  for (const record of records) {
    const callId = stringValue(record.payload.call_id);
    if (!callId) continue;
    const key = JSON.stringify([record.agentId, callId]);
    if (record.type === 'TOOL_CALL')
      calls.set(key, {
        toolName: stringValue(record.payload.tool_name),
        pluginId: stringValue(record.payload.plugin_id) || undefined,
        localId: stringValue(record.payload.tool_local_id) || undefined,
      });
    if (record.type === 'TOOL_RESPONSE')
      identities.set(record, calls.get(key) ?? { toolName: stringValue(record.payload.tool_name) });
  }
  return identities;
}

const RecordTimeline = defineComponent(
  (props: { records: SessionRecord[]; presentation: ToolResultPresentation; location?: RecordLocation }) => {
    const limitState = shallowRef(40);
    const cacheCalls = memoize();
    const cacheToolNames = memoize();
    return () => {
      const { records, presentation, location } = props;

      const limit = limitState.value;
      const calls = cacheCalls(() => modelCallUsage(records), [records]);
      const { t } = useI18n();
      const targetIndex = location
        ? records.findIndex((record) => record.turnNumber === location.turn && record.agentId === location.agent)
        : -1;
      const shown = Math.max(limit, targetIndex + 1);
      const toolNames = cacheToolNames(() => recordToolIdentities(records), [records]);
      return (
        <div class="min-w-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
          <ol class="relative mx-auto max-w-5xl space-y-4 before:absolute before:bottom-5 before:left-[0.7rem] before:top-5 before:w-px before:bg-rule">
            {records.slice(0, shown).map((record) => (
              <RecordCard
                key={`${record.agentId}-${record.turnNumber}`}
                record={record}
                calls={calls}
                toolResultPresentation={presentation}
                identity={toolNames.get(record)}
                location={
                  location?.turn === record.turnNumber && location.agent === record.agentId ? location : undefined
                }
              />
            ))}
          </ol>
          {location && targetIndex < 0 && <p role="alert">{t('quote.sourceChanged')}</p>}
          {records.length > shown && (
            <FButton
              variant="secondary"
              size="sm"
              onClick={() => (limitState.value = shown + 40)}
              class="mx-auto mt-5 block rounded-md border border-rule bg-panel px-4 py-2 text-sm text-paper"
            >
              {t('records.loadMore', { count: records.length - shown })}
            </FButton>
          )}
        </div>
      );
    };
  },
  { name: 'RecordTimeline', props: ['records', 'presentation', 'location'], inheritAttrs: false },
);

const SessionRecordsPage = defineComponent(
  (props: { location?: RecordLocation }) => {
    const readRecordSnapshot = useSessionResource();
    const readAgentSnapshot = useSessionResource();
    const selectedAgentState = shallowRef(props.location?.agent ?? '');
    const selectLocation = useSubscription();
    const cacheAgents = memoize();
    const cacheRecordsByAgent = memoize();
    const cacheRosterById = memoize();
    return () => {
      const { location } = props;

      const { currentSessionId, sessions } = useSessions();
      const { t } = useI18n();
      const recordSnapshot = readRecordSnapshot(currentSessionId, 'records');
      const agentSnapshot = readAgentSnapshot(currentSessionId, 'agents');
      const data = recordSnapshot.data;
      const roster = agentSnapshot.data ?? [];
      const loading = recordSnapshot.loading;
      const cause = recordSnapshot.error ?? agentSnapshot.error;
      const error = cause === null ? null : cause instanceof ApiError ? cause.message : t('records.loadFailed');
      const selectedAgent = selectedAgentState.value;
      selectLocation(() => {
        selectedAgentState.value = location?.agent ?? '';
      }, [currentSessionId, location]);

      const agents = cacheAgents(() => {
        const entries = new Map(roster.map((agent) => [agent.id, agent.name]));
        for (const record of data?.records ?? []) {
          if (!entries.has(record.agentId)) entries.set(record.agentId, shortAgent(record.agentId));
        }
        return [...entries].map(([id, name]) => ({ id, name }));
      }, [data, roster]);
      const primaryAgentId = sessions.find((session) => session.id === currentSessionId)?.primaryAgentId;
      const activeAgentId = agents.some((agent) => agent.id === selectedAgent)
        ? selectedAgent
        : agents.some((agent) => agent.id === primaryAgentId)
          ? primaryAgentId
          : agents[0]?.id;
      const recordsByAgent = cacheRecordsByAgent(() => {
        const groups = new Map<string, SessionRecord[]>();
        for (const record of data?.records ?? []) {
          const group = groups.get(record.agentId) ?? [];
          group.push(record);
          groups.set(record.agentId, group);
        }
        return groups;
      }, [data]);
      const rosterById = cacheRosterById(() => new Map(roster.map((agent) => [agent.id, agent])), [roster]);
      const visibleRecords = recordsByAgent.get(activeAgentId ?? '') ?? [];

      if (currentSessionId === null) return <EmptyRecords text={t('records.noSession')} />;

      return (
        <section class="flex min-h-0 flex-1 flex-col bg-ink">
          <header class="shrink-0 border-b border-rule bg-panel px-4 py-4 md:px-8">
            <div class="mx-auto flex max-w-5xl flex-wrap items-start gap-4">
              <div class="min-w-0 flex-1">
                <p class="font-display text-[11px] uppercase tracking-[0.16em] text-accent">
                  {t('records.eyebrow')}
                </p>
                <h1 class="mt-1 truncate font-display text-xl font-bold text-paper">
                  {sessions.find((session) => session.id === currentSessionId)?.name}
                </h1>
              </div>
            </div>
            {data !== null && (
              <>
                <div class="mx-auto mt-4 flex max-w-5xl flex-wrap gap-2 font-mono text-[11px] text-dim">
                  <span class="rounded-full border border-rule px-2.5 py-1">
                    {t('records.visible', { count: visibleRecords.filter((record) => record.active).length })}
                  </span>
                  <span class="rounded-full border border-rule px-2.5 py-1">
                    {t('records.raw', { count: visibleRecords.length })}
                  </span>
                  <span class="rounded-full border border-rule px-2.5 py-1">
                    {t('records.agents', { count: agents.length })}
                  </span>
                  {data.toolResultPresentation === 'DETAILED' && (
                    <span class="rounded-full border border-blue-400/35 bg-blue-400/10 px-2.5 py-1 text-tone-blue">
                      {t('records.toolResultFeature')}
                    </span>
                  )}
                </div>
              </>
            )}
          </header>

          {error !== null && (
            <div class="border-b border-verdict/30 bg-verdict/10 px-8 py-2 text-sm text-verdict">{error}</div>
          )}
          <div class="flex min-h-0 flex-1 flex-col xl:flex-row">
            <nav
              aria-label={t('records.selectAgent')}
              class="shrink-0 border-b border-rule bg-panel p-3 xl:order-last xl:w-80 xl:overflow-y-auto xl:border-b-0 xl:border-l"
            >
              <h2 class="mb-3 text-[10px] font-semibold tracking-widest text-dim">{t('agents.title')}</h2>
              <ul class="flex gap-2.5 overflow-x-auto [&>li]:min-w-64 xl:flex-col xl:overflow-x-visible xl:[&>li]:min-w-0">
                {agents.map((agent) => {
                  const metadata = rosterById.get(agent.id);
                  const identity =
                    agent.id === primaryAgentId
                      ? 'primary'
                      : metadata?.parentAgentId != null && metadata.parentCallId != null
                        ? 'tool'
                        : metadata?.role === 'MATE'
                          ? 'mate'
                          : 'other';
                  const cardAgent: SessionAgent = metadata ?? {
                    ...agent,
                    role: null,
                    state: null,
                    parentAgentId: null,
                    parentCallId: null,
                    live: false,
                    createdAt: null,
                    startedAt: null,
                    endedAt: null,
                  };
                  return (
                    <AgentCard
                      key={agent.id}
                      agent={cardAgent}
                      primaryAgentId={primaryAgentId}
                      parent={rosterById.get(cardAgent.parentAgentId ?? '')}
                      selected={activeAgentId === agent.id}
                      onSelect={() => (selectedAgentState.value = agent.id)}
                      ariaLabel={`${agent.name} ${t(`agents.identity.${identity}`)}`}
                      usedTokens={
                        tokenUsageFromHistory(
                          [...(recordsByAgent.get(agent.id) ?? [])].sort((a, b) => a.turnNumber - b.turnNumber),
                        ).total
                      }
                    />
                  );
                })}
              </ul>
            </nav>
            {loading && data === null ? (
              <div class="flex flex-1 items-center justify-center p-8 text-sm text-dim">
                <BusyIndicator label={t('records.loading')} />
              </div>
            ) : data === null || visibleRecords.length === 0 ? (
              <EmptyRecords text={t(activeAgentId === undefined ? 'records.empty' : 'records.agentEmpty')} />
            ) : (
              <FrontendPlugins
                key={`${currentSessionId}-${activeAgentId}`}
                session={currentSessionId}
                agent={activeAgentId ?? undefined}
              >
                <RecordTimeline
                  records={visibleRecords}
                  presentation={data.toolResultPresentation}
                  location={location?.agent === activeAgentId ? location : undefined}
                />
              </FrontendPlugins>
            )}
          </div>
        </section>
      );
    };
  },
  { name: 'SessionRecordsPage', props: ['location'], inheritAttrs: false },
);

export default function SessionRecordsView({ location }: { location?: RecordLocation } = {}) {
  const { currentSessionId } = useSessions();
  return (
    <SessionRecordsPage
      key={currentSessionId ?? ''}
      location={location?.session === currentSessionId ? location : undefined}
    />
  );
}
