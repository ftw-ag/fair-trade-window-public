import { useEffect, useMemo, useState } from 'react';
import { IS_MAINNET, SUI_NETWORK } from '../config';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { Ed25519PublicKey } from '@mysten/sui/keypairs/ed25519';
import { parseSerializedSignature } from '@mysten/sui/cryptography';
import { publicKeyFromRawBytes } from '@mysten/sui/verify';
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { useWallet } from '../lib/wallet';
import { dAppKit } from '../lib/dappKit';
import { suiClient } from '../lib/sui';
import { V2_PACKAGE_ID } from '../lib/settlementV2Sdk';
import { copyText } from '../lib/clipboard';

const MULTISIG = '0x448c31b2c45059637fed544babd89239433bbf60847afd00891d8369f7080d0a';
const FEE_TIMELOCK = '0xfb7d50976ca4705e9fd210cc84ac0eaba77123a7aefa7fbe59f1fd51fdb8c50d';
const CONFIG_TIMELOCK = '0x92ce60d6e7a620b06727a56a7ba71221ca84b6d1b1c39a34fb656d0b8bc2d000';
const TIMELOCK_PACKAGE = V2_PACKAGE_ID;
const FEE_TX = 'AAAHAAgKAAAAAAAAAAAIAAAAAAAAAAAACJDQAwAAAAAAAAgAIEqp0QEAAAABAQEA5aN1V770UydB/fDTARFqx2qQQcYsaXbI5y1PO2EksHDAGjJCAAAAACCPg+9ji5VZhJdbXnr8WcL3n/vAya5DSuf9D4SVteSWjAEB3StjRDyx6pTnE3IHZFV0wDv9rNLhtZLUNSD6U4LbilEBAAAAAAAAAAECAFKTjp5bHy/Wt4ypOXCeW+H3YLCKKWe0il8RZ00sD+g2BGZlZXMIbmV3X3J1bGUABQEAAAEBAAECAAEDAAEEAABSk46eWx8v1reMqTlwnlvh92CwiilntIpfEWdNLA/oNgRmZWVzC3NldF9kZWZhdWx0AAMBBQABBgACAABEjDGyxFBZY3/tVEur2JI5Qzu/YIR6/QCJHYNp9wgNCgECpXYzBLvG6lOjG4FqZ2QXZENd/7AhLX6m+rQqB7xA/6O9/UEAAAAAIP2mVqcSDC6600OQt9xq3cDSFE9hbbEVo5rRwAYJ29f7RIwxssRQWWN/7VRLq9iSOUM7v2CEev0AiR2DafcIDQroAwAAAAAAAIDw+gIAAAAAAA==';
const FEE_DIGEST = 'HqymhddTpKEgkquKovfdPG8ogxcZp3Q6z2XKqAHGgTEW';
const PROPOSAL = {
  title: 'Set the default fee to 10 bps',
  note: 'This is a live fee policy change. It calls fees::new_rule(10, 0, 250000, 2000000000000, true) and fees::set_default on the shared FeePolicy.',
  warning: 'Executed on-chain 2026-12-07. Policy version 11 now has cash_bps=10. This page is retained for audit; no further signature is required.',
  txBytes: FEE_TX,
  digest: FEE_DIGEST,
};
const KEYS = [
  '8se3Wwve90byBcBAK4CQRkxgjqCWckcrm07D/9Lzjrg=',
  'vCZlEMnWV/n87rvH5dgXvaA0v5O3oV3BKmjU8SuBShg=',
  'bFsKSsCADXG8hX2TQoolrESpeOmxsOVUircE0WxZ08o',
];

