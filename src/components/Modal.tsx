import { FDialog } from '@focess/ui';
import { defineComponent, onUnmounted, Teleport } from 'vue';

/** Keep the opener's focus when Vue removes the dialog during navigation. */
export default defineComponent(
  (props: { wide?: boolean; title: string; closeLabel: string; onClose: () => void }, { slots }) => {
    const opener = document.activeElement;
    onUnmounted(() => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    });
    return () => (
      <Teleport to="body">
        <FDialog
          title={props.title}
          closeLabel={props.closeLabel}
          modelValue={true}
          onUpdate:modelValue={(open) => {
            if (!open) props.onClose();
          }}
          class={props.wide ? 'veto-dialog wide' : 'veto-dialog'}
        >
          {slots.default?.()}
        </FDialog>
      </Teleport>
    );
  },
  { name: 'Modal', props: ['title', 'closeLabel', 'onClose', 'wide'] },
);
