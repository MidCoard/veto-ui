import { FAlert, FButton } from '@focess/ui';
import type { VNodeChild } from 'vue';
import { useSubscription, createScope, readScope } from '../../state/vue';
import { onErrorCaptured, shallowRef, defineComponent } from 'vue';

import { useI18n } from '../../i18n/I18nContext';
import { frontendModules, loadFrontend, type Registration } from '../../plugins/runtime';
import { observePluginConnection, pluginConnected } from '../../plugins/events';
import { subscribeSessionAction } from '../../state/sessionActions';
import { listSessionAgents } from '../../api/endpoints';
import type { ToolIdentity, ToolPresentationProps, PluginContext } from '../../plugins/api';

interface Scope {
  session: string;
  agent: string;
  registrations: Registration[];
  openAgent?: PluginContext['openAgent'];
}
export const FrontendScopeContext = createScope<Scope | null>(null);

const Boundary = defineComponent(
  (_: { fallback: VNodeChild }, { attrs, slots }) => {
    const failed = shallowRef(false);
    onErrorCaptured(() => {
      failed.value = true;
      return false;
    });
    return () => (failed.value ? (attrs.fallback as VNodeChild) : slots.default?.());
  },
  { inheritAttrs: false },
);
export const FrontendPlugins = defineComponent(
  (
    props: {
      session?: string;
      agent?: string;
      children?: VNodeChild;
      onOpenAgent?: (id: string) => void;
    },
    { slots },
  ) => {
    const scopeState = shallowRef<Scope>();
    const failureState = shallowRef<{ session: string; agent: string; modules: string[] }>();
    const attemptState = shallowRef(0);
    const loadPlugins = useSubscription();
    return () => {
      const { session, agent, onOpenAgent } = props;
      const children = slots.default?.();

      const { t } = useI18n();

      const canNavigate = !!onOpenAgent;
      const scope = scopeState.value;
      const failure = failureState.value;
      const attempt = attemptState.value;
      loadPlugins(() => {
        if (!session || !agent) return;
        const controller = new AbortController();
        let loaded: Registration[] = [];
        let generation = 0;
        const openAgent = canNavigate
          ? async (id: string) => {
              const catalogueGeneration = generation;
              const agents = await listSessionAgents(session, controller.signal);
              controller.signal.throwIfAborted();
              if (catalogueGeneration !== generation)
                throw new DOMException('Plugin catalog changed', 'AbortError');
              if (!agents.some((candidate) => candidate.id === id))
                throw new Error('Agent is unavailable in this session');
              props.onOpenAgent?.(id);
            }
          : undefined;
        scopeState.value = undefined;
        failureState.value = undefined;
        const refresh = async (invalidate = false) => {
          const request = ++generation;
          if (invalidate) {
            loaded.forEach((item) => item.dispose());
            loaded = [];
            scopeState.value = undefined;
          }
          try {
            const modules = await frontendModules(session, controller.signal);
            if (controller.signal.aborted || request !== generation) return;
            const next: Registration[] = [];
            const tokens = new Set<string>();
            const toolRenderers = new Set<string>();
            const failed: string[] = [];
            for (const module of modules) {
              let registration: Registration | undefined;
              try {
                registration = loaded.find(
                  (item) =>
                    item.module.id === module.id &&
                    item.module.source === module.source &&
                    item.module.apiVersion === module.apiVersion &&
                    JSON.stringify(item.module.tools) === JSON.stringify(module.tools),
                );
                registration ??= await loadFrontend(module, session, agent, controller.signal);
                if (controller.signal.aborted || request !== generation) {
                  if (!loaded.includes(registration)) registration.dispose();
                  next.filter((item) => !loaded.includes(item)).forEach((item) => item.dispose());
                  return;
                }
                if ([...registration.tools.keys()].some((id) => toolRenderers.has(`${module.pluginId}:${id}`)))
                  throw new Error('Duplicate tool renderer');
                if ([...registration.references.keys()].some((token) => tokens.has(token)))
                  throw new Error('Duplicate reference renderer');
                registration.tools.forEach((_, id) => toolRenderers.add(`${module.pluginId}:${id}`));
                registration.references.forEach((_, token) => tokens.add(token));
                next.push(registration);
              } catch {
                registration?.dispose();
                if (controller.signal.aborted) {
                  next.filter((item) => !loaded.includes(item)).forEach((item) => item.dispose());
                  return;
                }
                failed.push(module.id);
              }
            }
            loaded.filter((item) => !next.includes(item)).forEach((item) => item.dispose());
            loaded = next;
            scopeState.value = { session, agent, registrations: loaded, openAgent };
            failureState.value = failed.length ? { session, agent, modules: failed } : undefined;
          } catch {
            if (!controller.signal.aborted && request === generation)
              failureState.value = { session, agent, modules: [] };
          }
        };
        const recover = () => {
          if (document.visibilityState === 'visible') void refresh();
        };
        const unsubscribe = subscribeSessionAction(
          session,
          'plugin-frontend',
          () => void refresh(true),
          controller.signal,
        );
        const reconnect = observePluginConnection(() => {
          if (pluginConnected()) void refresh();
        });
        window.addEventListener('focus', recover);
        document.addEventListener('visibilitychange', recover);
        void refresh();
        return () => {
          controller.abort();
          loaded.forEach((registration) => registration.dispose());
          unsubscribe();
          reconnect();
          window.removeEventListener('focus', recover);
          document.removeEventListener('visibilitychange', recover);
        };
      }, [session, agent, attempt, canNavigate]);
      const active = scope?.session === session && scope?.agent === agent ? (scope ?? null) : null;
      return (
        <FrontendScopeContext.Provider value={active}>
          {failure && failure.session === session && failure.agent === agent && (
            <FAlert tone="danger" class="m-2 text-sm">
              <span>{t('pluginFrontend.failed')}</span>
              {failure.modules.map((id) => (
                <code key={id} class="block break-all text-xs">
                  {id}
                </code>
              ))}
              <FButton size="sm" variant="secondary" onClick={() => attemptState.value++}>
                {t('pluginFrontend.retry')}
              </FButton>
            </FAlert>
          )}
          {children}
        </FrontendScopeContext.Provider>
      );
    };
  },
  { name: 'FrontendPlugins', props: ['session', 'agent', 'onOpenAgent'], inheritAttrs: false },
);
export function useFrontendReference(tokenType: string) {
  const scope = readScope(FrontendScopeContext);
  const { lang } = useI18n();
  const connected = pluginConnected();
  const registration = scope?.registrations.find((item) => item.references.has(tokenType));
  if (!scope || !registration) return null;
  return {
    Component: registration.references.get(tokenType)!,
    context: context(scope, registration, lang, connected),
    id: registration.module.id,
  };
}
function context(scope: Scope, registration: Registration, locale: string, connected: boolean): PluginContext {
  return {
    session: scope.session,
    agent: scope.agent,
    locale,
    connected,
    openAgent: scope.openAgent,
    invoke: registration.invoke,
    subscribeAction: registration.subscribeAction,
    subscribeRecovery: registration.subscribeRecovery,
  };
}
export function FrontendReference({
  tokenType,
  reference,
  fallback,
}: {
  tokenType: string;
  reference: string;
  fallback: VNodeChild;
}) {
  const entry = useFrontendReference(tokenType);
  if (!entry) return <>{fallback}</>;
  const { Component, context } = entry;
  return (
    <Boundary key={`${context.session}:${context.agent}:${entry.id}`} fallback={fallback}>
      <Component reference={reference} context={context} />
    </Boundary>
  );
}
export function FrontendSlot({ name }: { name: 'conversation.footer' }) {
  const scope = readScope(FrontendScopeContext);
  const { lang, t } = useI18n();
  const connected = pluginConnected();
  if (!scope || name !== 'conversation.footer') return null;
  return (
    <>
      {scope.registrations.flatMap((registration) =>
        [...registration.panels].map(([id, Component]) => (
          <Boundary
            key={`${scope.session}:${scope.agent}:${registration.module.id}:${id}`}
            fallback={<span role="alert">{t('pluginFrontend.failed')}</span>}
          >
            <Component context={context(scope, registration, lang, connected)} />
          </Boundary>
        )),
      )}
    </>
  );
}

