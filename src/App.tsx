import { FButton, FIcon } from '@focess/ui';
import { useSubscription } from './state/vue';
import { shallowRef, defineComponent, nextTick } from 'vue';
import { RecordNavigation, type RecordLocation } from './state/RecordNavigation';

import { AuthProvider, useAuth } from './state/AuthContext';
import { SessionProvider, useSessions } from './state/SessionContext';
import { I18nProvider, useI18n } from './i18n/I18nContext';
import LoginGate from './components/LoginGate';
import StatusBar from './components/StatusBar';
import SessionRail from './components/SessionRail';
import NewSessionPage from './components/NewSessionPage';
import WorkspaceSidebar from './components/WorkspaceSidebar';
import ConversationPane from './components/ConversationPane';
import InspectorPanel from './components/inspector/InspectorPanel';
import SettingsView from './components/settings/SettingsView';
import SessionRecordsPage from './components/records/SessionRecordsView';

/**
 * App — three-column ops console:
 *   SessionRail (left, bounded resizable width, overlay toggle below md)
 *   LedgerStream + Composer (center)
 *   Inspector (right, collapsible, hidden below lg)
 * Setup / signed-out / loading states replace the shell entirely; the
 * full-page SettingsView swaps with the three-column layout via a simple
 * view state (no router).
 */

