import { FButton } from '@focess/ui';
import { shallowRef, defineComponent } from 'vue';

import { ApiError } from '../../api/client';
import type { PendingVeto, SessionAgent } from '../../api/types';
import { en } from '../../i18n/en';
import type { MessageKey } from '../../i18n/en';
import { useI18n } from '../../i18n/I18nContext';
import type { Translate } from '../../i18n/I18nContext';
import { useSessions } from '../../state/SessionContext';
import { vetoKey } from '../../state/ledger';
import EntryIcon from './EntryIcon';
import BusyIndicator from '../BusyIndicator';
import { ToolCallCard } from './ToolCards';

/** Inline approval card with the information the user needs to make a decision. */
interface VetoPromptCardProps {
  veto: PendingVeto;
  agentName?: string;
  onResolve: (option: string) => Promise<void>;
}

function isRefusal(option: string): boolean {
  return option.includes('DECLINE') || option.includes('BLOCK') || option.includes('ABORT');
}

/** Normalize API/network errors the same way every other surface does. */
function errorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError) return error.message;
  return t('error.backendUnreachable');
}

/** ACCEPT_AND_MASK_READ → "Accept and mask read" — fallback for unknown future options. */
function humanize(option: string): string {
  return option.replace(/_/g, ' ').toLowerCase();
}

/** Localized label for a backend VetoOption name; humanized enum when no key exists. */
function optionLabel(option: string, t: Translate): string {
  const key = `veto.option.${option}` as MessageKey;
  return en[key] === undefined ? humanize(option) : t(key);
}

function sourcePosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function credentialSource(args: PendingVeto['args'], t: Translate): string | null {
  const { startLine, endLine, startColumn, endColumn } = args;
  if (!sourcePosition(startLine) || !sourcePosition(endLine) || endLine < startLine) return null;
  if (sourcePosition(startColumn) && sourcePosition(endColumn)) {
    if (startLine < endLine) {
      return t('veto.credential.sourceAcrossLines', { startLine, startColumn, endLine, endColumn });
    }
    if (startColumn === endColumn) {
      return t('veto.credential.sourceColumn', { line: startLine, column: startColumn });
    }
    if (startColumn < endColumn) {
      return t('veto.credential.sourceColumns', { line: startLine, start: startColumn, end: endColumn });
    }
  }
  return startLine === endLine
    ? t('veto.credential.sourceLine', { line: startLine })
    : t('veto.credential.sourceRange', { start: startLine, end: endLine });
}

const VetoPromptCard = defineComponent(
  (props: VetoPromptCardProps) => {
    const resolvingState = shallowRef(false);
    const errorState = shallowRef<string | null>(null);
    return () => {
      const { veto, agentName, onResolve } = props;

      const { t } = useI18n();
      const resolving = resolvingState.value;
      const error = errorState.value;
      const credentialImport = veto.scenario === 'CREDENTIAL_IMPORT';
      const source = credentialImport ? credentialSource(veto.args, t) : null;
      const options = credentialImport
        ? veto.options.filter((option) =>
            option === 'SAVE_TEMPORARY' || option === 'SAVE_PERMANENT' || option === 'DECLINE_IMPORT')
        : veto.options;

      const choose = async (option: string): Promise<void> => {
        if (resolvingState.value) return;
        resolvingState.value = true;
        errorState.value = null;
        try {
          await onResolve(option);
        } catch (err) {
          errorState.value = credentialImport ? t('veto.credential.sendFailed') : errorText(err, t);
          resolvingState.value = false;
        }
      };

      // Danger banner: screening flagged this call as DANGEROUS/CRITICAL — surface it prominently so
      // the user sees the risk before choosing, not just the tool name.
      const title = t(credentialImport ? 'veto.credential.title'
        : veto.danger === 'CRITICAL' ? 'veto.blocked' : 'veto.awaitingConfirmation');
      const dangerBanner =
        !credentialImport && veto.danger === 'CRITICAL' ? (
          <p
            role="alert"
            class="text-xs font-semibold text-verdict bg-verdict/10 border border-verdict/50 rounded-md px-2.5 py-1.5"
          >
            {t('veto.warnCritical')}
          </p>
        ) : !credentialImport && veto.danger === 'DANGEROUS' ? (
          <p
            role="alert"
            class="text-xs font-semibold text-verdict bg-verdict/10 border border-verdict/40 rounded-md px-2.5 py-1.5"
          >
            {t('veto.warnDangerous')}
          </p>
        ) : null;

      const footer = (
        <div class="space-y-1.5">
          {dangerBanner}
          {!dangerBanner && <p class="text-xs text-dim">{t(credentialImport ? 'veto.credential.hint' : 'veto.hint')}</p>}
          <div class="flex flex-wrap gap-2">
            {options.map((option) => (
              <FButton
                variant="secondary"
                size="sm"
                key={option}
                disabled={resolving}
                onClick={() => void choose(option)}
                title={credentialImport ? undefined : option}
                class={
                  credentialImport ? undefined : isRefusal(option)
                    ? 'text-xs text-verdict border border-verdict/50 rounded-md px-2.5 py-1 hover:bg-verdict/10 disabled:opacity-50'
                    : 'text-xs text-paper/80 border border-rule rounded-md px-2.5 py-1 hover:text-paper hover:border-dim/60 disabled:opacity-50'
                }
              >
                {optionLabel(option, t)}
              </FButton>
            ))}
          </div>
          {resolving && <BusyIndicator label={t('veto.resolving')} />}
          {error !== null && (
            <p role="alert" class="text-xs text-verdict break-words">
              {error}
            </p>
          )}
        </div>
      );

      return (
        <section
          class="ledger-enter my-2 overflow-hidden rounded-xl border border-rule bg-panel"
          aria-label={source === null ? title : `${title} ${source}`}
        >
          <header class="flex items-center gap-3 border-b border-rule/60 px-4 py-3">
            <EntryIcon kind="tool" />
            <div class="min-w-0">
              <p class="text-sm font-medium text-paper">{title}</p>
              {credentialImport ? (
                source !== null && <p class="text-xs text-dim">{source}</p>
              ) : (
                <p class="text-xs text-dim break-all">
                  {t('veto.requestedBy', { agent: agentName || veto.agentId })}
                  {agentName && agentName !== veto.agentId && <span class="ml-2 font-mono">{veto.agentId}</span>}
                </p>
              )}
            </div>
            <span aria-hidden="true" class="ml-auto h-2 w-2 rounded-full bg-amber-400" />
          </header>
          {!credentialImport && (
            <div class="p-3">
              <ToolCallCard toolName={veto.toolName} args={veto.args} />
            </div>
          )}
          <div class="border-t border-rule/60 bg-raised/20 px-4 py-3">{footer}</div>
        </section>
      );
    };
  },
  { name: 'VetoPromptCard', props: ['veto', 'agentName', 'onResolve'], inheritAttrs: false },
);

export function PendingVetoCards({ agents }: { agents: SessionAgent[] | null }) {
  const { vetoes, resolveVeto, busStatus } = useSessions();
  if (vetoes.length === 0) return null;
  return (
    <fieldset disabled={busStatus !== 'connected'} class="min-w-0">
      {vetoes.map((veto) => (
        <VetoPromptCard
          key={vetoKey(veto)}
          agentName={agents?.find((agent) => agent.id === veto.agentId)?.name}
          veto={veto}
          onResolve={(option) => resolveVeto(veto, option)}
        />
      ))}
    </fieldset>
  );
}