export function useFrontendInspectors() {
  const scope = readScope(FrontendScopeContext);
  const { lang, t } = useI18n();
  const connected = pluginConnected();
  if (!scope) return [];
  return scope.registrations.flatMap((registration) =>
    [...registration.inspectors].map(([local, panel]) => ({
      id: `${registration.module.id}/${local}`,
      label: panel.labels[lang] ?? panel.labels[lang.split('-')[0]] ?? panel.labels.en,
      render: (onCount: (count: number | null) => void) => (
        <Boundary
          key={`${scope.session}:${scope.agent}:${registration.module.id}:${local}`}
          fallback={<span role="alert">{t('pluginFrontend.failed')}</span>}
        >
          <panel.Component context={context(scope, registration, lang, connected)} onCount={onCount} />
        </Boundary>
      ),
    })),
  );
}

export function useFrontendTool(identity: ToolIdentity) {
  const scope = readScope(FrontendScopeContext);
  const { lang } = useI18n();
  const connected = pluginConnected();
  if (!scope) return null;
  if (!(identity.pluginId && identity.localId) && identity.toolName) {
    const owners = new Set(
      scope.registrations.flatMap((registration) =>
        Object.entries(registration.module.tools ?? {})
          .filter(
            ([, name]) =>
              name === identity.toolName &&
              (!identity.pluginId || registration.module.pluginId === identity.pluginId),
          )
          .map(([id]) => `${registration.module.pluginId}:${id}`),
      ),
    );
    if (owners.size !== 1) return null;
  }
  const matches = scope.registrations.flatMap((registration) =>
    [...registration.tools]
      .filter(([id]) => {
        if (identity.pluginId && registration.module.pluginId !== identity.pluginId) return false;
        if (identity.pluginId && identity.localId) return id === identity.localId;
        return !!identity.toolName && registration.module.tools?.[id] === identity.toolName;
      })
      .map(([id, renderer]) => ({
        id: `${registration.module.id}:${id}:${registration.instance}`,
        renderer,
        context: context(scope, registration, lang, connected),
      })),
  );
  return matches.length === 1 ? matches[0] : null;
}
export function FrontendTool({
  kind,
  fallback,
  ...props
}: Omit<ToolPresentationProps, 'context'> & {
  kind: 'call' | 'result' | 'conversation';
  fallback: VNodeChild;
}) {
  const entry = useFrontendTool(props);
  const Component = entry?.renderer[kind];
  return entry && Component ? (
    <Boundary key={`${entry.context.session}:${entry.context.agent}:${entry.id}:${kind}`} fallback={fallback}>
      <Component {...props} context={entry.context} />
    </Boundary>
  ) : (
    <>{fallback}</>
  );
}
export function useToolHeader(identity: ToolIdentity, args: Record<string, unknown>): string | undefined {
  const entry = useFrontendTool(identity);
  try {
    const target = entry?.renderer.headerTarget?.(args);
    return typeof target === 'string' ? target : undefined;
  } catch {
    return undefined;
  }
}
