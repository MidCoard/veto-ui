import { FDisclosure } from '@focess/ui';
import { assistantContent } from '../lib/assistantContent';
import { useI18n } from '../i18n/I18nContext';
import StreamingMarkdown from './StreamingMarkdown';

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function actionSummary(action: Record<string, unknown>, index: number): string {
  const type = stringValue(action.type);
  const target = (value: unknown): string => (typeof value === 'number' ? String(value) : '—');
  switch (type) {
    case 'tool':
      return `tool · ${stringValue(action.tool)}`;
    case 'goto':
      return `goto → ${target(action.index)}`;
    case 'conditional_goto':
      return `conditional_goto · true → ${target(action.true_goto)} · false → ${target(action.false_goto ?? index + 1)}`;
    case 'STOP':
      return `STOP${typeof action.result_binding === 'string' ? ` · ${action.result_binding}` : ''}`;
    default:
      return type;
  }
}

/** Shared reading view for replay envelopes in conversation and Records. */
export default function AssistantContent({ raw, plainText = false }: { raw: string; plainText?: boolean }) {
  const { t } = useI18n();
  const content = assistantContent(raw, plainText);
  return (
    <div class="min-w-0 space-y-2">
      {content.thought && <StreamingMarkdown content={content.thought} />}
      {content.actions && (
        <section class="rounded-md border border-accent/30 bg-accent/5 p-3">
          <h3 class="text-sm text-accent">{t('records.guidedProgram')}</h3>
          <p class="mt-1 text-xs text-dim">{t('records.guidedProgramHint')}</p>
          <ol class="mt-3 space-y-2">
            {content.actions.map((action, index) => (
              <li key={index} class="rounded border border-rule bg-panel px-3 py-2 text-xs">
                <p class="break-words text-paper">{String(action.label ?? action.id ?? index)}</p>
                <p class="mt-0.5 break-words font-mono text-accent">{actionSummary(action, index)}</p>
                {action.inputs !== undefined && (
                  <FDisclosure
                    class="mt-2"
                    summaryAttrs={{
                      class:
                        'cursor-pointer rounded text-dim focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent',
                    }}
                    summary={t('records.arguments')}
                  >
                    <pre class="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words text-paper">
                      {JSON.stringify(action.inputs, null, 2)}
                    </pre>
                  </FDisclosure>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {content.diagnostic && <p class="text-sm text-dim">{t('records.unparsedResponse')}</p>}
      {(raw !== content.thought || content.diagnostic) && (
        <FDisclosure
          summaryAttrs={{
            class:
              'cursor-pointer rounded text-xs text-dim hover:text-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent',
          }}
          summary={t('records.rawPayload')}
        >
          <pre class="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs text-paper">{raw}</pre>
        </FDisclosure>
      )}
    </div>
  );
}
