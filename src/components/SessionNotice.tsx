import { useI18n } from '../i18n/I18nContext';
import { useSessions } from '../state/SessionContext';

/** Server-authored transient guidance; never part of the conversation ledger. */
export default function SessionNotice({ sessionName, agentId }: { sessionName: string | null; agentId?: string }) {
  const { sessions, notices, dismissNotice } = useSessions();
  const { t } = useI18n();
  const session = sessions?.find(candidate => candidate.name === sessionName);
  if (!session) return null;
  const scopedKey = JSON.stringify([session.id, agentId ?? session.primaryAgentId]);
  const sharedKey = JSON.stringify([session.id, null]);
  const key = notices?.[scopedKey] ? scopedKey : sharedKey;
  const notice = notices?.[key];
  if (!notice) return null;
  return <div className={`mb-2 flex min-w-0 items-start gap-2 text-xs ${notice.level === 'ERROR' ? 'text-tone-red' : notice.level === 'WARNING' ? 'text-tone-amber' : 'text-dim'}`}>
    <p role={notice.level === 'ERROR' ? 'alert' : 'status'} className="min-w-0 flex-1 whitespace-pre-wrap break-words">{notice.text}</p>
    <button type="button" onClick={() => dismissNotice(key)} aria-label={t('notice.dismiss')}
      className="ui-button shrink-0 rounded px-2 py-1 hover:text-paper">×</button>
  </div>;
}
