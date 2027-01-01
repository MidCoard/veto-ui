import { FTabs } from '@focess/ui';
import { memoize } from '../../state/vue';
import { shallowRef, defineComponent } from 'vue';

import { useI18n } from '../../i18n/I18nContext';
import { useSessions } from '../../state/SessionContext';
import SessionAgents from '../SessionAgents';
import { FrontendPlugins, useFrontendInspectors } from '../plugins/FrontendPlugins';

const InspectorContents = defineComponent(
  (props: { onSelectAgent?: (id: string | null) => void; selectedAgent?: string | null }) => {
    const countsState = shallowRef<{
      session: string | null;
      agents?: number | null;
      [key: string]: number | string | null | undefined;
    }>({ session: null });
    const cacheReportCount = memoize();
    const cacheCountAgents = memoize();
    const selectedState = shallowRef('agents');
    return () => {
      const { onSelectAgent, selectedAgent } = props;

      const { t } = useI18n();
      const { currentSessionId } = useSessions();
      const counts = countsState.value;
      const reportCount = cacheReportCount(
        () => (key: string, count: number | null) => {
          countsState.value = {
            ...(countsState.value.session === currentSessionId
              ? countsState.value
              : { session: currentSessionId }),
            [key]: count,
          };
        },
        [currentSessionId],
      );
      const countAgents = cacheCountAgents(
        () => (count: number | null) => reportCount('agents', count),
        [reportCount],
      );
      const pluginPages = useFrontendInspectors();
      const currentCounts: Record<string, number | string | null | undefined> =
        counts.session === currentSessionId ? counts : { agents: null };
      const selected = selectedState.value;
      const active = ['agents', ...pluginPages.map((page) => page.id)].includes(selected) ? selected : 'agents';
      const pages = [
        { id: 'agents', count: currentCounts.agents, label: t('inspector.agentsNav') },
        ...pluginPages.map((page) => ({ id: page.id, count: currentCounts[page.id], label: page.label })),
      ];

      return (
        <div class="flex flex-1 flex-col min-h-0 bg-panel">
          <FTabs
            class="inspector-tabs"
            label={t('inspector.navigation')}
            keepMounted
            modelValue={active}
            onUpdate:modelValue={(value) => {
              selectedState.value = value;
            }}
            tabs={pages.map((page) => ({
              value: page.id,
              label: page.label + ' (' + (currentSessionId === null ? 0 : (page.count ?? '—')) + ')',
            }))}
            v-slots={{
              agents: () => (
                <SessionAgents onSelectAgent={onSelectAgent} selectedAgent={selectedAgent} onCount={countAgents} />
              ),
              ...Object.fromEntries(
                pluginPages.map((page) => [
                  page.id,
                  () => <PluginInspector page={page} reportCount={reportCount} />,
                ]),
              ),
            }}
          />
        </div>
      );
    };
  },
  { name: 'InspectorContents', props: ['onSelectAgent', 'selectedAgent'], inheritAttrs: false },
);

const PluginInspector = defineComponent(
  (props: {
    page: ReturnType<typeof useFrontendInspectors>[number];
    reportCount: (key: string, count: number | null) => void;
  }) => {
    const cacheOnCount = memoize();
    return () => {
      const { page, reportCount } = props;

      const onCount = cacheOnCount(
        () => (count: number | null) => reportCount(page.id, count),
        [page.id, reportCount],
      );
      return <div class="h-full min-h-0">{page.render(onCount)}</div>;
    };
  },
  { name: 'PluginInspector', props: ['page', 'reportCount'], inheritAttrs: false },
);
const InspectorPanel = (props: InstanceType<typeof InspectorContents>['$props']) => {
  const { currentSessionId, sessions } = useSessions();
  const agent = sessions.find((session) => session.id === currentSessionId)?.primaryAgentId ?? undefined;
  return (
    <div class="flex h-full min-h-0 flex-col">
      <FrontendPlugins session={currentSessionId ?? undefined} agent={agent} onOpenAgent={props.onSelectAgent}>
        <InspectorContents {...props} />
      </FrontendPlugins>
    </div>
  );
};
export default InspectorPanel;
