import { useSubscription } from '../../state/vue';
import { shallowRef, defineComponent } from 'vue';
import { agentWait } from '../../lib/agentWait';
import { useSessionResource } from '../../state/useSessionResource';
import type { SessionRecord } from '../../api/types';
import ConversationTimeline from './ConversationTimeline';

import { useI18n } from '../../i18n/I18nContext';
import type { Translate } from '../../i18n/I18nContext';
import type { LedgerEntry } from '../../state/ledger';
import { useSessions } from '../../state/SessionContext';
import { PendingVetoCards } from './VetoPromptCard';

/**
 * LedgerStream — the center column. Follows new entries while at the bottom.
 * The empty ledger invites the first prompt. While the agent runs, a live
 * WorkingIndicator streams at the bottom (like Claude Code's activity line) —
 * the ledger itself, not the input field, shows the run is alive.
 */

/** Compact elapsed label: 75 → "1:15", 8 → "0:08". */
function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Derive the live activity label from the newest ledger entry. */
function activityLabel(last: LedgerEntry | undefined, t: Translate): string {
  if (last === undefined) return t('ledger.working');
  if (last.kind === 'tool_call' && last.toolName !== undefined) {
    return t('ledger.runningTool', { tool: last.toolName });
  }
  if (last.kind === 'thought') return t('ledger.thinking');
  return t('ledger.working');
}

/**
 * The live "agent is working" line. Rendered only while the run is in flight
 * and no veto is parked (a parked veto's own card is the indicator then).
 */
const WorkingIndicator = ({ waiting }: { waiting: boolean }) => {
  const { pending, elapsedSeconds, entries, vetoes, busStatus } = useSessions();
  const { t } = useI18n();
  if (waiting || busStatus !== 'connected' || !pending || vetoes.length > 0) return null;
  const label = activityLabel(entries[entries.length - 1], t);
  return (
    <div class="ledger-enter flex gap-3 py-2 items-center">
      <span class="w-12 shrink-0" aria-hidden="true" />
      <span class="relative flex h-2 w-2 shrink-0" aria-hidden="true">
        <span class="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-accent opacity-60" />
        <span class="relative inline-flex rounded-full h-2 w-2 bg-accent" />
      </span>
      <span class="font-mono text-[11px] tracking-wider text-accent">
        <span role="status">{label}</span> · {formatElapsed(elapsedSeconds)}
      </span>
    </div>
  );
};

/** Empty state: the ledger's first line, waiting to be written. */
const EmptyLedger = ({ title, hint }: { title: string; hint: string }) => (
  <div class="flex-1 flex items-center justify-center px-6">
    <div class="w-full max-w-sm">
      <div class="flex items-center gap-3 font-mono text-[11px] tracking-widest text-dim">
        <span aria-hidden="true">◇</span>
        <span class="flex-1 border-t border-dashed border-rule" aria-hidden="true" />
      </div>
      <div class="py-6 text-center space-y-2">
        <p class="text-paper/85">{title}</p>
        <p class="text-dim text-sm leading-relaxed">{hint}</p>
      </div>
      <div class="border-t border-dashed border-rule" aria-hidden="true" />
    </div>
  </div>
);

const LedgerStream = defineComponent(
  (props: { records?: SessionRecord[] }) => {
    const readHistory = useSessionResource();
    const readAgentSnapshot = useSessionResource();
    const scrollContainer = shallowRef<HTMLDivElement | null>(null);
    let followLatest = true;
    const scrollToLatest = useSubscription();
    return () => {
      const { records = [] } = props;

      const { currentSessionId, entries, vetoes, pending, busStatus, sessions } = useSessions();
      const { t } = useI18n();
      const history = readHistory(currentSessionId, 'history');
      const agentSnapshot = readAgentSnapshot(currentSessionId, 'agents');
      const primaryId = sessions.find((session) => session.id === currentSessionId)?.primaryAgentId;
      const waiting = agentWait(agentSnapshot.data?.find((agent) => agent.id === primaryId)) !== null;
      const offline = busStatus !== 'connected';

      // The working indicator appears/disappears with the run state too — scroll on it.
      const showWorking = !waiting && !offline && pending && vetoes.length === 0;

      scrollToLatest(() => {
        const container = scrollContainer.value;
        if (!container) {
          followLatest = true;
        } else if (followLatest) {
          container.scrollTop = container.scrollHeight;
        }
      }, [entries, records, vetoes, showWorking]);

      if (currentSessionId === null) {
        return <EmptyLedger title={t('ledger.noSessionTitle')} hint={t('ledger.noSessionHint')} />;
      }

      if (
        entries.length === 0 &&
        vetoes.length === 0 &&
        !records.some((record) => !record.active && record.rewoundByTurnNumber > 0)
      ) {
        return (
          <>
            <EmptyLedger
              title={t(
                offline
                  ? 'connection.unavailable'
                  : history.error !== null
                    ? 'records.loadFailed'
                    : history.loading
                      ? 'records.loading'
                      : pending
                        ? 'ledger.working'
                        : 'ledger.emptyTitle',
              )}
              hint={t(
                offline
                  ? 'connection.draftHint'
                  : history.error !== null
                    ? 'connection.retryHint'
                    : history.loading || pending
                      ? 'ledger.loadingHint'
                      : 'ledger.emptyHint',
              )}
            />
            <ConversationTimeline agentId={primaryId ?? undefined} sessionId={currentSessionId} entries={[]} />
          </>
        );
      }

      // A parked veto renders even on an empty ledger: the agent can intercept the
      // very first tool call before any entry lands.
      return (
        <div
          ref={scrollContainer}
          class="min-h-0 flex-1 overflow-y-auto px-4 md:px-6 py-4"
          onScroll={(event: Event) => {
            const container = event.currentTarget as HTMLDivElement;
            followLatest = container.scrollHeight - container.clientHeight - container.scrollTop <= 32;
          }}
        >
          <div class="w-full min-w-0">
            <ConversationTimeline
              agentId={primaryId ?? undefined}
              sessionId={currentSessionId}
              entries={entries}
              records={records}
              running={showWorking}
            />
            <PendingVetoCards agents={agentSnapshot.data} />
            <WorkingIndicator waiting={waiting} />
          </div>
        </div>
      );
    };
  },
  { name: 'LedgerStream', props: ['records'], inheritAttrs: false },
);

export default LedgerStream;
