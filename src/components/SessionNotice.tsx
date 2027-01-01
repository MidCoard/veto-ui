import { FButton } from '@focess/ui';
import { useI18n } from '../i18n/I18nContext';
import { useSessions } from '../state/SessionContext';

/** Server-authored transient guidance; never part of the conversation ledger. */
export default function SessionNotice({ sessionId, agentId }: { sessionId: string | null; agentId?: string }) {
  const { sessions, notices, dismissNotice } = useSessions();
  const { t } = useI18n();
  const session = sessions?.find((candidate) => candidate.id === sessionId);
  if (!session) return null;
  const scopedKey = JSON.stringify([session.id, agentId ?? session.primaryAgentId]);
  const sharedKey = JSON.stringify([session.id, null]);
  const key = notices?.[scopedKey] ? scopedKey : sharedKey;
  const notice = notices?.[key];
  if (!notice) return null;
  return (
    <div
      class={`mb-2 flex min-w-0 items-start gap-2 text-xs ${notice.level === 'ERROR' ? 'text-tone-red' : notice.level === 'WARNING' ? 'text-tone-amber' : 'text-dim'}`}
    >
      <p
        role={notice.level === 'ERROR' ? 'alert' : 'status'}
        class="min-w-0 flex-1 whitespace-pre-wrap break-words"
      >
        {notice.text}
      </p>
      <FButton
        variant="ghost"
        size="sm"
        onClick={() => dismissNotice(key)}
        aria-label={t('notice.dismiss')}
        class="shrink-0 rounded px-2 py-1 hover:text-paper"
      >
        ×
      </FButton>
    </div>
  );
}
