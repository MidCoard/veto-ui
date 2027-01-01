import { FButton, FDisclosure } from '@focess/ui';
import type { VNodeChild } from 'vue';
import { shallowRef, defineComponent } from 'vue';

import { useI18n } from '../../i18n/I18nContext';
import type { ToolIdentity } from '../../plugins/api';
import { FrontendTool } from '../plugins/FrontendPlugins';
const RESULT_PREVIEW_CHARACTERS = 32 * 1024;

/** Limit initial DOM text, while keeping the complete result available on demand. */
export const PlainResultBody = defineComponent(
  (props: { text: string }) => {
    const limitState = shallowRef(RESULT_PREVIEW_CHARACTERS);
    return () => {
      const { text } = props;

      const { t } = useI18n();
      const limit = limitState.value;
      let end = Math.min(limit, text.length);
      const last = text.charCodeAt(end - 1);
      if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
      return (
        <div class="min-w-0 space-y-2">
          <pre
            tabindex={0}
            role="group"
            aria-label={t('tool.contentPreview')}
            class="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded border border-rule bg-panel p-3 text-xs"
          >
            {text.slice(0, end)}
          </pre>
          {end < text.length && (
            <FButton
              variant="secondary"
              size="sm"
              class="rounded border border-rule px-3 py-1 text-xs text-dim hover:text-paper"
              onClick={() => (limitState.value = limitState.value + RESULT_PREVIEW_CHARACTERS)}
            >
              {t('tool.showMoreResult', { count: text.length - end })}
            </FButton>
          )}
        </div>
      );
    };
  },
  { name: 'PlainResultBody', props: ['text'], inheritAttrs: false },
);
export const GenericToolCallCard = ({ toolName, args }: { toolName?: string; args?: Record<string, unknown> }) => (
  <div class="min-w-0 space-y-2">
    <p class="font-mono text-xs">{toolName}</p>
    {args && <PlainResultBody text={JSON.stringify(args, null, 2)} />}
  </div>
);
export const Raw = defineComponent(
  (props: { label: string; text: string }) => {
    const openState = shallowRef(false);
    return () => {
      const { label, text } = props;
      const open = openState.value;
      return (
        <FDisclosure
          class="mt-2 text-xs text-dim"
          onToggle={(event: Event) => (openState.value = (event.currentTarget as HTMLDetailsElement).open)}
          summary={label}
        >
          {open && <PlainResultBody text={text} />}
        </FDisclosure>
      );
    };
  },
  { name: 'Raw', props: ['label', 'text'], inheritAttrs: false },
);
export function ToolCallCard({ args, ...identity }: ToolIdentity & { args?: Record<string, unknown> }) {
  const { t } = useI18n();
  return (
    <div class="min-w-0">
      <FrontendTool
        {...identity}
        args={args}
        kind="call"
        fallback={<GenericToolCallCard {...identity} args={args} />}
      />
      {args && <Raw label={t('tool.rawArguments')} text={JSON.stringify(args, null, 2)} />}
    </div>
  );
}
export function ToolResultBody({
  text,
  success,
  ...identity
}: ToolIdentity & { text: string; success?: boolean }) {
  const { t } = useI18n();
  return (
    <div class="min-w-0">
      <FrontendTool
        {...identity}
        text={text}
        success={success}
        kind="result"
        fallback={<PlainResultBody text={text} />}
      />
      <Raw label={t('tool.rawResult')} text={text} />
    </div>
  );
}
export const ToolCallRow = ({
  tag,
  footer,
  className = '',
  ...props
}: ToolIdentity & {
  tag: VNodeChild;
  args?: Record<string, unknown>;
  footer?: VNodeChild;
  className?: string;
}) => (
  <div class={`flex gap-3 py-2 ${className}`}>
    {tag}
    <div class="min-w-0 flex-1">
      <ToolCallCard {...props} />
      {footer}
    </div>
  </div>
);
