import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Transaction } from '@mysten/sui/transactions';
import { useWallet } from '../lib/wallet';
import { useDialogA11y } from '../lib/useDialogA11y';
import {
  buildRecover,
  buildRecoverV2,
  fetchSessionRecord,
  shortAddress,
  type SessionRecord,
} from '../lib/sui';
import { fetchSessionEscrows } from '../lib/dynamicFields';
import { buildCanonicalRecover, SETTLEMENT_PACKAGE_ID } from '../lib/settlementSdk';
import { V2_PACKAGE_ID, V2_LEGACY_PACKAGE_IDS, cancelV2, approveCancelV2, expireV2, withdrawV2 } from '../lib/settlementV2Sdk';
import { fetchMySessions, type SessionSummary } from '../lib/sessionHistory';

type Props = { address: string; onClose: () => void };

function now() { return Date.now(); }

function actionFor(record: SessionRecord): 'cancel' | 'expire' | 'withdraw' | 'locked' | 'done' {
  const s = record.session;
  if (s.status === 3) return 'done';
  if (s.status === 4) return 'withdraw';
  if (s.status === 1 && now() < s.deadlineMs) return 'locked';
  if (now() >= s.deadlineMs) return 'expire';
  if (s.status === 0) return 'cancel';
  return 'locked';
}

function statusLabel(record: SessionRecord): string {
  const action = actionFor(record);
  if (action === 'done') return 'Settled';
  if (action === 'withdraw') return 'Cancelled · items available';
  if (action === 'locked') return `Both sides ready · locked until ${new Date(record.session.deadlineMs).toLocaleString()}`;
  if (action === 'expire') return 'Expired · refund available';
  return 'Open · refund available';
}

