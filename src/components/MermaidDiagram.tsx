import { FButton } from '@focess/ui';
import { useSubscription } from '../state/vue';
import { useId, shallowRef, defineComponent } from 'vue';

import CodeHighlight from './CodeHighlight';
import Modal from './Modal';
import { useI18n } from '../i18n/I18nContext';
import { useTheme } from '../lib/theme';
import { diagramFailure, type DiagramFailure } from '../lib/diagramPolicy';
import { DiagramError, renderDiagram, type DiagramResult } from '../lib/diagramRenderer';
import { diagramErrorDetail } from '../lib/diagramErrorDetail';

const MermaidDiagram = defineComponent(
  (props: { code: string; isStreaming: boolean; autoRender?: boolean }) => {
    const descriptionId = useId();
    const requestedState = shallowRef(false);
    const attemptState = shallowRef(0);
    const resultState = shallowRef<{
      key: string;
      diagram?: DiagramResult;
      failure?: DiagramFailure;
      detail?: string;
    }>();
    const showSourceState = shallowRef(false);
    const enlargedState = shallowRef(false);
    const zoomState = shallowRef(1);
    const scheduleRender = useSubscription();
    return () => {
      const { code, isStreaming, autoRender = true } = props;

      const { t } = useI18n();
      const theme = useTheme();

      const requested = requestedState.value;
      const attempt = attemptState.value;
      const result = resultState.value;
      const showSource = showSourceState.value;
      const enlarged = enlargedState.value;
      const zoom = zoomState.value;
      const key = `${theme}:${code}`;
      const blocked = diagramFailure(code);
      const enabled = autoRender || requested;

      scheduleRender(() => {
        if (isStreaming || blocked || !enabled) return;
        const controller = new AbortController();
        void renderDiagram(code, theme, controller.signal).then(
          (diagram) => {
            if (!controller.signal.aborted) resultState.value = { key, diagram };
          },
          (error: unknown) => {
            if (!controller.signal.aborted)
              resultState.value = {
                key,
                failure: error instanceof DiagramError ? error.reason : 'error',
                detail: diagramErrorDetail(error instanceof DiagramError ? error.detail : error),
              };
          },
        );
        return () => controller.abort();
      }, [code, theme, key, isStreaming, blocked, enabled, attempt]);

      const current = !isStreaming && result?.key === key ? result : undefined;
      const failure = !isStreaming ? (blocked ?? current?.failure) : undefined;
      const diagram = current?.diagram;
      const title = diagram?.title || t('diagram.alt');
      const surface = theme === 'dark' ? '#1f2020' : '#ffffff';
      const picture = (expanded: boolean) =>
        diagram && (
          <div class="overflow-auto p-4" style={{ background: surface, maxHeight: expanded ? '72dvh' : '32rem' }}>
            <img
              src={diagram.image}
              alt={title}
              aria-describedby={diagram.description ? descriptionId : undefined}
              class="block mx-auto"
              style={{
                width:
                  expanded && zoom !== 1
                    ? (diagram.width ?? 600) * zoom + 'px'
                    : diagram.width
                      ? diagram.width + 'px'
                      : 'auto',
                maxWidth: expanded && zoom !== 1 ? 'none' : '100%',
              }}
            />
          </div>
        );
      return (
        <figure class="my-3 rounded border border-rule overflow-hidden bg-panel">
          <div class="flex flex-wrap items-center justify-between gap-3 px-3 py-2 border-b border-rule">
            <span class="text-xs text-dim">{title}</span>
            <div class="flex gap-3">
              {diagram && (
                <FButton
                  variant="ghost"
                  size="sm"
                  class="text-xs text-accent"
                  onClick={() => {
                    zoomState.value = 1;
                    enlargedState.value = true;
                  }}
                >
                  {t('diagram.enlarge')}
                </FButton>
              )}
              <FButton
                variant="ghost"
                size="sm"
                class="text-xs text-accent"
                aria-pressed={showSource}
                onClick={() => (showSourceState.value = !showSource)}
              >
                {t(showSource ? 'diagram.preview' : 'diagram.source')}
              </FButton>
            </div>
          </div>
          {!enabled && !isStreaming && !failure && (
            <FButton
              variant="ghost"
              size="sm"
              class="m-3 text-sm text-accent"
              onClick={() => (requestedState.value = true)}
            >
              {t('diagram.render')}
            </FButton>
          )}
          {(isStreaming || (!current && !failure && enabled)) && (
            <p role="status" class="px-3 py-2 text-sm text-dim">
              {t(isStreaming ? 'diagram.streaming' : 'diagram.loading')}
            </p>
          )}
          {failure && (
            <p role="status" class="px-3 py-2 text-sm text-dim">
              {t(`diagram.${failure}`)}
            </p>
          )}
          {failure && current?.detail && (
            <div class="px-3 pb-3 text-sm text-dim">
              <p class="mb-1 font-medium">{t('diagram.reason')}</p>
              <pre class="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{current.detail}</pre>
            </div>
          )}
          {failure === 'timeout' && (
            <FButton
              variant="ghost"
              size="sm"
              class="m-3 text-sm text-accent"
              onClick={() => {
                resultState.value = undefined;
                attemptState.value = attempt + 1;
              }}
            >
              {t('diagram.render')}
            </FButton>
          )}
          {diagram && !showSource && picture(false)}
          {diagram?.description && (
            <figcaption id={descriptionId} class="px-3 py-2 text-sm text-dim">
              {diagram.description}
            </figcaption>
          )}
          {(showSource || failure || isStreaming || !enabled) && <CodeHighlight code={code} language="mermaid" />}
          {enlarged && diagram && (
            <Modal
              wide
              title={title}
              closeLabel={t('diagram.close')}
              onClose={() => (enlargedState.value = false)}
            >
              <div class="flex gap-3 p-3">
                <FButton
                  variant="ghost"
                  size="sm"

                  disabled={zoom <= 0.5}
                  onClick={() => (zoomState.value = Math.max(0.5, zoom - 0.25))}
                >
                  {t('diagram.zoomOut')}
                </FButton>
                <FButton variant="ghost" size="sm" onClick={() => (zoomState.value = 1)}>
                  {t('diagram.fit')}
                </FButton>
                <FButton
                  variant="ghost"
                  size="sm"

                  disabled={zoom >= 3}
                  onClick={() => (zoomState.value = Math.min(3, zoom + 0.25))}
                >
                  {t('diagram.zoomIn')}
                </FButton>
              </div>
              {picture(true)}
            </Modal>
          )}
        </figure>
      );
    };
  },
  { name: 'MermaidDiagram', props: ['code', 'isStreaming', 'autoRender'], inheritAttrs: false },
);
export default MermaidDiagram;
