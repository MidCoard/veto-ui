import { FButton } from '@focess/ui';
import type { VNodeChild } from 'vue';
import { useSubscription } from '../../state/vue';
import { shallowRef, defineComponent } from 'vue';

import { ApiError } from '../../api/client';
import type { PluginAction, PluginLabel, PluginNode, PluginView } from '../../api/pluginViews';
import { useI18n } from '../../i18n/I18nContext';

/** Generic UI interpreter: plugin data owns content, actions, and transient-view policy. */
const PluginViewRenderer = defineComponent(
  (props: { initialView: PluginView; invoke: (action: string, signal: AbortSignal) => Promise<PluginView> }) => {
    const resultState = shallowRef<PluginView>();
    const busyState = shallowRef(false);
    const errorState = shallowRef<'unavailable' | 'failed'>();
    let activeRequest: AbortController | undefined = undefined;
    const cancelRequest = useSubscription();
    const resetWhenHidden = useSubscription();
    const resetAfterTimeout = useSubscription();
    return () => {
      const { initialView, invoke } = props;

      const { t, lang } = useI18n();
      const result = resultState.value;
      const busy = busyState.value;
      const error = errorState.value;

      const view = result ?? initialView;
      function reset() {
        activeRequest?.abort();
        resultState.value = undefined;
        busyState.value = false;
        errorState.value = undefined;
      }
      cancelRequest(() => () => activeRequest?.abort(), []);
      resetWhenHidden(() => {
        if (!view.resetOnHidden) return;
        const hidden = () => {
          if (document.visibilityState === 'hidden') reset();
        };
        hidden();
        document.addEventListener('visibilitychange', hidden);
        return () => document.removeEventListener('visibilitychange', hidden);
      }, [view]);
      resetAfterTimeout(() => {
        if (view.resetAfterMillis <= 0) return;
        const timer = window.setTimeout(reset, view.resetAfterMillis);
        return () => clearTimeout(timer);
      }, [view]);
      async function dispatch(action: PluginAction) {
        if (action.target === 'RESET') {
          reset();
          return;
        }
        if (busyState.value || action.target !== 'SERVER') return;
        const controller = new AbortController();
        activeRequest = controller;
        busyState.value = true;
        errorState.value = undefined;
        try {
          const next = await invoke(action.id, controller.signal);
          if (!controller.signal.aborted) resultState.value = next;
        } catch (failure) {
          if (!controller.signal.aborted)
            errorState.value = failure instanceof ApiError && failure.status === 410 ? 'unavailable' : 'failed';
        } finally {
          if (!controller.signal.aborted) busyState.value = false;
        }
      }
      const label = (value: PluginLabel) => value.translations[lang] ?? value.fallback;
      function render(node: PluginNode, key: string): VNodeChild {
        switch (node.type) {
          case 'text':
            return (
              <span key={key} class="whitespace-pre-wrap break-all select-text">
                {label(node.text)}
              </span>
            );
          case 'button':
            return (
              <FButton
                variant="ghost"
                size="sm"
                key={key}
                class="rounded px-1 text-accent hover:bg-raised aria-disabled:cursor-default aria-disabled:text-dim"
                aria-disabled={busy && node.action.target === 'SERVER' ? true : undefined}
                onClick={() => dispatch(node.action)}
              >
                {label(node.label)}
              </FButton>
            );
          case 'group':
            return (
              <span
                key={key}
                class={`inline-flex max-w-full gap-1 ${node.direction === 'COLUMN' ? 'flex-col' : 'flex-wrap items-center'}`}
              >
                {node.children.map((child, index) => render(child, `${key}-${index}`))}
              </span>
            );
          default:
            return null;
        }
      }
      return (
        <span
          aria-busy={busy}
          class="inline-flex max-w-full flex-wrap items-center gap-1 rounded border border-rule bg-panel px-1.5 py-0.5 align-baseline text-sm"
          onKeydown={(event) => {
            if (event.key === 'Escape' && !event.isComposing && (busy || result || error)) {
              event.preventDefault();
              reset();
            }
          }}
        >
          {view.content.map((node, index) => render(node, String(index)))}
          {busy && (
            <span role="status" class="sr-only">
              {t('pluginReference.loading')}
            </span>
          )}
          {error && (
            <span role="alert" class="text-verdict">
              {t(error === 'unavailable' ? 'pluginReference.unavailable' : 'pluginReference.failed')}
            </span>
          )}
        </span>
      );
    };
  },
  { name: 'PluginViewRenderer', props: ['initialView', 'invoke'], inheritAttrs: false },
);
export default PluginViewRenderer;
