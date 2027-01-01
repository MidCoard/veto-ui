import { FButton } from '@focess/ui';
import type { VNodeChild } from 'vue';
import { useSubscription, createScope, readScope } from '../state/vue';
import { shallowRef, defineComponent } from 'vue';
import { RecordNavigation } from '../state/RecordNavigation';

import { apiRequest } from '../api/client';
import { useI18n } from '../i18n/I18nContext';

export type QuoteOrigin = { session: string; agent: string; turn: number };
type Match = {
  turn: number;
  kind: string;
  field: string;
  url: string;
  method: string;
  excerpt: string;
  highlightStart: number;
  highlightEnd: number;
  sourceStart: number;
  sourceEnd: number;
};
type Check = {
  id: string;
  references?: { messageIndex: number; status: string }[];
  status: 'matched' | 'not_found' | 'ambiguous' | 'unavailable';
  matches: Match[];
};
const QuoteContext = createScope<{
  checks: Check[] | null;
  failed: boolean;
  enabled: boolean;
  origin?: QuoteOrigin;
}>({ checks: null, failed: false, enabled: false });

export const QuoteChecks = defineComponent(
  (props: { origin?: QuoteOrigin; body: string; streaming: boolean; children?: VNodeChild }, { slots }) => {
    const resultState = shallowRef<{ key: string; checks: Check[] | null; failed: boolean } | null>(null);
    const verifyCitations = useSubscription();
    return () => {
      const { origin, body, streaming } = props;
      const children = slots.default?.();

      const key = origin ? `${origin.session}/${origin.agent}/${origin.turn}/${body}` : '';
      const result = resultState.value;
      verifyCitations(() => {
        if (!origin || streaming || !/\]\(cite:[A-Za-z0-9_-]{1,64}\)/.test(body)) return;
        const controller = new AbortController();
        const { session, agent, turn } = origin;
        void apiRequest<Check[]>(
          `/api/sessions/${encodeURIComponent(session)}/agents/${encodeURIComponent(agent)}/records/${turn}/quote-check`,
          { method: 'POST', body: { body }, signal: controller.signal, timeoutMs: 12_000 },
        )
          .then((checks) => {
            if (!controller.signal.aborted) resultState.value = { key, checks, failed: false };
          })
          .catch(() => {
            if (!controller.signal.aborted) resultState.value = { key, checks: null, failed: true };
          });
        return () => controller.abort();
      }, [key, streaming]);
      const current = result?.key === key ? result : null;
      return (
        <QuoteContext.Provider
          value={{
            checks: current?.checks ?? null,
            failed: current?.failed ?? false,
            enabled: origin !== undefined && !streaming,
            origin,
          }}
        >
          {children}
        </QuoteContext.Provider>
      );
    };
  },
  { name: 'QuoteChecks', props: ['origin', 'body', 'streaming'], inheritAttrs: false },
);

export const ActiveCitation = defineComponent(
  (props: { id: string; children?: VNodeChild }, { slots }) => {
    const openState = shallowRef(false);
    return () => {
      const { id } = props;
      const children = slots.default?.();

      const open = openState.value;
      const { checks, failed, enabled, origin } = readScope(QuoteContext);
      const { t } = useI18n();
      const navigate = readScope(RecordNavigation);
      const check = checks?.find((item) => item.id === id);
      const status =
        !enabled || failed ? 'unavailable' : checks === null ? 'pending' : (check?.status ?? 'unavailable');
      return (
        <span class="relative">
          <FButton
            variant="ghost"
            size="sm"
            class="text-accent underline underline-offset-2"
            aria-expanded={open}
            onClick={() => (openState.value = !open)}
          >
            {children}
          </FButton>
          {open && (
            <span class="block rounded border border-rule bg-panel p-3 not-italic text-xs" aria-live="polite">
              {check?.matches.length && check.references?.some((ref) => ref.status !== 'matched') ? (
                <span class="block mb-2">{t('quote.partial')}</span>
              ) : null}
              {!check?.matches.length ? (
                <span>{t(`quote.${status}`)}</span>
              ) : (
                <span>
                  <span class="text-accent">
                    {t(
                      check.status === 'ambiguous'
                        ? 'quote.ambiguous'
                        : check.matches[0].kind === 'web'
                          ? 'quote.web'
                          : 'quote.conversation',
                    )}
                  </span>
                  {check.matches.map((match, index) => (
                    <span key={index} class="block my-2 rounded border border-rule p-2">
                      {navigate && origin && (
                        <FButton
                          variant="ghost"
                          size="sm"
                          class="mb-2 text-accent underline underline-offset-2"
                          onClick={() =>
                            navigate({
                              session: origin.session,
                              agent: origin.agent,
                              turn: match.turn,
                              field: match.field,
                              start: match.sourceStart,
                              end: match.sourceEnd,
                              text: match.excerpt.slice(match.highlightStart, match.highlightEnd),
                            })
                          }
                        >
                          {t(match.kind === 'web' ? 'quote.openWebSource' : 'quote.openMessage')}
                        </FButton>
                      )}
                      <span class="block whitespace-pre-wrap break-words text-paper">
                        {match.excerpt.slice(0, match.highlightStart)}
                        <mark class="quotation-highlight">
                          {match.excerpt.slice(match.highlightStart, match.highlightEnd)}
                        </mark>
                        {match.excerpt.slice(match.highlightEnd)}
                      </span>
                      {/^https?:\/\//i.test(match.url) && (
                        <a
                          class="mt-2 block break-all text-accent underline"
                          href={match.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {match.url}
                        </a>
                      )}
                    </span>
                  ))}
                </span>
              )}
            </span>
          )}
        </span>
      );
    };
  },
  { name: 'ActiveCitation', props: ['id'], inheritAttrs: false },
);
