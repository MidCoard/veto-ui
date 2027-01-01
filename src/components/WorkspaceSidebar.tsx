import type { VNodeChild } from 'vue';
import { useSubscription } from '../state/vue';
import { shallowRef, defineComponent } from 'vue';

import { useI18n } from '../i18n/I18nContext';

const MIN_WIDTH = 220;
const MAX_WIDTH = 420;
const MIN_CENTER_WIDTH = 320;

/** Keep the conversation usable while resizing the workspace rail. */
const WorkspaceSidebar = defineComponent(
  (
    props: {
      open: boolean;
      covered?: boolean;
      inspectorVisible: boolean;
      children?: VNodeChild;
    },
    { slots },
  ) => {
    const asideRef = shallowRef<HTMLElement | null>(null);
    let drag: { pointerId: number; x: number; width: number } | null = null;
    const preferredWidthState = shallowRef(280);
    const maxWidthState = shallowRef(MAX_WIDTH);
    const observeContainer = useSubscription();
    return () => {
      const { open, inspectorVisible } = props;
      const children = slots.default?.();

      const { t } = useI18n();

      const preferredWidth = preferredWidthState.value;
      const maxWidth = maxWidthState.value;
      const width = Math.min(preferredWidth, maxWidth);
      const clamp = (value: number) => Math.max(MIN_WIDTH, Math.min(maxWidth, value));

      observeContainer(() => {
        const parent = asideRef.value?.parentElement;
        if (!parent) return;
        const measure = () => {
          const available = parent.getBoundingClientRect().width;
          const inspectorWidth = inspectorVisible && window.innerWidth >= 1024 ? 320 : 0;
          maxWidthState.value = Math.max(
            MIN_WIDTH,
            Math.min(MAX_WIDTH, available - inspectorWidth - MIN_CENTER_WIDTH - 6),
          );
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(parent);
        window.addEventListener('resize', measure);
        return () => {
          observer.disconnect();
          window.removeEventListener('resize', measure);
        };
      }, [inspectorVisible]);

      return (
        <>
          <aside
            ref={asideRef}
            id="workspace-sidebar"
            role={open ? 'dialog' : undefined}
            aria-label={t('rail.sessions')}
            aria-modal={open || undefined}
            inert={props.covered || undefined}
            style={{ width: open ? 'min(20rem, 90vw)' : `${width}px` }}
            class={`shrink-0 bg-panel z-30 left-0 md:static ${open ? 'mobile-panel' : 'hidden md:block'}`}
          >
            {children}
          </aside>
          <div
            inert={props.covered || undefined}
            role="separator"
            aria-label={t('rail.resizeWorkspace')}
            aria-orientation="vertical"
            aria-controls="workspace-sidebar"
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={maxWidth}
            aria-valuenow={width}
            tabindex={0}
            title={t('rail.resizeWorkspace')}
            class="relative z-30 hidden w-1.5 shrink-0 cursor-col-resize touch-none select-none bg-rule/50 hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none md:block"
            onPointerdown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              (event.currentTarget as HTMLElement).focus();
              (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
              drag = { pointerId: event.pointerId, x: event.clientX, width };
            }}
            onPointermove={(event) => {
              if (!drag || drag.pointerId !== event.pointerId) return;
              preferredWidthState.value = clamp(drag.width + event.clientX - drag.x);
            }}
            onPointerup={(event) => {
              if ((event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId))
                (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
              drag = null;
            }}
            onPointercancel={() => {
              drag = null;
            }}
            onLostpointercapture={() => {
              drag = null;
            }}
            onDblclick={() => (preferredWidthState.value = clamp(280))}
            onKeydown={(event) => {
              const next =
                event.key === 'ArrowLeft'
                  ? width - 16
                  : event.key === 'ArrowRight'
                    ? width + 16
                    : event.key === 'Home'
                      ? MIN_WIDTH
                      : event.key === 'End'
                        ? maxWidth
                        : null;
              if (next === null) return;
              event.preventDefault();
              preferredWidthState.value = clamp(next);
            }}
          />
        </>
      );
    };
  },
  { name: 'WorkspaceSidebar', props: ['open', 'inspectorVisible', 'covered'], inheritAttrs: false },
);
export default WorkspaceSidebar;
