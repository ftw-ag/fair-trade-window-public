import { SUI_GRAPHQL_URL } from '../config';
import { fetchReceipts, fetchSession, suiClient } from './sui';
import { V2_PACKAGE_ID, V2_LEGACY_PACKAGE_IDS } from './settlementV2Sdk';


const GQL = SUI_GRAPHQL_URL;
const V2_EVENT_PACKAGES = [...new Set([V2_PACKAGE_ID, ...V2_LEGACY_PACKAGE_IDS])];

/** Find the settlement tx for a v2 session when the room missed its digest.
 * The session object records its latest modifying transaction. That transaction
 * is checked for the matching settlement event before we trust it; this avoids
 * the old last-50-events scan, which silently lost old settlements at volume. */
async function findSettlementDigestFromObject(sessionId: string): Promise<string | null> {
  try {
    const res = await fetch(GQL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: `query($id: SuiAddress!) { object(address: $id) { previousTransaction { digest } } }`,
        variables: { id: sessionId },
      }),
    });
    if (!res.ok) return null;
    const body: any = await res.json();
    const digest = String(body?.data?.object?.previousTransaction?.digest ?? '');
    if (!digest) return null;
    const result: any = await suiClient.waitForTransaction({ digest, include: { effects: true, events: true } });
    if (result?.$kind !== 'Transaction') return null;
    const tx = result.Transaction;
    if (tx?.effects?.status?.success === false) return null;
    const settled = (tx?.events ?? []).some((event: any) => {
      const type = String(event.eventType ?? event.type ?? '');
      const id = String(event.json?.session_id ?? event.parsedJson?.session_id ?? '');
      return /::(SettlementCompleted|SwapExecuted)$/.test(type) && id.toLowerCase() === sessionId.toLowerCase();
    });
    return settled ? digest : null;
  } catch {
    return null;
  }
}

export async function findSettlementDigest(sessionId: string): Promise<string | null> {
  const direct = await findSettlementDigestFromObject(sessionId);
  if (direct) return direct;

  const target = sessionId.toLowerCase();
  for (const packageId of V2_EVENT_PACKAGES) {
    try {
      const res = await fetch(GQL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: `query($type: String!) {
            events(filter: { type: $type }, last: 50) {
              nodes { transaction { digest } contents { json } }
            }
          }`,
          variables: { type: `${packageId}::session::SettlementCompleted` },
        }),
      });
      if (!res.ok) continue;
      const body: any = await res.json();
      for (const node of body?.data?.events?.nodes ?? []) {
        if (String(node?.contents?.json?.session_id ?? '').toLowerCase() !== target) continue;
        const digest = String(node?.transaction?.digest ?? '');
        if (digest) return digest;
      }
    } catch {
      /* one event index can be unavailable; keep trying the others */
    }
  }
  return null;
}

export type SettlementProof = {
  verified: boolean;
  checking: boolean;
  reason: string;
  sessionStatus: number | null;
  checkpoint: string | null;
  txDigest: string | null;
  receiptId: string | null;
  settlementEvent: string | null;
};

export async function verifySettlementProof({
  sessionId,
  txDigest,
  address,
  attempts = 10,
}: {
  sessionId: string;
  txDigest?: string;
  address: string;
  attempts?: number;
}): Promise<SettlementProof> {
  const base: SettlementProof = {
    verified: false,
    checking: false,
    reason: '',
    sessionStatus: null,
    checkpoint: null,
    txDigest: txDigest || null,
    receiptId: null,
    settlementEvent: null,
  };
  if (!sessionId || !address) return { ...base, reason: 'Missing session or wallet.' };

  try {
    const session = await fetchSession(sessionId);
    base.sessionStatus = session?.status ?? null;
    if (!session || session.status !== 3) return { ...base, reason: 'Session is not completed on chain.' };

    const digest = txDigest || await findSettlementDigest(sessionId);
    if (!digest) return { ...base, reason: 'Settlement transaction for this session was not found yet.' };
    base.txDigest = digest;

    const result: any = await suiClient.waitForTransaction({
      digest,
      include: { effects: true, events: true, objectTypes: true },
    });
    if (result?.$kind !== 'Transaction') return { ...base, reason: 'Settlement transaction was not found.' };
    const tx = result.Transaction;
    if (tx?.effects?.status?.success === false) return { ...base, reason: 'Settlement transaction failed.' };
    base.checkpoint = tx?.checkpoint ? String(tx.checkpoint) : null;
    if (!base.checkpoint) return { ...base, reason: 'Settlement transaction is not checkpoint-final yet.' };

    const settlementEvent = (tx?.events || []).find((event: any) => {
      const type = String(event.eventType ?? event.type ?? '');
      const id = String(event.json?.session_id ?? event.parsedJson?.session_id ?? '');
      return /::(SettlementCompleted|SwapExecuted)$/.test(type) && id.toLowerCase() === sessionId.toLowerCase();
    });
    if (!settlementEvent) return { ...base, reason: 'No settlement event for this session in the transaction.' };
    base.settlementEvent = String(settlementEvent.eventType ?? settlementEvent.type);

    // The receipt is soulbound and owned by the wallet. Retry briefly while
    // the indexer catches up, but never infer ownership from a screenshot.
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const receipts = await fetchReceipts(address).catch(() => []);
      const receipt = receipts.find((row) => row.sessionId.toLowerCase() === sessionId.toLowerCase());
      if (receipt) {
        base.receiptId = receipt.id;
        return { ...base, verified: true, reason: 'On-chain session, settlement transaction, checkpoint, and receipt verified.' };
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    return { ...base, reason: 'Settlement is final, but this wallet has no matching receipt yet.' };
  } catch (error) {
    return { ...base, reason: error instanceof Error ? error.message : 'Proof verification failed.' };
  }
}
