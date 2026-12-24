import { useCallback, useEffect, useMemo, useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { useWallet } from '../lib/wallet';
import { suiClient, shortAddress } from '../lib/sui';
import { copyText } from '../lib/clipboard';
import { isEnokiWallet } from '@mysten/enoki';
import EnokiLogin from '../components/EnokiLogin';
import { walletBrandClass } from '../lib/walletBrand';
import './authority.css';

const MULTISIG = '0x448c31b2c45059637fed544babd89239433bbf60847afd00891d8369f7080d0a';
const HOT = '0xa85d943f7940369f8bc6d8bf956e24a8eae88d682efd283c04ad2be7070f65d7';
const MULTISIG_MEMBERS = [
  '0xd0e71123f2a6c591f6f05b6cd0f356c93dec62cda5898371cf076e702ce4203e',
  '0x872fa8ef14b4e49e9b2fa6de044c0c59691915b08f3583dc20b344f192958cb0',
  '0x10edf8f07c082d5098729bd2ea60f444c13cfd21e64200fca11ac0b342d3fcdc',
];
const V2_CONFIG = '0x1ea5aa7287955ccf8a6fbcb37a1cd2cb955ee14af1c1dd7db233206be822f495';
const V2_ADMIN_CAP = '0xe3f618e209b86991e14887b74902c6c9d5e2de9aaa93b516748049a561b733dd';
const V2_UPGRADE_CAP = '0x9b9d074358d485d8cf2c55573501203fa094c7d75d2a3344670d6107208039e5';
const ROTATION_PACKAGE = (import.meta as any).env?.VITE_SETTLEMENT_V2_ROTATION_PACKAGE_ID || '';

const CAPS = [
  { name: 'Settlement v2 UpgradeCap (new)', id: V2_UPGRADE_CAP, note: 'Fresh deployment; already multisig' },
  { name: 'Settlement v2 AdminCap (old)', id: '0x138032ff3b8cd853280a6d5085b3d540fba59e3c096adf2a0f7cc5b8a8bf6a7d', note: 'Old deployment — legacy', legacy: true },
  { name: 'Settlement v2 UpgradeCap (old)', id: '0x672a38ff933be8637b4f5643eca6e2cfbde25c8676e29935ce8a34e3e7bf3d15', note: 'Old deployment — legacy', legacy: true },
  { name: 'FeeAdminCap v2 (old)', id: '0xe5a37557bef4532741fdf0d301116ac76a9041c62c6976c8e72d4f3b6124b070', note: 'Old deployment — legacy', legacy: true },
  { name: 'Settlement v1 UpgradeCap', id: '0x05237ccee01af33557f05fe3c21a97ecc9f60fc64cae72a7ff46f2134bb62b76', note: 'Legacy settlement', legacy: true },
  { name: 'Securities UpgradeCap', id: '0x675191e63290065c3731922ecb39178e12ee708f8b7e47b3298716631c3b8ba2', note: 'Archived legacy package', archived: true },
];

type Row = (typeof CAPS)[number] & { owner: string; status: 'loading' | 'ok' | 'fail' | 'error' | 'legacy' | 'archived' };

export default function AuthorityPage() {
  const { account, wallets, connect, connecting, signAndExecute } = useWallet();
  const [rows, setRows] = useState<Row[]>(CAPS.map((cap) => ({ ...cap, owner: '', status: 'loading' })));
  const [config, setConfig] = useState<{ admin: string; treasury: string; paused: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setError('');
    const next = await Promise.all(CAPS.map(async (cap) => {
      try {
        const result: any = await suiClient.getObject({ objectId: cap.id, include: { json: true, type: true } });
        const owner = String(result.object?.owner?.AddressOwner || result.object?.owner?.$kind || 'unknown');
        return { ...cap, owner, status: cap.archived ? 'archived' : cap.legacy ? 'legacy' : owner.toLowerCase() === MULTISIG ? 'ok' : 'fail' } as Row;
      } catch {
        return { ...cap, owner: 'unreadable', status: 'error' } as Row;
      }
    }));
    setRows(next);
    try {
      const result: any = await suiClient.getObject({ objectId: V2_CONFIG, include: { json: true } });
      const json = result.object?.json || {};
      setConfig({ admin: String(json.admin || ''), treasury: String(json.treasury || ''), paused: Boolean(json.paused) });
    } catch {
      setConfig(null);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const signer = account?.address?.toLowerCase() || '';
  const isMember = MULTISIG_MEMBERS.includes(signer);
  const isAggregate = signer === MULTISIG.toLowerCase();
  const isAdmin = signer === HOT.toLowerCase() || isAggregate || isMember;
  const failures = rows.filter((row) => row.status === 'fail' || row.status === 'error').length;
  const configReady = config?.admin?.toLowerCase() === MULTISIG.toLowerCase() && config?.treasury?.toLowerCase() === MULTISIG.toLowerCase();

  const pending = useMemo(() => rows.filter((row) => !row.legacy && !row.archived && row.owner && row.owner !== 'unknown' && row.owner.toLowerCase() !== MULTISIG), [rows]);

  async function transferCap(row: Row) {
    if (!account || signer !== row.owner.toLowerCase()) {
      setError('Connect the wallet that currently owns this cap.');
      return;
    }
    if (row.id === V2_ADMIN_CAP && config?.admin?.toLowerCase() !== MULTISIG.toLowerCase()) {
      setError('Rotate the v2 config admin before transferring this AdminCap, or the multisig will not be able to use it.');
      return;
    }
    if (!window.confirm(`Transfer ${row.name} to the multisig?`)) return;
    setBusy(row.id); setError(''); setNote('');
    try {
      const tx = new Transaction();
      tx.transferObjects([tx.object(row.id)], MULTISIG);
      const result = await signAndExecute(tx);
      setNote(`Transferred. ${result.digest}`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(''); }
  }

  async function rotateAdmin() {
    if (!ROTATION_PACKAGE) { setError('Set VITE_SETTLEMENT_V2_ROTATION_PACKAGE_ID after the audited upgrade is published.'); return; }
    if (!window.confirm('Set the v2 config admin to the multisig?')) return;
    setBusy('admin'); setError(''); setNote('');
    try {
      const tx = new Transaction();
      tx.moveCall({
        target: `${ROTATION_PACKAGE}::config::set_admin`,
        arguments: [tx.object(V2_ADMIN_CAP), tx.object(V2_CONFIG), tx.pure.address(MULTISIG)],
      });
      const result = await signAndExecute(tx);
      setNote(`Admin rotated. ${result.digest}`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(''); }
  }

  async function setTreasury() {
    if (!ROTATION_PACKAGE) { setError('Set VITE_SETTLEMENT_V2_ROTATION_PACKAGE_ID after the audited upgrade is published.'); return; }
    if (!window.confirm('Set the v2 fee treasury to the multisig?')) return;
    setBusy('treasury'); setError(''); setNote('');
    try {
      const tx = new Transaction();
      tx.moveCall({
        target: `${ROTATION_PACKAGE}::config::set_treasury`,
        arguments: [tx.object(V2_ADMIN_CAP), tx.object(V2_CONFIG), tx.pure.address(MULTISIG)],
      });
      const result = await signAndExecute(tx);
      setNote(`Treasury updated. ${result.digest}`);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(''); }
  }

  return (
    <main className="authority-page">
      <header className="authority-head">
        <div><span className="authority-kicker">FTW.AG · SECURITY OPERATIONS</span><h1>Authority control</h1></div>
        <a href="/">← Back to FTW</a>
      </header>

      <section className="authority-summary">
        <div><span>MULTISIG</span><strong className="mono">{shortAddress(MULTISIG)}</strong><button onClick={() => void copyText(MULTISIG)}>Copy</button></div>
        <div><span>V2 CONFIG ADMIN</span><strong className="mono">{config ? shortAddress(config.admin) : '—'}</strong></div>
        <div><span>V2 TREASURY</span><strong className="mono">{config ? shortAddress(config.treasury) : '—'}</strong></div>
        <div><span>CHECKER</span><strong className={failures ? 'bad' : 'good'}>{failures ? `${failures} FAIL` : 'ALL PASS'}</strong></div>
      </section>

      {!account ? (
        <div className="authority-connect">
          <div><strong>Connect the signing wallet</strong><span>Use the wallet that owns the capability. The multisig can only sign caps already owned by the multisig.</span></div>
          <div className="authority-connect-actions">
            {wallets.filter((w: any) => !isEnokiWallet(w)).map((w: any) => (
              <button key={w.name} type="button" className={`authority-wallet ${walletBrandClass(w.name)}`} onClick={() => void connect(w)} disabled={connecting}>{connecting ? 'Connecting…' : `Connect ${w.name}`}</button>
            ))}
            <EnokiLogin compact />
          </div>
        </div>
      ) : (
        <div className={`authority-connected${isAdmin ? ' authorized' : ''}`}>
          <span>Connected as <strong className="mono">{shortAddress(account.address)}</strong></span>
          <span>{isMember ? `Multisig member ${MULTISIG_MEMBERS.indexOf(signer) + 1} of 3 — signatures can authorize multisig-owned objects.` : isAggregate ? 'Aggregate multisig address connected.' : isAdmin ? 'Hot key connected — can sign hot-owned authority.' : 'Not the hot key or multisig.'}</span>
        </div>
      )}
      {!account && <p className="authority-warning">Read-only until the correct wallet is connected.</p>}
      {account && isMember && <p className="authority-warning">Member ${MULTISIG_MEMBERS.indexOf(signer) + 1} of 3. The multisig needs a second member signature. Hot-owned caps still require the hot key.</p>}
      {account && !isAdmin && <p className="authority-warning">This wallet is not the hot key or multisig. The page is read-only for this account.</p>}

      <section className="authority-grid">
        <div className="authority-panel">
          <h2>Capabilities</h2>
          <p className="authority-muted">Target: multisig. A cap is only complete when the on-chain owner is the multisig.</p>
          <div className="authority-table">
            {rows.map((row) => (
              <div className="authority-row" key={row.id}>
                <div><strong>{row.name}</strong><small className="mono">{row.id.slice(0, 10)}…{row.id.slice(-6)}</small><em>{row.note}</em></div>
                <div><span className={`authority-status ${row.status}`}>{row.status}</span><small className="mono">{row.owner === 'unknown' ? '—' : shortAddress(row.owner)}</small></div>
                <button type="button" disabled={Boolean(row.legacy || row.archived) || !account || signer !== row.owner.toLowerCase() || row.owner.toLowerCase() === MULTISIG || busy === row.id} onClick={() => void transferCap(row)}>{busy === row.id ? 'Signing…' : 'Transfer'}</button>
              </div>
            ))}
          </div>
        </div>

        <div className="authority-panel">
          <h2>V2 config</h2>
          <div className="authority-callout">
            <strong>Upgrade required first</strong>
            <p>The published v2 package does not yet contain <code>config::set_admin</code>. Publish the reviewed build, set <code>VITE_SETTLEMENT_V2_ROTATION_PACKAGE_ID</code>, then rotate.</p>
          </div>
          <div className="authority-actions">
            <button type="button" disabled={!ROTATION_PACKAGE || !account || busy === 'admin'} onClick={() => void rotateAdmin()}>{busy === 'admin' ? 'Signing…' : 'Set admin to multisig'}</button>
            <button type="button" disabled={!ROTATION_PACKAGE || !account || busy === 'treasury'} onClick={() => void setTreasury()}>{busy === 'treasury' ? 'Signing…' : 'Set treasury to multisig'}</button>
          </div>
          <div className="authority-callout secondary">
            <strong>Order matters</strong>
            <p>1. Upgrade. 2. Current admin calls <code>set_admin</code> with the AdminCap. 3. Transfer AdminCap to multisig. 4. Multisig sets treasury.</p>
          </div>
        </div>
      </section>

      <section className="authority-panel wide">
        <h2>Remaining actions</h2>
        <p className="authority-muted">{pending.length} caps still need an owner change. {configReady ? 'Config admin and treasury are on the multisig.' : 'Config admin and treasury are not both on the multisig.'}</p>
        <ol>
          {pending.map((row) => <li key={row.id}><strong>{row.name}</strong> <span className="mono">{shortAddress(row.owner)}</span> → multisig</li>)}
          {!pending.length && <li>No cap transfers pending.</li>}
          {!configReady && <li>Complete the v2 admin/treasury rotation.</li>}
          <li>Re-run the on-chain authority check and require 0 FAIL.</li>
        </ol>
      </section>

      {note && <p className="authority-note">{note}</p>}
      {error && <p className="authority-error">{error}</p>}
      <footer className="authority-foot"><span>Never enter a private key on this page.</span><a href="/docs">Security docs</a></footer>
    </main>
  );
}