const Shell = defineComponent(
  () => {
    const agentSelectionState = shallowRef<{ session: string | null; id: string | null } | null>(null);
    const mobilePanel = shallowRef<'rail' | 'inspector' | null>(null);
    const panelHeading = shallowRef<HTMLElement | null>(null);
    let opener: HTMLElement | null = null;
    const closePanel = () => {
      if (!mobilePanel.value) return;
      mobilePanel.value = null;
      const previous = opener;
      opener = null;
      void nextTick(() => previous?.isConnected && previous.focus());
    };
    const openPanel = (panel: 'rail' | 'inspector') => {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      mobilePanel.value = panel;
      void nextTick(() => panelHeading.value?.querySelector('button')?.focus());
    };
    const inspectorOpenState = shallowRef(true);
    const narrowState = shallowRef(window.innerWidth < 1024);
    const observeViewport = useSubscription();
    const recordLocationState = shallowRef<RecordLocation | null>(null);
    const viewState = shallowRef<'sessions' | 'records' | 'settings' | 'new-session'>('sessions');
    const closeOnNavigation = useSubscription();
    return () => {
      const { status } = useAuth();
      const { t } = useI18n();
      const { currentSessionId } = useSessions();
      const agentSelection = agentSelectionState.value;
      const selectedAgent = agentSelection?.session === currentSessionId ? agentSelection.id : null;
      const selectAgent = (id: string | null) => (agentSelectionState.value = { session: currentSessionId, id });
      const railOpen = mobilePanel.value === 'rail';
      const inspectorOpen = inspectorOpenState.value;
      const mobileInspectorOpen = mobilePanel.value === 'inspector';
      const narrow = narrowState.value;
      observeViewport(() => {
        const resize = () => {
          narrowState.value = window.innerWidth < 1024;
          if (window.innerWidth >= (mobilePanel.value === 'rail' ? 768 : 1024)) closePanel();
        };
        const escape = (event: KeyboardEvent) => {
          if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
          if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
          closePanel();
        };
        window.addEventListener('resize', resize);
        window.addEventListener('keydown', escape);
        return () => {
          window.removeEventListener('resize', resize);
          window.removeEventListener('keydown', escape);
        };
      }, []);
      const recordLocation = recordLocationState.value;
      const view = viewState.value;

      closeOnNavigation(closePanel, [view, status]);

      if (status !== 'signedIn') return <LoginGate />;

      const inSettings = view === 'settings';
      const inNewSession = view === 'new-session';
      const inRecords = view === 'records';

      const panelHeader = mobilePanel.value && (
        <header ref={panelHeading}>
          <strong>{t(railOpen ? 'rail.sessions' : 'inspector.navigation')}</strong>
          <FButton
            variant="ghost"
            size="sm"
            aria-label={t(railOpen ? 'status.closeRail' : 'status.closeInspector')}
            onClick={closePanel}
          >
            <FIcon name="close" />
          </FButton>
        </header>
      );

      return (
        <RecordNavigation.Provider
          value={(location) => {
            if (location.session === currentSessionId) {
              recordLocationState.value = location;
              viewState.value = 'records';
            }
          }}
        >
          <div class="app-shell flex flex-col bg-ink text-paper">
            <div class="contents" inert={mobilePanel.value !== null || undefined}>
              <a href="#main-content" class="skip-link">
                {t('status.skipToContent')}
              </a>
              <StatusBar
                onToggleRail={inSettings ? undefined : () => openPanel('rail')}
                railOpen={railOpen}
                recordsOpen={inRecords}
                onToggleRecords={
                  inSettings
                    ? undefined
                    : () => {
                        recordLocationState.value = null;
                        viewState.value = viewState.value === 'records' ? 'sessions' : 'records';
                      }
                }
                settingsOpen={inSettings}
                onToggleSettings={() =>
                  (viewState.value = viewState.value === 'settings' ? 'sessions' : 'settings')
                }
              />
            </div>
            {inSettings ? (
              <SettingsView />
            ) : (
              <div class="flex-1 flex min-h-0 relative">
                {mobilePanel.value && (
                  <FButton
                    class="mobile-backdrop"
                    variant="ghost"
                    tabindex={-1}
                    aria-hidden="true"
                    onClick={closePanel}
                  />
                )}
                <WorkspaceSidebar
                  open={railOpen}
                  covered={mobileInspectorOpen}
                  inspectorVisible={!inRecords && inspectorOpen}
                >
                  {railOpen && panelHeader}
                  <SessionRail
                    creating={inNewSession}
                    onNewSession={() => {
                      viewState.value = 'new-session';
                      closePanel();
                    }}
                    onSelectSession={() => {
                      viewState.value = viewState.value === 'records' ? 'records' : 'sessions';
                      closePanel();
                    }}
                  />
                </WorkspaceSidebar>

                {/* Center: interactive ledger or the server-authoritative records page */}
                <main
                  id="main-content"
                  tabindex={-1}
                  inert={mobilePanel.value !== null || undefined}
                  class="flex-1 flex flex-col min-w-0 min-h-0"
                >
                  {inNewSession ? (
                    <NewSessionPage
                      onCreated={() => (viewState.value = 'sessions')}
                      onCancel={() => (viewState.value = 'sessions')}
                    />
                  ) : inRecords ? (
                    <SessionRecordsPage
                      location={recordLocation?.session === currentSessionId ? recordLocation : undefined}
                    />
                  ) : (
                    <ConversationPane
                      selectedAgent={selectedAgent}
                      inspectorOpen={narrow ? mobileInspectorOpen : inspectorOpen}
                      onToggleInspector={() => {
                        if (narrow) openPanel('inspector');
                        else inspectorOpenState.value = !inspectorOpenState.value;
                      }}
                    />
                  )}
                </main>

                {!inRecords && (inspectorOpen || mobileInspectorOpen) && (
                  <aside
                    id="inspector"
                    role={mobileInspectorOpen ? 'dialog' : undefined}
                    aria-label={t('inspector.navigation')}
                    aria-modal={mobileInspectorOpen || undefined}
                    class={`right-0 w-80 max-w-[90vw] shrink-0 border-l border-rule bg-panel lg:static lg:max-w-none ${mobileInspectorOpen ? 'mobile-panel block shadow-xl' : 'hidden'} ${inspectorOpen ? 'lg:block' : 'lg:hidden'}`}
                  >
                    {mobileInspectorOpen && panelHeader}
                    <InspectorPanel
                      onSelectAgent={(id) => {
                        selectAgent(id);
                        closePanel();
                      }}
                      selectedAgent={selectedAgent}
                    />
                  </aside>
                )}
              </div>
            )}
          </div>
        </RecordNavigation.Provider>
      );
    };
  },
  { name: 'Shell', inheritAttrs: false },
);

const App = () => (
  <I18nProvider>
    <AuthProvider>
      <SessionProvider>
        <Shell />
      </SessionProvider>
    </AuthProvider>
  </I18nProvider>
);

export default App;
