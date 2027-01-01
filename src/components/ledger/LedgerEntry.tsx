import { FButton } from '@focess/ui';
import { shallowRef, useId, defineComponent } from 'vue';
import { PluginText } from '../plugins/PluginReferences';
import type { QuoteOrigin } from '../QuoteChecks';
import EntryTimestamp from '../EntryTimestamp';
import AssistantContent from '../AssistantContent';
import { assistantContent } from '../../lib/assistantContent';
import RoundUsage from '../RoundUsage';
import ToolOriginTag from '../ToolOriginTag';
import EntryIcon from './EntryIcon';
import ToolConversationDetails from './ToolConversationDetails';
import { PlainResultBody } from './ToolCards';
import { useToolHeader } from '../plugins/FrontendPlugins';
import ActivityMark from '../VetoMark';

import { useI18n } from '../../i18n/I18nContext';
import type { LedgerEntry as LedgerEntryModel } from '../../state/ledger';
import StreamingMarkdown from '../StreamingMarkdown';
interface LedgerEntryProps {
  entry: LedgerEntryModel;
  toolRunning?: boolean;
  quoteOrigin?: QuoteOrigin;
}

const Chevron = ({ open }: { open: boolean }) => (
  <svg
    aria-hidden="true"
    class={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-90' : ''}`}
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
  >
    <path stroke-linecap="round" stroke-linejoin="round" stroke-width={2} d="M9 5l7 7-7 7" />
  </svg>
);

const LedgerEntry = defineComponent(
  (props: LedgerEntryProps) => {
    const openState = shallowRef(false);
    const thoughtId = useId();
    return () => {
      const { entry, toolRunning = entry.live === true, quoteOrigin } = props;

      const { t } = useI18n();
      const open = openState.value;

      const target = useToolHeader(
        { toolName: entry.toolName, pluginId: entry.pluginId, localId: entry.localId },
        entry.args ?? {},
      );

      if (entry.kind === 'user') {
        return (
          <div class="ledger-enter flex justify-end py-4" aria-label={t('entry.tagYou')}>
            <p class="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm border border-rule bg-raised px-4 py-3 text-paper">
              <PluginText text={entry.text} />
            </p>
          </div>
        );
      }

      if (entry.kind === 'thought') {
        const content = assistantContent(entry.rawThought ?? entry.text, entry.plainThought);
        if (content.actions || content.diagnostic)
          return (
            <div class="ledger-enter py-2">
              <AssistantContent raw={entry.rawThought ?? entry.text} />
            </div>
          );
        const preview = entry.text.replace(/\s+/g, ' ').trim();
        return (
          <div class="ledger-enter py-2">
            <section class="overflow-hidden rounded-xl border border-rule/70 bg-panel/50">
              <FButton
                variant="ghost"
                size="sm"
                onClick={() => (openState.value = !openState.value)}
                aria-expanded={open}
                aria-controls={thoughtId}
                aria-label={t('entry.thought')}
                class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-dim transition-colors hover:bg-raised/50 hover:text-paper focus-visible:outline-dim"
              >
                <EntryIcon kind="thought" live={entry.live} />
                <span class="min-w-0 flex-1">
                  <span class="flex items-center gap-2 text-xs font-medium text-paper/80">
                    {t(entry.live ? 'tool.thinking' : 'entry.thought')}
                    {entry.live && (
                      <span aria-hidden="true" class="h-1.5 w-1.5 rounded-full bg-dim motion-safe:animate-pulse" />
                    )}
                  </span>
                  {!open && preview !== '' && (
                    <span class="mt-1 block truncate text-xs text-dim">
                      {preview.slice(0, 180)}
                      {preview.length > 180 ? '…' : ''}
                    </span>
                  )}
                </span>
                <Chevron open={open} />
              </FButton>
              <div id={thoughtId} hidden={!open}>
                {open && (
                  <div class="border-t border-rule/60 px-4 py-3">
                    <div class="border-l-2 border-dim/30 pl-4 text-sm leading-relaxed">
                      <StreamingMarkdown content={entry.text} isStreaming={entry.live === true} />
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        );
      }

      if (entry.kind === 'tool_call' || entry.kind === 'tool_result') {
        const result = entry.resultEntry ?? (entry.kind === 'tool_result' ? entry : undefined);
        const state =
          result === undefined
            ? toolRunning
              ? 'running'
              : 'waiting'
            : result.success === false
              ? 'failed'
              : result.success === true
                ? 'success'
                : 'completed';
        const status = t(`tool.execution.${state}`);
        return (
          <div class="ledger-enter py-1.5">
            <div
              class={`overflow-hidden rounded-lg border text-xs ${result === undefined ? 'border-amber-400/30 bg-amber-400/5' : result.success === false ? 'border-verdict/40 bg-verdict/5' : 'border-rule/70 bg-panel/60'}`}
            >
              <div class="flex flex-wrap items-center gap-2.5 px-3 py-2.5">
                <EntryIcon kind="tool" live={state === 'running'} />
                <span class="min-w-0 break-all font-mono text-paper">
                  {entry.toolName ?? t('tool.activityCall')}
                </span>
                <ToolOriginTag origin={entry.toolOrigin} pluginId={entry.pluginId} />
                <span
                  class="min-w-0 flex-1 truncate text-dim"
                  title={typeof target === 'string' ? target : undefined}
                >
                  {typeof target === 'string' ? target : ''}
                </span>
                <span
                  role="img"
                  aria-label={status}
                  title={status}
                  class="tool-execution-status shrink-0 p-1"
                  data-state={state}
                >
                  <span aria-hidden="true" class="tool-execution-led" />
                </span>
              </div>
              {result?.success === false && (
                <div role="alert" class="space-y-2 border-t border-verdict/30 px-3 py-3">
                  <p class="font-medium text-verdict">
                    {t('tool.execution.failed')}
                    {result.errorCode ? ` · ${result.errorCode}` : ''}
                  </p>
                  <PlainResultBody text={result.text.trim() === '' ? t('tool.failureNoDetail') : result.text} />
                </div>
              )}
              <ToolConversationDetails
                toolName={entry.toolName}
                args={entry.args}
                pluginId={entry.pluginId}
                localId={entry.localId}
                result={result}
              />
              {result === undefined && !toolRunning && (
                <p class="border-t border-rule/60 px-3 py-2 text-dim">{status}</p>
              )}
            </div>
          </div>
        );
      }

      if (entry.kind === 'status') {
        return (
          <p role="status" class="ledger-enter flex gap-3 py-3 text-sm text-paper">
            <span aria-hidden="true" class="text-pass">
              ✓
            </span>
            {entry.text}
          </p>
        );
      }

      if (entry.kind === 'error') {
        return (
          <div class="ledger-enter flex gap-3 py-3">
            <span aria-hidden="true" class="text-verdict">
              !
            </span>
            <div
              role="alert"
              class="min-w-0 flex-1 space-y-2 rounded-md border border-verdict/40 bg-verdict/5 px-3 py-3 text-sm"
            >
              {entry.errorCode === 'EXECUTION_ERROR' && (
                <p class="font-medium text-verdict">{t('entry.runStopped')}</p>
              )}
              <p class="whitespace-pre-wrap break-words text-paper">
                <PluginText text={entry.text} />
              </p>
              {entry.errorCode === 'EXECUTION_ERROR' && (
                <p class="text-xs text-dim">{t('entry.runStoppedHint')}</p>
              )}
            </div>
          </div>
        );
      }

      // message
      return (
        <div class="ledger-enter flex gap-3 py-3">
          <ActivityMark live={entry.live} />
          <div class="min-w-0 flex-1">
            <StreamingMarkdown content={entry.text} isStreaming={entry.live === true} quoteOrigin={quoteOrigin} />
            {entry.success === false && <p class="mt-2 text-xs text-verdict">{t('entry.runFailed')}</p>}
          </div>
        </div>
      );
    };
  },
  { name: 'LedgerEntry', props: ['entry', 'toolRunning', 'quoteOrigin'], inheritAttrs: false },
);

export default function TimestampedLedgerEntry(props: LedgerEntryProps) {
  return (
    <div class="min-w-0">
      <LedgerEntry {...props} />
      <div
        class={`mb-3 flex min-w-0 flex-wrap items-center gap-3 ${props.entry.kind === 'user' ? 'justify-end' : 'pl-8'}`}
      >
        <EntryTimestamp value={props.entry.resultEntry?.timestamp ?? props.entry.timestamp} />
        <RoundUsage usage={props.entry.resultEntry?.responseUsage ?? props.entry.responseUsage} />
      </div>
    </div>
  );
}
