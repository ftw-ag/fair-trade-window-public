import { useMemo, useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import { Ed25519PublicKey } from '@mysten/sui/keypairs/ed25519';
import { parseSerializedSignature } from '@mysten/sui/cryptography';
import { publicKeyFromRawBytes } from '@mysten/sui/verify';
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { useWallet } from '../src/lib/wallet';
import { dAppKit } from '../src/lib/dappKit';
import { copyText } from '../src/lib/clipboard';
// @ts-expect-error local Vite raw import
import rawTx from './fee-admin-upgrade.tx?raw';

const TX_BYTES = String(rawTx).trim();
const MULTISIG = '0x448c31b2c45059637fed544babd89239433bbf60847afd00891d8369f7080d0a';
const KEYS = [
  '8se3Wwve90byBcBAK4CQRkxgjqCWckcrm07D/9Lzjrg=',
  'vCZlEMnWV/n87rvH5dgXvaA0v5O3oV3BKmjU8SuBShg=',
  'bFsKSsCADXG8hX2TQoolrESpeOmxsOVUircE0WxZ08o',
];

const S = {
  page: { minHeight: '100vh', background: '#0b0a08', color: '#f4efe3', padding: '44px 20px' } as const,
  wrap: { maxWidth: 760, margin: '0 auto' } as const,
  eyebrow: { color: '#d8aa4c', fontSize: 11, letterSpacing: '.18em', fontWeight: 700 } as const,
  h1: { font: '500 42px/1.05 Georgia,serif', margin: '10px 0 12px' } as const,
  hint: { color: '#a9a294', fontSize: 13, lineHeight: 1.6 } as const,
  card: { border: '1px solid rgba(216,170,76,.3)', borderRadius: 14, padding: 20, marginTop: 20, background: 'rgba(255,255,255,.025)' } as const,
  btn: { border: 0, borderRadius: 9, padding: '12px 16px', fontWeight: 700, cursor: 'pointer', marginRight: 8, marginTop: 10 } as const,
  primary: { background: '#d8aa4c', color: '#1a1307' } as const,
  secondary: { background: '#26221b', color: '#f4efe3', border: '1px solid #4a4030' } as const,
  code: { fontFamily: 'ui-monospace, monospace', fontSize: 11, wordBreak: 'break-all' as const, color: '#d8aa4c' },
};

export default function SafeUpgradeConsole() {
  const { wallets, account, connect, disconnect, connecting, signTransaction } = useWallet();
  const [signature, setSignature] = useState<{ address: string; signature: string } | null>(null);
  const [second, setSecond] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [digest, setDigest] = useState('');
  const [pastedA, setPastedA] = useState('');
  const [pastedB, setPastedB] = useState('');

  const members = useMemo(() => KEYS.map((b64) => new Ed25519PublicKey(fromBase64(b64)).toSuiAddress().toLowerCase()), []);
  const isMember = account ? members.includes(account.address.toLowerCase()) : false;

  async function sign() {
    if (!account || busy) return;
    setBusy(true); setError(''); setStatus('Waiting for wallet…');
    try {
      const tx = Transaction.from(TX_BYTES);
      const result = await signTransaction(tx);
      const parsed = parseSerializedSignature(result.signature);
      if (parsed.signatureScheme === 'MultiSig') throw new Error('Use a member wallet, not the multisig account.');
      const signer = publicKeyFromRawBytes(parsed.signatureScheme as any, (parsed as any).publicKey).toSuiAddress();
      if (!members.includes(signer.toLowerCase())) throw new Error(`Not a member: ${signer}`);
      setSignature({ address: signer, signature: result.signature });
      setStatus(`Partial signature captured from ${signer.slice(0, 10)}…. Copy it to the other member.`);
    } catch (reason) {
      setStatus(''); setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); }
  }

  async function broadcastWith(a: string, b: string) {
    if (!a.trim() || !b.trim() || busy) return;
    setBusy(true); setError(''); setStatus('Combining partial signatures…');
    try {
      const multisig = MultiSigPublicKey.fromPublicKeys({
        threshold: 2,
        publicKeys: KEYS.map((b64) => ({ publicKey: new Ed25519PublicKey(fromBase64(b64)), weight: 1 })),
      });
      const combined = multisig.combinePartialSignatures([a.trim(), b.trim()]);
      setStatus('Broadcasting…');
      const client: any = dAppKit.getClient('testnet');
      const result: any = await client.core.executeTransaction({ transaction: fromBase64(TX_BYTES), signatures: [combined] });
      const tx = result?.Transaction ?? result;
      if (result?.FailedTransaction) throw new Error(JSON.stringify(result.FailedTransaction.status ?? result));
      const next = tx?.digest ?? tx?.effects?.transactionDigest;
      if (!next) throw new Error('Broadcast returned no digest.');
      setDigest(String(next));
      setStatus('Upgrade broadcast. Keep this digest.');
    } catch (reason) {
      setStatus(''); setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); }
  }

  async function broadcast() {
    if (!signature || !second.trim()) return;
    await broadcastWith(signature.signature, second);
  }

  return (
    <main style={S.page}><div style={S.wrap}>
      <p style={S.eyebrow}>LOCAL ONLY · SAFE FEE ACTIVATION · STEP 1 OF 3</p>
      <h1 style={S.h1}>Add the admin rotation.</h1>
      <p style={S.hint}>This upgrades the fee module to add <code style={S.code}>set_admin</code>. It does not change the fee yet. Two of three signatures are required.</p>
      <p style={S.hint}>Multisig <span style={S.code}>{MULTISIG}</span></p>
      <div style={{ ...S.card, borderColor: 'rgba(216,170,76,.45)' }}>
        <strong>Wallet will warn that the transaction will fail.</strong>
        <p style={S.hint}>That is expected for a partial 2-of-3 signature. Signing creates one half; nothing executes until two signatures are combined and broadcast here.</p>
      </div>

      {!account ? (
        <div style={S.card}>
          <strong>Connect a member wallet</strong>
          <div style={{ marginTop: 12 }}>
            {wallets.map((item: any) => (
              <button key={item.name} style={{ ...S.btn, ...S.secondary }} disabled={connecting} onClick={() => void connect(item)}>{item.name}</button>
            ))}
          </div>
          <p style={S.hint}>Expected members:</p>
          {members.map((m) => <p key={m} style={S.code}>{m}</p>)}
        </div>
      ) : (
        <div style={S.card}>
          <p style={S.hint}>Connected <span style={S.code}>{account.address}</span></p>
          <p style={{ ...S.hint, color: isMember ? '#86efac' : '#fca5a5' }}>{isMember ? '✓ Multisig member' : '✗ Not a multisig member'}</p>
          <button style={{ ...S.btn, ...S.primary }} disabled={busy || !isMember} onClick={() => void sign()}>{busy ? 'Working…' : 'Sign Step 1'}</button>
          <button style={{ ...S.btn, ...S.secondary }} disabled={busy} onClick={() => void disconnect()}>Switch wallet</button>
        </div>
      )}

      {error && <p style={{ ...S.hint, color: '#fca5a5' }} role="alert">{error}</p>}
      {status && <p style={S.hint} role="status">{status}</p>}

      {signature && !digest && (
        <div style={S.card}>
          <strong>Partial signature from {signature.address.slice(0, 10)}…</strong>
          <p style={S.code}>{signature.signature}</p>
          <button style={{ ...S.btn, ...S.secondary }} onClick={() => void copyText(signature.signature)}>Copy signature</button>
          <p style={S.hint}>Second member signature:</p>
          <textarea value={second} onChange={(e) => setSecond(e.target.value)} placeholder="Paste the other member’s signature" style={{ width: '100%', minHeight: 92, padding: 10, background: '#12100c', color: '#f4efe3', border: '1px solid #4a4030', borderRadius: 8 }} />
          <button style={{ ...S.btn, ...S.primary }} disabled={busy || !second.trim()} onClick={() => void broadcast()}>{busy ? 'Working…' : 'Combine and broadcast'}</button>
        </div>
      )}

      {digest && (
        <div style={S.card}>
          <strong style={{ color: '#86efac' }}>Step 1 broadcast.</strong>
          <p style={S.code}>{digest}</p>
          <button style={{ ...S.btn, ...S.secondary }} onClick={() => void copyText(digest)}>Copy digest</button>
          <p style={S.hint}>Next: rotate the policy admin to the multisig, then set the 5 bps fee. Keep this page local.</p>
        </div>
      )}

      <details style={{ ...S.card, marginTop: 18 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Already have two signatures? Combine here</summary>
        <p style={S.hint}>Use this if a wallet blocks the upgrade preview. Paste the two member signatures over the same local .tx file.</p>
        <p style={S.hint}>Signature 1</p>
        <textarea value={pastedA} onChange={(e) => setPastedA(e.target.value)} style={{ width: '100%', minHeight: 72, padding: 10, background: '#12100c', color: '#f4efe3', border: '1px solid #4a4030', borderRadius: 8 }} />
        <p style={S.hint}>Signature 2</p>
        <textarea value={pastedB} onChange={(e) => setPastedB(e.target.value)} style={{ width: '100%', minHeight: 72, padding: 10, background: '#12100c', color: '#f4efe3', border: '1px solid #4a4030', borderRadius: 8 }} />
        <button style={{ ...S.btn, ...S.primary }} disabled={busy || !pastedA.trim() || !pastedB.trim()} onClick={() => void broadcastWith(pastedA, pastedB)}>{busy ? 'Working…' : 'Combine pasted signatures'}</button>
      </details>
    </div></main>
  );
}
