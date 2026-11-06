import React, { useEffect, useState } from 'react';
import { normalizeBackendAddress } from '../config/backend';
import { useAuth } from '../state/AuthContext';
import { useI18n } from '../i18n/I18nContext';

const BackendAddressControl: React.FC = () => {
  const { t } = useI18n();
  const { addressInput, changeAddress, connection, status } = useAuth();
  const [draft, setDraft] = useState(addressInput);
  const [invalidDraft, setInvalidDraft] = useState(false);
  const signedIn = status === 'signedIn';
  useEffect(() => { setDraft(addressInput); setInvalidDraft(false); }, [addressInput]);
  const connect = (): void => {
    let address: string;
    try { address = normalizeBackendAddress(draft); } catch { setInvalidDraft(true); return; }
    setInvalidDraft(false);
    setDraft(address);
    if (address !== addressInput) changeAddress(address);
  };
  const invalid = invalidDraft || connection === 'invalid';
  return (
    <section aria-label={t('backend.connection')} className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <span title={t('backend.connection')} className="min-w-0 truncate text-xs font-medium text-dim">{t('backend.connection')}</span>
        <span role="status" className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-dim">
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${connection === 'online' ? 'bg-emerald-400' : connection === 'checking' ? 'bg-accent animate-pulse motion-reduce:animate-none' : 'bg-dim/60'}`} />
          {t(`backend.${connection}`)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <label className="flex flex-1 min-w-0 items-center">
          <input type="text" inputMode="url" autoComplete="off" spellCheck={false}
            value={signedIn ? draft : addressInput} onChange={(event) => {
              setInvalidDraft(false);
              if (signedIn) setDraft(event.target.value);
              else changeAddress(event.target.value);
            }}
            onKeyDown={(event) => {
              if (signedIn && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault(); connect();
              }
            }}
            aria-invalid={invalid} aria-describedby={invalid ? 'backend-address-help' : undefined}
            aria-label={t('backend.address')}
            className="ui-control w-full min-w-0 font-mono tabular-nums" />
        </label>
        {signedIn && <button type="button" className="ui-button shrink-0 rounded-md bg-accent px-3 py-2 text-xs font-medium text-onaccent hover:bg-accent/85 disabled:opacity-50" onClick={connect}
          disabled={draft === addressInput}>{t('backend.connect')}</button>}
      </div>
      {invalid && (
        <p id="backend-address-help" className="text-xs leading-relaxed text-verdict">
          {t('backend.invalidAddress')}
        </p>
      )}
    </section>
  );
};

export default BackendAddressControl;
