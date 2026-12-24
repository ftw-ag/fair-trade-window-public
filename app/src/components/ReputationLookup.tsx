import { useState } from 'react';
import { fetchReputation, type Reputation } from '../lib/tape';
import { shortAddress, suiClient } from '../lib/sui';
import { SUI_NETWORK_LABEL } from '../config';
import { suinsClient } from '../lib/suins';

import { useI18n } from '../lib/i18n';

export default function ReputationLookup({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const [address, setAddress] = useState('');
  const [result, setResult] = useState<Reputation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resolvedName, setResolvedName] = useState('');
  const [resolvedAddress, setResolvedAddress] = useState('');

  async function check(event: React.FormEvent) {
    event.preventDefault();
    const raw = address.trim();
    const isAddress = /^0x[0-9a-fA-F]{1,64}$/.test(raw);
    const name = raw.toLowerCase().endsWith('.sui') ? raw.toLowerCase() : `${raw.toLowerCase()}.sui`;
    if (!isAddress && !/^(?:[a-z0-9-]+\.)+sui$/.test(name)) {
      setError('Enter a Sui wallet address or SuiNS name.');
      setResult(null);
      return;
    }
    setBusy(true);
    setError('');
    setResolvedName('');
    setResolvedAddress('');
    try {
      let target = raw;
      if (!isAddress) {
        const native = await suiClient.core.resolveNameServiceAddress({ name }).catch(() => null);
        let resolved = native?.address ?? null;
        if (!resolved) {
          const record = await suinsClient.getNameRecord(name).catch(() => null);
          resolved = record?.targetAddress || null;
        }
        if (!resolved) {
          setError(`No SuiNS address is set for ${name}.`);
          setResult(null);
          return;
        }
        target = resolved;
        setResolvedName(name);
        setResolvedAddress(target);
      }
      const rep = await fetchReputation(target);
      setResult(rep);
      if (!rep) setError('No indexed reputation data for this wallet.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resolve that wallet.');
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`rep-lookup surface${compact ? ' compact' : ''}`}>
      <div className="rep-lookup-head">
        <div>
          <span className="eyebrow">{t('lobby.counterparty')}</span>
          <h3>{t('lobby.suinsWallet')}</h3>
        </div>
        <span className="hint">{SUI_NETWORK_LABEL}</span>
      </div>
      <form className="rep-lookup-form" onSubmit={check}>
        <input
          className="input mono"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="0xwallet or name.sui"
          aria-label="Wallet address or SuiNS name to look up"
        />
        <button className="btn secondary small" type="submit" disabled={busy}>
          {busy ? t('lobby.checking') : t('lobby.check')}
        </button>
      </form>
      {error && <p className="hint">{error}</p>}
      {resolvedName && resolvedAddress && (
        <p className="hint">Resolved <b>{resolvedName}</b> · <span className="mono">{shortAddress(resolvedAddress)}</span></p>
      )}
      {result && (
        <div className="rep-lookup-result">
          <div className="rep-score">
            <strong>{result.score ?? '—'}</strong>
            <span>{result.confidence} confidence</span>
          </div>
          <div className="rep-facts">
            <span><b>{result.completed}</b> completed</span>
            {typeof result.expired === 'number' && <span><b>{result.expired}</b> expired</span>}
            {typeof result.expiredLocked === 'number' && result.expiredLocked > 0 && <span><b>{result.expiredLocked}</b> locked then expired</span>}
            <span><b>{result.uniqueCounterparties}</b> counterparties</span>
            <span className="mono">{shortAddress(result.address)}</span>
          </div>
          {result.roles?.host && (
            <p className="hint">
              Host: {result.roles.host.completed} completed · {Math.round(result.roles.host.completionRate * 100)}% completion
            </p>
          )}
          {result.roles?.guest && (
            <p className="hint">
              Guest: {result.roles.guest.completed} completed · {Math.round(result.roles.guest.completionRate * 100)}% completion
            </p>
          )}
          <p className="hint rep-disclaimer">Factual settlement history, not a credit score or merchant badge.</p>
        </div>
      )}
    </section>
  );
}