export default function MultisigPage() {
  const buzz = (pattern: number | number[]) => { try { navigator.vibrate?.(pattern); } catch {} };
  const { wallets, account, connect, connectTestWallet, disconnect, connecting, signTransaction } = useWallet();
  const [signature, setSignature] = useState<{ address: string; signature: string } | null>(null);
  const [second, setSecond] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const params = new URLSearchParams(window.location.search);
  const proposalName = params.get('proposal');
  const cancelType = params.get('cancel');
  const cancelId = params.get('proposalId');
  const [fetchedTx, setFetchedTx] = useState('');
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    if (!proposalName) return;
    let live = true;
    fetch(`/proposals/${encodeURIComponent(proposalName)}.b64`)
      .then((res) => { if (!res.ok) throw new Error(`Proposal ${proposalName} not found.`); return res.text(); })
      .then((text) => { if (live) setFetchedTx(text.trim()); })
      .catch((error) => { if (live) setLoadError(error instanceof Error ? error.message : 'Proposal could not be loaded.'); });
    return () => { live = false; };
  }, [proposalName]);

  useEffect(() => {
    if (!cancelType || !cancelId) return;
    let live = true;
    (async () => {
      try {
        const moduleName = cancelType === 'fee' ? 'fee_timelock' : cancelType === 'config' ? 'config_timelock' : null;
        if (!moduleName) throw new Error('Unknown timelock type.');
        const id = BigInt(cancelId);
        if (id < 0n) throw new Error('Invalid proposal id.');
        const coins: any = await suiClient.listCoins({ owner: MULTISIG });
        const coin = (coins.objects || []).find((row: any) => BigInt(row.balance || 0) >= 50_000_000n);
        if (!coin) throw new Error('No SUI gas coin available for the multisig.');
        const tx = new Transaction();
        tx.setSender(MULTISIG);
        tx.setGasPayment([{ objectId: coin.objectId, version: coin.version, digest: coin.digest }]);
        tx.setGasBudget(50_000_000);
        tx.moveCall({
          target: `${TIMELOCK_PACKAGE}::${moduleName}::cancel`,
          arguments: [tx.object(cancelType === 'fee' ? FEE_TIMELOCK : CONFIG_TIMELOCK), tx.pure.u64(id)],
        });
        const bytes = await tx.build({ client: suiClient });
        if (live) setFetchedTx(toBase64(bytes));
      } catch (error) {
        if (live) setLoadError(error instanceof Error ? error.message : 'Cancel transaction could not be built.');
      }
    })();
    return () => { live = false; };
  }, [cancelType, cancelId]);

  const proposalTitles: Record<string, string> = { 'fee-timelock': 'Fee timelock upgrade', 'fee-timelock-create': 'Fee timelock vault', 'fee-timelock-v3': 'Fee timelock v3 fixes', 'additive-upgrade': 'UpgradeCap additive-only', 'config-timelock-v4': 'Config timelock v4', 'config-timelock-create': 'Config timelock vault', 'fee-coin-type': 'Fix fee coin type format', 'fee-coin-type-execute': 'Execute fee coin type fix' };
  const proposal = cancelType ? {
    ...PROPOSAL,
    title: `${cancelType === 'fee' ? 'Cancel fee' : 'Cancel config'} proposal ${cancelId || ''}`.trim(),
    note: 'This transaction cancels a pending timelock proposal. It must be signed by two multisig members.',
    warning: '',
    txBytes: fetchedTx,
    digest: '',
  } : proposalName ? {
    ...PROPOSAL,
    title: proposalTitles[proposalName] || 'Unknown proposal',
    note: proposalName in proposalTitles
      ? 'This transaction was prepared for the 2-of-3 multisig. Both members must sign the exact same bytes.'
      : 'Unknown proposal.',
    warning: '',
    txBytes: fetchedTx,
    digest: '',
  } : PROPOSAL;
  const txBytes = proposal.txBytes;
  const decoded = useMemo(() => {
    if (!txBytes) return null;
    try {
      const data: any = Transaction.from(txBytes).getData();
      const commands = (data.commands || []).map((command: any) => {
        if (command.$kind === 'MoveCall') {
          const call = command.MoveCall;
          return `MoveCall ${call.package}::${call.module}::${call.function} (${(call.arguments || []).length} args)`;
        }
        if (command.$kind === 'Upgrade') return `Package upgrade (${(command.Upgrade?.modules || []).length} modules)`;
        if (command.$kind === 'TransferObjects') return 'Transfer objects';
        if (command.$kind === 'SplitCoins') return 'Split coins';
        if (command.$kind === 'MergeCoins') return 'Merge coins';
        return command.$kind || 'Unknown command';
      });
      return { sender: data.sender || '', budget: String(data.gasData?.budget || ''), commands };
    } catch {
      return { sender: '', budget: '', commands: ['Transaction bytes could not be decoded. Do not sign.'] };
    }
  }, [txBytes]);

  function resetSession() {
    try {
      for (const key of Object.keys(window.localStorage)) {
        if (/dapp|wallet|sui|ftw-ag/i.test(key)) window.localStorage.removeItem(key);
      }
      window.sessionStorage.clear();
      if ('caches' in window) void caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))));
    } catch {}
    window.location.replace('/multisig?fresh=1');
  }

  function memberAddresses() {
    return KEYS.map((b64) => new Ed25519PublicKey(fromBase64(b64)).toSuiAddress().toLowerCase());
  }

  async function sign() {
    if (!account?.address || busy) return;
    setBusy(true); setError(''); setStatus('Waiting for wallet…');
    try {
      const tx = Transaction.from(txBytes);
      const result = await signTransaction(tx);
      const parsed = parseSerializedSignature(result.signature);
      if (parsed.signatureScheme === 'MultiSig') throw new Error('Sign with an individual member wallet, not the multisig itself.');
      const signer = publicKeyFromRawBytes(parsed.signatureScheme, (parsed as any).publicKey).toSuiAddress();
      if (!memberAddresses().includes(signer.toLowerCase())) {
        setStatus('');
        setError(`This signature is not from a multisig member. Signer: ${signer}. Expected one of: ${memberAddresses().join(', ')}`);
        buzz([40, 60, 40]);
        return;
      }
      setSignature({ address: signer, signature: result.signature });
      setStatus(`Signature collected from ${signer.slice(0, 8)}… Copy it to the other member or paste the second signature below.`);
      buzz(25);
    } catch (reason) {
      setStatus('');
      setError(reason instanceof Error ? reason.message : String(reason));
      buzz([40, 60, 40]);
    } finally { setBusy(false); }
  }

  function publicKeys() {
    return KEYS.map((b64) => ({ publicKey: new Ed25519PublicKey(fromBase64(b64)), weight: 1 }));
  }

  async function broadcast() {
    if (!signature || !second.trim() || busy) return;
    setBusy(true); setError(''); setStatus('Combining signatures…');
    try {
      const multisig = MultiSigPublicKey.fromPublicKeys({ threshold: 2, publicKeys: publicKeys() });
      const combined = multisig.combinePartialSignatures([signature.signature, second.trim()]);
      setStatus('Broadcasting…');
      const client: any = dAppKit.getClient(SUI_NETWORK);
      const result = await client.core.executeTransaction({ transaction: fromBase64(txBytes), signatures: [combined], include: { effects: true } });
      const digest = result?.Transaction?.digest || result?.FailedTransaction?.digest;
      setStatus(digest ? `Submitted: ${digest}` : 'Submitted.');
      buzz(digest ? [20, 40, 20] : [40, 60, 40]);
    } catch (reason) {
      setStatus('');
      setError(reason instanceof Error ? reason.message : String(reason));
      buzz([40, 60, 40]);
    } finally { setBusy(false); }
  }

  return (
    <div className="app ui-classic">
      <main className="wrap" style={{ padding: '64px 20px', maxWidth: 720 }}>
        <p className="eyebrow">MULTISIG COORDINATOR · V2</p>
        <h1>{proposal.title}</h1>
        <p className="hint">{proposal.note}</p>
        {proposal.warning && <p className="hint" role="alert" style={{ color: 'var(--red)', border: '1px solid rgba(255,100,100,.35)', padding: 10, borderRadius: 8 }}>{proposal.warning}</p>}
        {proposal.digest && <div style={{ marginTop: 14, padding: 12, border: '1px solid var(--line)', borderRadius: 8 }}>
          <p className="hint" style={{ margin: 0 }}>Transaction digest</p>
          <p className="mono" style={{ margin: '5px 0', wordBreak: 'break-all', fontSize: 11 }}>{proposal.digest}</p>
          <button className="btn ghost small" onClick={() => void copyText(txBytes)}>Copy transaction bytes</button>
        </div>}
        <p className="hint">Multisig: <span className="mono" style={{ wordBreak: 'break-all' }}>{MULTISIG}</span></p>

        {decoded && (
          <section style={{ marginTop: 18, padding: 14, border: '1px solid var(--line)', borderRadius: 8 }}>
            <p className="eyebrow">DECODED TRANSACTION</p>
            <p className="hint">Sender: <span className="mono">{decoded.sender}</span></p>
            <p className="hint">Gas budget: <span className="mono">{decoded.budget} MIST</span></p>
            <ol className="hint" style={{ marginTop: 8, paddingLeft: 20 }}>
              {decoded.commands.map((line: string, index: number) => <li key={`${index}-${line}`}><span className="mono" style={{ wordBreak: 'break-all' }}>{line}</span></li>)}
            </ol>
            <p className="hint">Do not sign if any command is unexpected.</p>
          </section>
        )}

        {!account ? (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 20 }}>
            {!IS_MAINNET && <button className="btn primary" onClick={() => connectTestWallet()} disabled={connecting}>Use test wallet</button>}
            {wallets.map((item) => <button key={item.name} className="btn secondary" onClick={() => void connect(item)} disabled={connecting}>{item.name}</button>)}
          </div>
        ) : (
          <section style={{ marginTop: 22 }}>
            <p className="hint">Connected wallet: <span className="mono">{account.address}</span> <span className="hint">(the signature itself determines the member)</span></p>
            <p className="hint">{memberAddresses().includes(account.address.toLowerCase()) ? '✓ This is a multisig member.' : '✗ This is not a multisig member.'}</p>
            <details className="hint" style={{ marginTop: 8 }}>
              <summary>Expected member addresses</summary>
              {memberAddresses().map((address) => <p key={address} className="mono" style={{ wordBreak: 'break-all', fontSize: 11 }}>{address}</p>)}
              <p>The multisig address itself is not a signer. Use one of the individual member wallets.</p>
            </details>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn primary" onClick={() => void sign()} disabled={busy || !txBytes}>{busy ? 'Working…' : 'Sign transaction'}</button>
              <button className="btn ghost" onClick={() => void disconnect()} disabled={busy}>Switch wallet</button>
            </div>
            <p className="hint" style={{ marginTop: 10 }}>If the wallet keeps choosing the wrong account, <button type="button" className="linkish" onClick={resetSession}>reset the local wallet session</button>.</p>
          </section>
        )}

        {loadError && <p className="hint" role="alert" style={{ color: 'var(--red)', marginTop: 16 }}>{loadError}</p>}
        {error && <p className="hint" role="alert" style={{ color: 'var(--red)', marginTop: 16 }}>{error}</p>}
        {status && <p className="hint" role="status" style={{ marginTop: 16 }}>{status}</p>}

        {signature && (
          <section style={{ marginTop: 20, padding: 16, border: '1px solid var(--line)', borderRadius: 10 }}>
            <p className="hint">Member signature</p>
            <p className="mono" style={{ wordBreak: 'break-all', fontSize: 12 }}>{signature.signature}</p>
            <button className="btn secondary" onClick={() => void copyText(signature.signature)}>Copy signature</button>
            <p className="hint" style={{ marginTop: 16 }}>Second member signature</p>
            <textarea value={second} onChange={(event) => setSecond(event.target.value)} placeholder="Paste the other member's signature" style={{ width: '100%', minHeight: 80, padding: 10, background: 'transparent', color: 'inherit', border: '1px solid var(--line)', borderRadius: 8 }} />
            <button className="btn primary" onClick={() => void broadcast()} disabled={busy || !second.trim()} style={{ marginTop: 10 }}>{busy ? 'Working…' : 'Combine and broadcast'}</button>
          </section>
        )}

        <p className="hint" style={{ marginTop: 24 }}>If the wallet refuses because the sender is the multisig address, that is the wallet’s multisig limitation. Nothing is transferred by this page.</p>
      </main>
    </div>
  );
}
