import { useCallback, useEffect, useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { EXPLORER_OBJECT, EXPLORER_TX, GRADING_PACKAGE_ID } from '../config';
import {
  buildCancelListing,
  buildListForSale,
  buildTakeListing,
  buildUnslab,
  fetchObjectForPage,
  imageOf,
  shortAddress,
  suiClient,
} from '../lib/sui';
import { fetchListings, fetchPaymentCoin, type Listing as MarketListing } from '../lib/market';
import { fetchItemWash, fetchTape, summarizeTape, washScore, type Clear, type WashSignal } from '../lib/tape';
import { safeImageUrl } from '../lib/safeUrl';
import { copyText } from '../lib/clipboard';
import { fetchBundleContents, type BundleContent } from '../lib/dynamicFields';
import BundleChildRow from '../components/BundleChildRow';
import { utilityOf } from '../lib/utility';
import { brandOf, packageOf } from '../lib/sui';
import { issuerForType } from '../lib/issuers';
import { collectionDisplay } from '../lib/collections';
import { gradeLabel } from '../lib/grading';
import { useWallet } from '../lib/wallet';

function usdc(price: bigint): string {
  return (Number(price) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

type ItemObject = {
  objectId: string;
  type: string;
  owner?: string | null;
  ownerKind?: string | null;
  kiosk?: boolean;
  name?: string;
  image?: string;
  json?: any;
};

export default function ItemPage({
  address,
  itemId,
  onBack,
}: {
  address: string;
  itemId: string;
  onBack: () => void;
}) {
  const { signAndExecute } = useWallet();
  const [item, setItem] = useState<ItemObject | null>(null);
  const [listings, setListings] = useState<MarketListing[]>([]);
  const [allTape, setAllTape] = useState<Clear[]>([]);
  const [tape, setTape] = useState<Clear[]>([]);
  const [wash, setWash] = useState<WashSignal | null>(null);
  const [contents, setContents] = useState<BundleContent[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [price, setPrice] = useState('');
  const [days, setDays] = useState(7);

  const load = useCallback(async () => {
    const obj: any = await fetchObjectForPage(itemId);
    const object = obj?.object;
    if (!object) throw new Error('Item not found.');
    const owner =
      object.owner?.AddressOwner ?? object.owner?.ObjectOwner ?? object.owner?.$kind ?? null;
    const ownerKind = object.owner?.$kind ?? null;
    let kiosk = false;
    if (ownerKind === 'ObjectOwner' && object.owner?.ObjectOwner) {
      try {
        const holder: any = await suiClient.getObject({ objectId: object.owner.ObjectOwner });
        kiosk = String(holder.object?.type ?? '').includes('::kiosk::Kiosk');
      } catch {
        /* holder unknown */
      }
    }
    const type = String(object.type ?? '');
    const name = object.display?.data?.name ?? object.json?.name ?? `${itemId.slice(0, 8)}…`;
    const image = imageOf(object) || undefined;
    setItem({ objectId: itemId, type, owner, ownerKind, kiosk, name, image, json: object.json });
    setListings([]);
    setAllTape([]);
    setTape([]);
    Promise.allSettled([fetchListings(), fetchTape()]).then(([nextListings, nextTape]) => {
      if (nextListings.status === 'fulfilled') {
        setListings(nextListings.value.filter((listing) => listing.itemId === itemId));
      }
      if (nextTape.status === 'fulfilled') {
        setAllTape(nextTape.value);
        setTape(nextTape.value.filter((clear) => clear.itemId === itemId));
      }
    });
    fetchItemWash(itemId)
      .then(setWash)
      .catch(() => setWash(null));
    fetchBundleContents(itemId)
      .then((list) => setContents(list))
      .catch(() => setContents([]));
  }, [itemId]);

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  async function runTx(build: (tx: Transaction) => void, label: string) {
    setBusy(true);
    setError('');
    setNote(`${label}…`);
    try {
      const tx = new Transaction();
      build(tx);
      const res = await signAndExecute(tx);
      const full: any = await suiClient.waitForTransaction({
        digest: res.digest,
        include: { effects: true, events: true, objectTypes: true },
      });
      if (full?.$kind !== 'Transaction') {
        throw new Error(`${label} failed: ${JSON.stringify(full?.FailedTransaction?.status ?? full)}`);
      }
      const status = full.Transaction?.effects?.status;
      if (status && status.success === false) {
        throw new Error(`${label} reverted: ${status.error ?? 'transaction failed'} · tx ${res.digest}`);
      }
      setNote(`${label} · ${res.digest}`);
    } catch (e) {
      setNote('');
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    } finally {
      setBusy(false);
    }
  }

  const listing = listings[0] ?? null;
  const mine = item?.owner?.toLowerCase() === address.toLowerCase();
  const stats = tape.length ? summarizeTape(tape) : null;
  const itemBrand = brandOf({ json: item?.json });
  const issuer = item?.type ? issuerForType(item.type) : { name: '', verified: false, ftw: false };
  const verified = issuer.verified;
  const collectionLabel = item?.type
    ? collectionDisplay(item.type, itemBrand).label
    : 'Collection';
  const comps = allTape
    .filter((clear) =>
      itemBrand
        ? clear.brand === itemBrand && clear.itemType === item?.type && clear.itemId !== itemId
        : clear.itemType && item?.type && clear.itemType === item.type && clear.itemId !== itemId,
    )
    .slice(0, 5);
  const brandPrices = itemBrand
    ? allTape
        .filter((clear) => clear.brand === itemBrand && clear.itemType === item?.type)
        .map((clear) => clear.price)
    : [];
  const brandMedian = brandPrices.length
    ? [...brandPrices].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[Math.floor(brandPrices.length / 2)]
    : null;
  const prices = tape.map((clear) => clear.price).filter((value) => value > 0n);
  const low = prices.length ? prices.reduce((a, b) => (a < b ? a : b)) : null;
  const high = prices.length ? prices.reduce((a, b) => (a > b ? a : b)) : null;
  const compPrices = comps.map((clear) => clear.price).filter((value) => value > 0n);
  const compMedian = compPrices.length
    ? [...compPrices].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[Math.floor(compPrices.length / 2)]
    : null;
  const itemMedian = prices.length
    ? [...prices].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[Math.floor(prices.length / 2)]
    : null;
  const priceOutlier =
    compPrices.length >= 2 &&
    compMedian !== null &&
    itemMedian !== null &&
    (itemMedian > compMedian * 2n || itemMedian * 2n < compMedian);
  const score = wash ? washScore(wash, priceOutlier) : null;
  const washBadges: string[] = [];
  if (wash?.directFunder) washBadges.push('direct funder');
  else if (wash?.sameFunder && wash.sameFunderDepth > 1) washBadges.push('linked funder');
  else if (wash?.sameFunder) washBadges.push('same funder');
  if (wash?.newWallets.length) washBadges.push('new wallet');
  if (wash?.lowActivity.length) washBadges.push('low activity');
  if (wash?.lowDiversity.length) washBadges.push('low diversity');
  if (wash?.roundTrip) washBadges.push('round-trip');
  if (wash && wash.repeats > 0) washBadges.push('repeat pair');
  if (priceOutlier) washBadges.push('price outlier');
  if (wash && wash.trades <= 1) washBadges.push('thin');
  if (!washBadges.length && wash && wash.wallets >= 2) washBadges.push('clean');
  const traits = Object.entries(item?.json ?? {}).filter(
    ([key, value]) =>
      !['id', 'name', 'image_url', 'description'].includes(key) &&
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'),
  );

  async function takeListing() {
    if (!listing) return;
    try {
      const coin = await fetchPaymentCoin(address, listing.price);
      if (!coin) {
        setError('Not enough USDC for this listing.');
        return;
      }
      await runTx(
        (tx) => buildTakeListing(tx, listing.id, listing.itemType, listing.price, coin),
        'Buying item',
      );
      setNote(`Bought ${item?.name} for ${usdc(listing.price)} USDC.`);
      await load();
    } catch {
      /* surfaced */
    }
  }

  async function listItem() {
    const amount = Number(price);
    if (!item || !Number.isFinite(amount) || amount <= 0) {
      setError('Enter a price in USDC.');
      return;
    }
    try {
      await runTx(
        (tx) =>
          buildListForSale(
            tx,
            {
              objectId: item.objectId,
              type: item.type,
              name: item.name ?? '',
            },
            BigInt(Math.round(amount * 1e6)),
            days * 86_400_000,
          ),
        'Listing item',
      );
      setNote(`Listed for ${amount} USDC.`);
      setPrice('');
      await load();
    } catch {
      /* surfaced */
    }
  }

  async function cancelListing() {
    if (!listing) return;
    try {
      await runTx((tx) => buildCancelListing(tx, listing.id, listing.itemType), 'Cancelling listing');
      setNote('Listing cancelled.');
      await load();
    } catch {
      /* surfaced */
    }
  }

  const isSlab = Boolean(item?.type?.includes('::slab::Slab<'));
  const slabJson = item?.json ?? {};
  const inner = slabJson.item ?? {};
  const innerType = item?.type?.match(/Slab<(.*)>$/)?.[1] ?? inner.type ?? '';

  if (!item && error) {
    return (
      <main className="item-page">
        <button className="btn ghost small" onClick={onBack}>← Back</button>
        <div className="error">
          {error}
          <p className="hint">The object may be sealed inside a slab. Open the Slabs tab to view it.</p>
        </div>
      </main>
    );
  }

  if (item && isSlab) {
    return (
      <main className="item-page">
        <button className="btn ghost small" onClick={onBack}>← Back</button>
        {error && (
        <div className="error">
          {error}
          {error.toLowerCase().includes('not found') && (
            <p className="hint">It may be sealed inside a slab. Open the Slabs tab to view it.</p>
          )}
        </div>
      )}
        {note && <p className="hint mono">{note}</p>}
        <header className="item-head">
          <div className="item-art">
            {inner.image_url ? (
              <img referrerPolicy="no-referrer" src={safeImageUrl(inner.image_url)} alt="" />
            ) : (
              <span className="preview-empty">{String(inner.name ?? 'SL').slice(0, 2)}</span>
            )}
          </div>
          <div className="item-meta">
            <p className="eyebrow">FTW slab · {shortAddress(itemId)}</p>
            <h1>{String(inner.name ?? 'Graded slab')}</h1>
            <p className="hint">
              Grade <strong>{gradeLabel(Number(slabJson.grade ?? 0))}</strong>
              {' '}· serial #{Number(slabJson.slab_serial ?? 0)}
            </p>
            <p className="hint">
              Inner item:{' '}
              <a href={`/item/${inner.id}`}>{shortAddress(String(inner.id ?? ''))}</a>
            </p>
            <p className="hint mono">Report: {String(slabJson.report_hash ?? '—')}</p>
            <div className="row" style={{ marginTop: 10 }}>
              <a className="btn ghost small" href={EXPLORER_OBJECT(itemId)} target="_blank" rel="noreferrer">
                Explorer
              </a>
              <button
                className="btn primary small"
                disabled={busy}
                onClick={async () => {
                  await runTx(
                    (tx) => buildUnslab(tx, GRADING_PACKAGE_ID, itemId, String(innerType)),
                    'Unslab',
                  );
                  onBack();
                }}
              >
                Unslab
              </button>
            </div>
          </div>
        </header>
      </main>
    );
  }

  return (
    <main className="item-page">
      <button className="btn ghost small" onClick={onBack}>
        ← Back
      </button>

      {error && <div className="error">{error}</div>}
      {note && <p className="hint mono">{note}</p>}

      <header className="item-head">
        <div className="item-art">
          {item?.image ? (
            <img referrerPolicy="no-referrer" src={item.image} alt={item.name ?? ''} />
          ) : (
            <span className="preview-empty">{(item?.name ?? '??').slice(0, 2)}</span>
          )}
        </div>
        <div className="item-meta">
          <p className="eyebrow">Item · {shortAddress(itemId)}</p>
          <h1>{item?.name ?? 'Reading item…'}</h1>
          <p className="hint collection-line">{collectionLabel || 'Collection'}</p>
          {item && (
            <>
              <a
                className={`verify-badge lg${verified ? '' : ' unverified'}`}
                href={EXPLORER_OBJECT(packageOf(item.type))}
                target="_blank"
                rel="noreferrer"
                title={
                  verified
                    ? `Issued by ${issuer.name} — package ${packageOf(item.type)}`
                    : 'This type is not from a known FTW package'
                }
              >
                {verified ? (issuer.ftw ? '✓ FTW Verified Mint' : `✓ ${issuer.name} Verified`) : 'Unverified collection'}
              </a>
              <p className="hint issuer-line">
                {verified ? `Issued by ${issuer.name} · ` : 'Issuer · '}
                {packageOf(item.type).slice(0, 10)}…
              </p>
            </>
          )}
          <p className="hint">
            Owner:{' '}
            {listing
              ? 'listed on the market'
              : item?.kiosk
                ? 'in a Kiosk (container)'
                : mine
                  ? 'you'
                  : item?.owner
                    ? shortAddress(item.owner)
                    : '—'}
          </p>
          {item?.kiosk && (
            <p className="hint">
              Kiosk-held items can't be deposited here yet — the container has to release
              the item first.
            </p>
          )}
          <div className="row">
            <a
              className="btn ghost small"
              href={EXPLORER_OBJECT(itemId)}
              target="_blank"
              rel="noreferrer"
            >
              Explorer
            </a>
            <button
              className="btn ghost small"
              onClick={() =>
                copyText(`${window.location.origin}/item/${itemId}`).then(() =>
                  setNote('Link copied.'),
                )
              }
            >
              Copy link
            </button>
          </div>
        </div>
      </header>

      <section className="item-prices">
        <div>
          <span className="hint">Best ask</span>
          <strong>{listing ? `${usdc(listing.price)} USDC` : '—'}</strong>
        </div>
        <div>
          <span className="hint">Last cleared</span>
          <strong>{stats?.last ? `${usdc(stats.last.price)} USDC` : '—'}</strong>
        </div>
        <div>
          <span className="hint">{itemBrand ? `${itemBrand} median` : '7d median (type)'}</span>
          <strong>
            {itemBrand
              ? brandMedian !== null
                ? `${usdc(brandMedian)} USDC`
                : '—'
              : stats?.median != null
                ? `${usdc(stats.median)} USDC`
                : '—'}
          </strong>
        </div>
        <div>
          <span className="hint">Cleared range</span>
          <strong>{low !== null && high !== null ? `${usdc(low)}–${usdc(high)} USDC` : '—'}</strong>
        </div>
        <div>
          <span className="hint">Clears</span>
          <strong>{prices.length}</strong>
        </div>
      </section>

      {item && (
        <section className="item-utility">
          <div className="inventory-head">
            <h2>Utility</h2>
            <span className="hint">{utilityOf(item.type).title}</span>
          </div>
          <p className="hint">{utilityOf(item.type).text}</p>
        </section>
      )}

      {contents.length > 0 && (
        <section className="item-contents">
          <div className="inventory-head">
            <h2>Contains</h2>
            <span className="hint">{contents.length} item(s)</span>
          </div>
          <div className="bundle-contents">
            {contents.map((child) => (
              <BundleChildRow key={child.valueAddress ?? child.name} child={child} />
            ))}
          </div>
        </section>
      )}

      {traits.length > 0 && (
        <section className="item-traits">
          <div className="inventory-head">
            <h2>Traits</h2>
            <span className="hint">from the object</span>
          </div>
          <div className="trait-grid">
            {traits.map(([key, value]) => (
              <div className="trait" key={key}>
                <span className="hint">{key.replace(/_/g, ' ')}</span>
                <strong>{String(value)}</strong>
              </div>
            ))}
          </div>
        </section>
      )}

      {item && (
        <section className="item-actions">
          {listing && listing.maker.toLowerCase() !== address.toLowerCase() && (
            <button className="btn primary" onClick={takeListing} disabled={busy}>
              Buy for {usdc(listing.price)} USDC
            </button>
          )}
          {listing && listing.maker.toLowerCase() === address.toLowerCase() && (
            <button className="btn secondary" onClick={cancelListing} disabled={busy}>
              Cancel listing
            </button>
          )}
          {mine && !listing && (
            <div className="row">
              <input
                className="input"
                value={price}
                inputMode="decimal"
                placeholder="Price in USDC"
                onChange={(event) => setPrice(event.target.value)}
              />
              <select
                className="input"
                value={days}
                onChange={(event) => setDays(Number(event.target.value))}
              >
                <option value={1}>1 day</option>
                <option value={7}>7 days</option>
                <option value={30}>30 days</option>
              </select>
              <button
                className="btn primary small"
                onClick={listItem}
                disabled={busy || !price.trim()}
              >
                List for sale
              </button>
            </div>
          )}
        </section>
      )}

      <section className="tape">
        <div className="inventory-head">
          <h2>Tape</h2>
          <span className="hint">
            {tape.length === 0
              ? 'this item'
              : `${tape.length} clear${tape.length === 1 ? '' : 's'} · ${wash?.wallets ?? 0} wallet${
                  wash?.wallets === 1 ? '' : 's'
                } · first ${new Date(tape[tape.length - 1].at).toLocaleDateString()}`}
            {score && (
              <span
                className={`wash-score ${score.label}`}
                title={score.signals.length ? score.signals.join(' · ') : 'no signals'}
              >
                {score.score} · {score.label}
              </span>
            )}
            {washBadges.map((label) => (
              <span key={label} className={`wash-badge ${label.replace(' ', '-')}`}>
                {label}
              </span>
            ))}
          </span>
        </div>
        {tape.length === 0 && (
          <p className="hint">No clears for this exact item yet.</p>
        )}
        {(wash?.rows.length ? wash.rows : tape).map((clear: any) => (
          <div className="tape-row" key={`${clear.at}-${clear.txDigest ?? clear.kind ?? ''}`}>
            <span className="tape-name">
              {clear.venue === 'terminus'
                ? 'sold in a room'
                : clear.kind === 'ask'
                  ? 'sold via ask'
                  : clear.kind === 'bid'
                    ? 'sold into bid'
                    : 'cleared'}
            </span>
            <span className="mono">{usdc(clear.price)} USDC</span>
            <span className="hint">{new Date(clear.at).toLocaleString()}</span>
            {clear.maker && clear.buyer && (
              <span className="hint">
                {shortAddress(clear.maker)} → {shortAddress(clear.buyer)}
              </span>
            )}
            {clear.txDigest && (
              <a className="hint" href={EXPLORER_TX(clear.txDigest)} target="_blank" rel="noreferrer">
                tx
              </a>
            )}
          </div>
        ))}
        {comps.length > 0 && (
          <div className="tape-comps">
            <div className="inventory-head">
              <h2>Comps</h2>
              <span className="hint">{itemBrand ? `${itemBrand} brand` : 'same type'} · recent clears</span>
            </div>
            {comps.map((clear) => (
              <div className="tape-row" key={`${clear.itemId}-${clear.at}`}>
                <span className="tape-name">{clear.name ?? `${clear.itemId.slice(0, 8)}…`}</span>
                <span className="mono">{usdc(clear.price)} USDC</span>
                <span className="hint">{new Date(clear.at).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        )}
      </section>

    </main>
  );
}