export default function RecoverSession({ address, onClose }: Props) {
  const { signAndExecute } = useWallet();
  const [id, setId] = useState('');
  const [record, setRecord] = useState<SessionRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [mine, setMine] = useState<SessionSummary[] | null>(null);
  const [finding, setFinding] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y(dialogRef, onClose);

  async function lookUp(explicit?: string) {
    setBusy(true); setError(''); setNote(''); setRecord(null);
    try {
      const clean = (explicit ?? id).trim();
      setId(clean);
      if (!/^0x[0-9a-fA-F]{64}$/.test(clean)) throw new Error('Enter a full Terminus session ID (0x…).');
      const next = await fetchSessionRecord(clean);
      if (!next) throw new Error('That object is not a Terminus session.');
      const s = next.session;
      if (s.initiator.toLowerCase() !== address.toLowerCase() && s.counterparty.toLowerCase() !== address.toLowerCase()) {
        throw new Error('This wallet is not a participant in that session.');
      }
      setRecord(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  async function findMine() {
    setFinding(true); setError(''); setNote('');
    try {
      setMine(await fetchMySessions(address));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setFinding(false); }
  }

  async function recover() {
    if (!record || !address) return;
    const action = actionFor(record);
    if (action === 'done') return;
    if (action === 'locked' && !isV2) return;
    setBusy(true); setError(''); setNote('');
    try {
      const { session, packageId, sharedVersion } = record;
      const escrows = await fetchSessionEscrows(session.id, 1);
      const tx = new Transaction();
      tx.setSender(address);
      if (packageId === V2_PACKAGE_ID || V2_LEGACY_PACKAGE_IDS.includes(packageId)) {
        const side = session.initiator === address ? 'a' : session.counterparty === address ? 'b' : null;
        if (!side) throw new Error('You are not a participant in that session.');
        const refs = side === 'a' ? session.offerA : session.offerB;
        const withdraw = () => {
          for (const ref of refs) {
            withdrawV2(tx, {
              sessionId: session.id,
              sessionVersion: sharedVersion,
              keySeq: BigInt(ref.keySeq),
              type: ref.itemType,
            });
          }
        };
        if (action === 'withdraw') {
          withdraw();
        } else if (action === 'cancel' && session.status === 0) {
          cancelV2(tx, { sessionId: session.id, sessionVersion: sharedVersion });
          withdraw();
        } else if (action === 'expire') {
          expireV2(tx, { sessionId: session.id, sessionVersion: sharedVersion });
          withdraw();
        } else if (session.status === 1) {
          approveCancelV2(tx, { sessionId: session.id, sessionVersion: sharedVersion });
        } else {
          throw new Error('This session cannot be recovered.');
        }
        const res: any = await signAndExecute(tx);
        await fetchSessionRecord(session.id).then((next) => { if (next) setRecord(next); }).catch(() => {});
        setNote(`Recovered · ${res?.digest ? res.digest.slice(0, 10) + '…' : 'submitted'}`);
        return;
      }
      if (packageId === SETTLEMENT_PACKAGE_ID) {
        if (action !== 'withdraw' && !escrows.host) {
          throw new Error('Host fee escrow not found on that session.');
        }
        buildCanonicalRecover(tx, session, address, escrows.host ?? '', escrows.guest, sharedVersion);
      } else if (escrows.host) {
        buildRecoverV2(tx, session, address, escrows.host, escrows.guest, sharedVersion);
      } else {
        buildRecover(tx, session, address);
      }
      const res: any = await signAndExecute(tx);
      await fetchSessionRecord(session.id).then((next) => { if (next) setRecord(next); }).catch(() => {});
      setNote(`Recovered · ${res?.digest ? res.digest.slice(0, 10) + '…' : 'submitted'}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  const action = record ? actionFor(record) : null;
  const isV2 = Boolean(record && (record.packageId === V2_PACKAGE_ID || V2_LEGACY_PACKAGE_IDS.includes(record.packageId)));
  const v2Approval = Boolean(record && isV2 && record.session.status === 1 && Date.now() < record.session.deadlineMs);
  const canRecover = action === 'cancel' || action === 'expire' || action === 'withdraw' || v2Approval;
  const label = v2Approval ? 'Approve cancel' : action === 'expire' ? 'Expire & refund' : action === 'withdraw' ? 'Withdraw my items' : 'Cancel & refund';

  return createPortal(
    <div className="modal-backdrop recover-backdrop" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Recover a session" className="recover-panel" onClick={(e) => e.stopPropagation()} data-testid="recover-session">
        <header className="recover-head">
          <div>
            <p className="eyebrow">Recovery</p>
            <h2>Find a Terminus session</h2>
          </div>
          <button className="btn ghost small" data-autofocus onClick={onClose} aria-label="Close">Close</button>
        </header>
        <p className="hint">
          Use this when the room is gone from the server. The session and its escrows live on chain.
        </p>
        <div className="recover-form">
          <input
            className="input mono"
            placeholder="0x session id"
            value={id}
            onChange={(e) => setId(e.target.value.trim())}
            data-testid="recover-session-id"
          />
          <button className="btn secondary" onClick={() => lookUp()} disabled={busy || !id.trim()}>
            {busy && !record ? 'Looking…' : 'Look up'}
          </button>
          <button className="btn ghost" onClick={findMine} disabled={finding} data-testid="recover-find-mine">
            {finding ? 'Scanning…' : 'Find my sessions'}
          </button>
        </div>
        {mine && (
          <div className="recover-mine">
            {mine.length === 0 && <p className="hint">No SessionCreated events found for this wallet.</p>}
            {mine.map((row) => (
              <button key={row.id} className="recover-mine-row" onClick={() => lookUp(row.id)}>
                <span className="mono">{shortAddress(row.id)}</span>
                <span>{row.packageId === V2_PACKAGE_ID || V2_LEGACY_PACKAGE_IDS.includes(row.packageId) ? 'v2' : row.packageId === SETTLEMENT_PACKAGE_ID ? 'Canonical' : 'Legacy'}</span>
                <span>{row.createdMs ? new Date(row.createdMs).toLocaleDateString() : '—'}</span>
              </button>
            ))}
          </div>
        )}
        {record && (
          <div className="recover-result">
            <div className="recover-row"><span>Status</span><strong>{statusLabel(record)}</strong></div>
            <div className="recover-row"><span>Package</span><strong>{isV2 ? 'v2' : record.packageId === SETTLEMENT_PACKAGE_ID ? 'Canonical' : 'Legacy'}</strong></div>
            <div className="recover-row"><span>Host</span><strong className="mono">{shortAddress(record.session.initiator)}</strong></div>
            <div className="recover-row"><span>Guest</span><strong className="mono">{shortAddress(record.session.counterparty)}</strong></div>
            <div className="recover-row"><span>Items</span><strong>{record.session.offerA.length + record.session.offerB.length}</strong></div>
            {canRecover ? (
              <button className="btn primary" onClick={recover} disabled={busy} data-testid="recover-session-action">
                {busy ? 'Recovering…' : label}
              </button>
            ) : (
              <p className="hint">
                {v2Approval
                  ? 'Both sides are ready. Both wallets must approve cancel; once both approve, each side can withdraw.'
                  : action === 'locked'
                    ? `Both sides are marked ready, so the contract locks the deposits. Recovery opens at ${new Date(record.session.deadlineMs).toLocaleString()}; then choose Expire & refund.`
                    : 'Nothing left to recover on chain.'}
              </p>
            )}
          </div>
        )}
        {error && <div className="error">{error}</div>}
        {note && <p className="hint">{note}</p>}
        <button type="button" className="recover-collapse" onClick={onClose}>Collapse</button>
      </div>
    </div>,
    document.body,
  );
}
