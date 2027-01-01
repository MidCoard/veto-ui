import { FButton } from '@focess/ui';
import { memoize } from '../state/vue';
import { shallowRef, defineComponent } from 'vue';

import { ApiError } from '../api/client';
import { getBackendAddress } from '../config/backend';
import { useI18n } from '../i18n/I18nContext';
import type { Translate } from '../i18n/I18nContext';
import { formatTimestamp } from '../lib/time';
import { formatRoots, groupSessionsByWorkspace } from '../lib/workspaces';
import { useSessions } from '../state/SessionContext';
import type { SessionWorkState } from '../state/SessionContext';

/** Workspace cards contain compact session cards and inline delete confirmation. */

const ledStyles: Record<SessionWorkState, string> = {
  working: 'bg-accent animate-pulse',
  awaiting: 'bg-verdict animate-pulse',
  idle: 'bg-pass/50',
};

const ledLabelKeys = {
  working: 'rail.ledWorking',
  awaiting: 'rail.ledAwaiting',
  idle: 'rail.ledIdle',
} as const;

function errorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError) return error.message;
  return t('error.backendUnreachable', { address: getBackendAddress() });
}

const SessionRail = defineComponent(
  (props: { onNewSession: () => void; onSelectSession?: () => void; creating?: boolean }) => {
    const confirmingDeleteState = shallowRef<string | null>(null);
    const deletingState = shallowRef(false);
    const deleteErrorState = shallowRef<string | null>(null);
    let deleteTrigger: HTMLElement | null = null;
    const cacheWorkspaceGroups = memoize();
    const collapsedWorkspacesState = shallowRef<Set<string>>(new Set());
    return () => {
      const { onNewSession, onSelectSession, creating = false } = props;

      const { sessions, currentSessionId, select, remove, sessionStates, busStatus } = useSessions();
      const { t } = useI18n();
      const offline = busStatus !== undefined && busStatus !== 'connected';

      const confirmingDelete = confirmingDeleteState.value;
      const deleteError = deleteErrorState.value;

      const { workspaceGroups, duplicateNames } = cacheWorkspaceGroups(() => {
        const seen = new Set<string>();
        const duplicateNames = new Set<string>();
        for (const { name } of sessions) {
          if (seen.has(name)) duplicateNames.add(name);
          seen.add(name);
        }
        return { workspaceGroups: groupSessionsByWorkspace(sessions), duplicateNames };
      }, [sessions]);
      const collapsedWorkspaces = collapsedWorkspacesState.value;

      const handleDelete = async (sessionId: string): Promise<void> => {
        if (deletingState.value) return;
        deletingState.value = true;
        deleteErrorState.value = null;
        try {
          await remove(sessionId);
          confirmingDeleteState.value = null;
        } catch (error) {
          deleteErrorState.value = errorText(error, t);
        } finally {
          deletingState.value = false;
        }
      };

      return (
        <div class="flex flex-col h-full bg-panel">
          <div class="hidden md:flex items-center justify-between px-3 h-12 border-b border-rule shrink-0">
            <span class="font-display text-[11px] uppercase tracking-[0.14em] text-dim">{t('rail.sessions')}</span>
          </div>
          <div class="shrink-0 px-3 pt-3">
            <FButton
              size="md"
              variant={creating ? 'primary' : 'secondary'}
              onClick={onNewSession}
              aria-pressed={creating}
              class="w-full"
            >
              <span aria-hidden="true" class="text-lg leading-none">
                +
              </span>
              {t('rail.newSession')}
            </FButton>
          </div>

          {deleteError !== null && (
            <p role="alert" class="mx-3 mt-2 text-xs text-verdict border border-verdict/40 rounded-md px-2 py-1.5">
              {deleteError}
            </p>
          )}

          <ul class="min-h-0 flex-1 overflow-y-auto p-2 divide-y divide-rule">
            {sessions.length === 0 && <li class="px-3 py-4 text-sm text-dim">{t('rail.empty')}</li>}
            {workspaceGroups.map((group) => {
              // Primary root comes from the group's most recent session; the index is
              // clamped by formatRoots so a stale index still lands on a real root.
              const summary = formatRoots(
                group.sessions[0]?.workspaceRoots ?? null,
                group.sessions[0]?.currentWorkspaceRootIndex ?? 0,
              );
              return (
                <li key={group.key} class="workspace-group">
                  <FButton
                    variant="secondary"
                    size="sm"
                    aria-expanded={!collapsedWorkspaces.has(group.key)}
                    title={group.roots.join(', ') || t('rail.noWorkspace')}
                    onClick={() => {
                      const next = new Set(collapsedWorkspacesState.value);
                      if (next.has(group.key)) next.delete(group.key);
                      else next.add(group.key);
                      collapsedWorkspacesState.value = next;
                    }}
                    class="workspace-title w-full"
                  >
                    <span aria-hidden="true">{collapsedWorkspaces.has(group.key) ? '▸' : '▾'}</span>
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-semibold">
                        {summary.base ?? t('rail.noWorkspace')}
                        {summary.extra > 0 && (
                          <span
                            title={summary.roots.join(', ')}
                            class="ml-1.5 rounded border border-rule bg-panel px-1 py-px align-middle font-mono text-[10px] font-normal text-dim"
                          >
                            +{summary.extra}
                          </span>
                        )}
                      </span>
                      {group.roots.length > 0 && (
                        <span class="mt-1 block truncate font-mono text-[10px] text-dim">
                          {group.roots.join(', ')}
                        </span>
                      )}
                    </span>
                    <span class="shrink-0 rounded-md border border-rule bg-panel px-1.5 py-0.5 font-mono text-[10px] text-dim">
                      {group.sessions.length}
                    </span>
                  </FButton>
                  {!collapsedWorkspaces.has(group.key) && (
                    <ul class="space-y-1.5 px-2 pb-2">
                      {group.sessions.map((session) => {
                        const active = !creating && session.id === currentSessionId;
                        const confirming = confirmingDelete === session.id;
                        // Duplicate names are legal (one per workspace) — disambiguate by id.
                        const duplicated = duplicateNames.has(session.name);
                        const label = duplicated ? `${session.name} #${session.id.slice(0, 8)}` : session.name;
                        return (
                          <li key={session.id}>
                            <div class={['session-row', active && 'current']}>
                              <FButton
                                size="sm"
                                variant="ghost"
                                aria-pressed={active}
                                class="session-open"
                                onClick={() => {
                                  select(session.id);
                                  onSelectSession?.();
                                }}
                              >
                                <div class="min-w-0">
                                  <div
                                    class={`flex items-center gap-1.5 text-xs ${active ? 'text-paper' : 'text-paper/80'}`}
                                  >
                                    <span
                                      class={`w-1.5 h-1.5 rounded-full shrink-0 ${offline ? 'bg-dim' : ledStyles[sessionStates[session.id] ?? 'idle']}`}
                                      title={t(
                                        offline
                                          ? 'agents.statusUnconfirmed'
                                          : ledLabelKeys[sessionStates[session.id] ?? 'idle'],
                                      )}
                                    />
                                    <span class="truncate" title={label}>
                                      {session.name}
                                      {duplicated && (
                                        <span class="font-mono text-[10px] text-dim/70">
                                          {' '}
                                          #{session.id.slice(0, 8)}
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                  <div class="mt-1 flex items-center gap-2 pl-3 font-mono text-[10px] text-dim">
                                    <span>{formatTimestamp(session.lastActiveAt)}</span>
                                    {session.toolResultPresentation === 'DETAILED' && (
                                      <span
                                        role="img"
                                        aria-label={t('rail.additionalToolResultInfo')}
                                        title={t('rail.additionalToolResultInfo')}
                                        class="inline-flex shrink-0 text-dim"
                                      >
                                        <svg
                                          aria-hidden="true"
                                          class="h-3 w-3"
                                          viewBox="0 0 16 16"
                                          fill="none"
                                          stroke="currentColor"
                                          stroke-width="1.5"
                                          stroke-linecap="round"
                                          stroke-linejoin="round"
                                        >
                                          <rect x="3" y="1.5" width="10" height="13" rx="1.5" />
                                          <path d="M6 5h4M6 8h4M6 11h2" />
                                        </svg>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </FButton>
                              <FButton
                                variant="ghost"
                                size="sm"
                                disabled={deletingState.value}
                                aria-expanded={confirming}
                                aria-label={t('rail.deleteAria', { name: label })}
                                onClick={(event) => {
                                  deleteTrigger = event.currentTarget as HTMLElement;
                                  confirmingDeleteState.value = session.id;
                                }}
                                class="text-dim/70 hover:text-verdict p-1 shrink-0"
                              >
                                <svg
                                  aria-hidden="true"
                                  class="w-4 h-4"
                                  fill="none"
                                  stroke="currentColor"
                                  viewBox="0 0 24 24"
                                >
                                  <path
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                    stroke-width={2}
                                    d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3M4 7h16"
                                  />
                                </svg>
                              </FButton>
                            </div>
                            {confirming && (
                              <div class="flex items-center gap-2 px-3 py-2">
                                <span class="text-xs text-dim flex-1">{t('rail.deleteConfirm')}</span>
                                <FButton
                                  variant="ghost"
                                  size="sm"
                                  loading={deletingState.value}
                                  onClick={() => void handleDelete(session.id)}
                                  class="text-xs text-verdict border border-verdict/50 rounded-md px-2 py-0.5 hover:bg-verdict/10"
                                >
                                  {t('rail.delete')}
                                </FButton>
                                <FButton
                                  variant="ghost"
                                  size="sm"
                                  disabled={deletingState.value}
                                  onClick={() => {
                                    confirmingDeleteState.value = null;
                                    deleteTrigger?.focus();
                                  }}
                                  class="text-xs text-dim hover:text-paper hover:bg-raised rounded-md px-2 py-0.5"
                                >
                                  {t('rail.keep')}
                                </FButton>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      );
    };
  },
  { name: 'SessionRail', props: ['onNewSession', 'onSelectSession', 'creating'], inheritAttrs: false },
);

export default SessionRail;
