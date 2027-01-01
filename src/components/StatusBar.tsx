import { FButton, FIcon, FPopover } from '@focess/ui';
import { defineComponent } from 'vue';

import { useAuth } from '../state/AuthContext';
import { useSessions } from '../state/SessionContext';
import type { BusStatus } from '../bus/VetoBus';
import { useI18n } from '../i18n/I18nContext';
import { connectionLabelKeys as dotLabelKeys } from '../lib/connectionStatus';
import { currentLang } from '../i18n/lang';

/**
 * StatusBar — wordmark, connection status and notifications when present,
 * settings gear, authed username, sign-out. Language + theme live ONLY in
 * Settings → Preferences (one canonical surface). The dot's color is the whole
 * connection story: pass = connected, accent = connecting/reconnecting,
 * verdict = disconnected.
 *
 * The header carries `relative z-40` so the bus-activity popover stacks above
 * the session rail (z-30) instead of painting underneath it.
 */

const dotStyles: Record<BusStatus, string> = {
  connected: 'bg-pass',
  connecting: 'bg-accent motion-safe:animate-pulse',
  reconnecting: 'bg-accent motion-safe:animate-pulse',
  disconnected: 'bg-verdict',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString(currentLang());
}

interface StatusBarProps {
  onToggleRail?: () => void;
  railOpen?: boolean;
  recordsOpen?: boolean;
  onToggleRecords?: () => void;
  /** True while the settings view is showing — the gear becomes a back button. */
  settingsOpen?: boolean;
  onToggleSettings?: () => void;
}

const StatusBar = defineComponent(
  (props: StatusBarProps) => {
    return () => {
      const {
        onToggleRail,
        railOpen = false,
        recordsOpen = false,
        onToggleRecords,
        settingsOpen = false,
        onToggleSettings,
      } = props;

      const { username, signOut } = useAuth();
      const { busStatus, busActivity } = useSessions();
      const { t } = useI18n();
      const statusLabel = t(dotLabelKeys[busStatus]);
      const notificationLabel = t('status.busActivityAria', { status: statusLabel });
      const connection = (
        <>
          <span aria-hidden="true" class={`w-2 h-2 rounded-full ${dotStyles[busStatus]}`} />
          <span class="hidden sm:inline font-mono text-xs text-dim">{statusLabel}</span>
        </>
      );

      return (
        <header class="status-bar relative z-40 flex items-center gap-1 sm:gap-3 h-12 px-2 sm:px-4 bg-panel border-b border-rule shrink-0">
          {onToggleRail !== undefined && (
            <FButton
              variant="ghost"
              size="sm"
              onClick={onToggleRail}
              aria-label={t('status.toggleRail')}
              aria-expanded={railOpen}
              aria-controls="workspace-sidebar"
              class="rail-trigger md:hidden text-dim hover:text-paper hover:bg-raised rounded-md p-1.5"
            >
              <svg aria-hidden="true" class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width={2}
                  d="M4 6h16M4 12h16M4 18h16"
                />
              </svg>
            </FButton>
          )}

          <span class="flex shrink-0 items-center gap-2 font-display font-bold tracking-widest text-paper">
            <img src="/veto-icon.svg" alt="" width={28} height={28} class="shrink-0" />
            <span translate="no" class="hidden sm:inline">
              VETO
            </span>
          </span>

          {busActivity.length ? (
            <FPopover
              label={t('status.busActivity')}
              consumeOutsidePress
              v-slots={{
                trigger: () => (
                  <FButton variant="ghost" size="sm" aria-label={notificationLabel}>
                    {connection}
                  </FButton>
                ),
                default: ({ close }: { close: () => void }) => (
                  <div class="activity-log">
                    <div class="flex items-center justify-between gap-2">
                      <h2 class="font-semibold text-sm">{t('status.busActivity')}</h2>
                      <FButton
                        variant="ghost"
                        size="sm"
                        onClick={close}
                        aria-label={t('status.closeNotifications')}
                      >
                        <FIcon name="close" />
                      </FButton>
                    </div>
                    <ul class="divide-y divide-rule">
                      {busActivity.map((item) => (
                        <li key={item.id} class="py-2">
                          <div class="flex flex-wrap items-baseline justify-between gap-2">
                            <span class="font-mono text-xs text-accent">{item.label}</span>
                            <time class="font-mono text-xs text-dim" datetime={item.at}>
                              {formatTime(item.at)}
                            </time>
                          </div>
                          {item.detail && <p class="text-xs text-dim mt-1">{item.detail}</p>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ),
              }}
            />
          ) : (
            <span role="status" aria-label={statusLabel} class="flex items-center gap-2 px-2">
              {connection}
            </span>
          )}

          <div class="flex-1" />

          {onToggleRecords !== undefined && (
            <FButton
              variant="ghost"
              size="sm"
              onClick={onToggleRecords}
              aria-pressed={recordsOpen}
              aria-label={recordsOpen ? t('records.back') : t('records.title')}
              title={recordsOpen ? t('records.back') : t('records.title')}
              class={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs ${
                recordsOpen ? 'bg-accent/10 text-accent' : 'text-dim hover:bg-raised hover:text-paper'
              }`}
            >
              {recordsOpen ? (
                <svg aria-hidden="true" class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width={2}
                    d="M10 19l-7-7m0 0l7-7m-7 7h18"
                  />
                </svg>
              ) : (
                <svg aria-hidden="true" class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width={2}
                    d="M4 6h16M4 12h16M4 18h11"
                  />
                </svg>
              )}
              <span class="hidden sm:inline">{recordsOpen ? t('records.back') : t('records.title')}</span>
            </FButton>
          )}

          {onToggleSettings !== undefined && (
            <FButton
              variant="ghost"
              size="sm"
              onClick={onToggleSettings}
              aria-pressed={settingsOpen}
              aria-label={settingsOpen ? t('settings.back') : t('settings.title')}
              title={settingsOpen ? t('settings.back') : t('settings.title')}
              class={`rounded-md p-1.5 ${
                settingsOpen ? 'text-accent hover:bg-accent/10' : 'text-dim hover:text-paper hover:bg-raised'
              }`}
            >
              {settingsOpen ? (
                <svg aria-hidden="true" class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width={2}
                    d="M10 19l-7-7m0 0l7-7m-7 7h18"
                  />
                </svg>
              ) : (
                <svg aria-hidden="true" class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width={2}
                    d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                  />
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width={2}
                    d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
              )}
            </FButton>
          )}

          {username !== null && (
            <span
              class="hidden md:inline max-w-[20vw] truncate font-mono text-sm text-dim"
              title={username}
              translate="no"
            >
              {username}
            </span>
          )}
          <FButton
            variant="ghost"
            size="sm"
            onClick={signOut}
            aria-label={t('status.signOut')}
            title={t('status.signOut')}
            class="text-sm text-dim hover:text-paper hover:bg-raised rounded-md px-3 py-1.5"
          >
            <span class="hidden sm:inline">{t('status.signOut')}</span>
            <svg
              aria-hidden="true"
              class="h-4 w-4 sm:hidden"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
            >
              <path d="M9 4H4v16h5M14 7l5 5-5 5M8 12h11" />
            </svg>
          </FButton>
        </header>
      );
    };
  },
  {
    name: 'StatusBar',
    props: ['onToggleRail', 'railOpen', 'recordsOpen', 'onToggleRecords', 'settingsOpen', 'onToggleSettings'],
    inheritAttrs: false,
  },
);

export default StatusBar;
