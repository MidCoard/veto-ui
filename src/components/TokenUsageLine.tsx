import { FDisclosure } from '@focess/ui';
import type { TokenUsage } from '../lib/tokenUsage';
import { useI18n } from '../i18n/I18nContext';

/** One compact summary, with exact values available by keyboard or pointer. */
export default function TokenUsageLine({ usage }: { usage?: TokenUsage }) {
  const { t, lang } = useI18n();
  const format = (value: number | null | undefined, compact = false) =>
    value == null
      ? '—'
      : value.toLocaleString(lang, compact ? { notation: 'compact', maximumFractionDigits: 1 } : undefined);
  const contextRatio =
    usage?.context != null && usage.max != null && usage.max > 0
      ? (usage.context / usage.max).toLocaleString(lang, { style: 'percent', maximumFractionDigits: 1 })
      : '—';
  const cache = usage?.cache;
  const cacheRatio =
    cache?.read != null && cache.input > 0
      ? (cache.read / cache.input).toLocaleString(lang, {
          style: 'percent',
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        })
      : '—';
  return (
    <FDisclosure
      aria-label={t('status.tokens')}
      class="group min-w-0 flex-1 text-[11px] text-dim"
      summaryAttrs={{
        class:
          'flex cursor-pointer list-none flex-wrap items-center justify-end gap-x-3 gap-y-1 rounded py-1 hover:text-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden',
      }}
      v-slots={{
        summary: () => (
          <>
            <span class="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span>{t('usage.totalShort')}</span>
              <span class="font-mono tabular-nums text-paper/85">{format(usage?.total, true)}</span>
            </span>
            <span class="inline-flex items-baseline gap-1.5 whitespace-nowrap">
              <span>{t('status.contextTokens')}</span>
              <span class="font-mono tabular-nums text-paper/85">{contextRatio}</span>
            </span>
            <svg
              aria-hidden="true"
              class="h-3 w-3 shrink-0 group-open:rotate-180"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
            >
              <path d="m3 4.5 3 3 3-3" />
            </svg>
            <span class="sr-only">{t('usage.expandDetails')}</span>
          </>
        ),
      }}
    >
      <dl class="mt-1 grid grid-cols-[max-content_minmax(0,max-content)] justify-end gap-x-1.5 border-t border-rule pt-1 leading-5">
        <div class="contents">
          <dt class="text-right">{t('status.tokensUsed')}:</dt>
          <dd class="min-w-0 break-words text-right font-mono tabular-nums">{format(usage?.total)}</dd>
        </div>
        <div class="contents">
          <dt class="text-right">{t('status.contextTokens')}:</dt>
          <dd class="min-w-0 break-words text-right font-mono tabular-nums">
            {format(usage?.context)} / {format(usage?.max)}
          </dd>
        </div>
        <div class="contents" title={t('usage.cacheHelp')}>
          <dt class="text-right">{t('usage.cacheRatio')}:</dt>
          <dd class="text-right font-mono tabular-nums">{cacheRatio}</dd>
        </div>
      </dl>
    </FDisclosure>
  );
}
