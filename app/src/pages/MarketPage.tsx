import { useCallback, useEffect, useState } from 'react';
import { Transaction } from '@mysten/sui/transactions';
import { USDC_FAUCET_URL } from '../config';
import {
  buildCancelListing,
  buildListForSale,
  buildTakeCart,
  buildTakeListing,
  shortAddress,
  suiClient,
} from '../lib/sui';
import { fetchListings, fetchPaymentCoin, type Listing as MarketListing } from '../lib/market';
import { buildCells, categoryForType, CATEGORIES } from '../lib/marketMap';
import MarketMap from '../components/MarketMap';
import { fetchFlywheel, type Flywheel } from '../lib/metrics';
import { fetchTape, summarizeTape, type Clear } from '../lib/tape';
import { useOwnedItems } from '../lib/useOwnedItems';
import { useWallet } from '../lib/wallet';

function usdc(price: bigint): string {
  return (Number(price) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export default function MarketPage({
  address,
  onOpenItem,
  onOpenCategory,
  categoryId,
}: {
  address: string;
  onOpenItem: (id: string) => void;
  onOpenCategory: (id: string | null) => void;
  categoryId?: string;
}) {
  const { signAndExecute } = useWallet();
  const { items, refresh } = useOwnedItems(address);

  const [listings, setListings] = useState<MarketListing[] | null>(null);
  const [tape, setTape] = useState<Clear[] | null>(null);
  const [flywheel, setFlywheel] = useState<Flywheel | null>(null);
  const [cart, setCart] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [sellItem, setSellItem] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [sellDays, setSellDays] = useState(7);

  const load = useCallback(async () => {
    // One failing source must not blank the whole desk.
    const [nextListings, nextTape, nextFlywheel] = await Promise.allSettled([
      fetchListings(),
      fetchTape(),
      fetchFlywheel(),
    ]);
    if (nextListings.status === 'fulfilled') setListings(nextListings.value);
    if (nextTape.status === 'fulfilled') setTape(nextTape.value);
    if (nextFlywheel.status === 'fulfilled') setFlywheel(nextFlywheel.value);
  }, []);

  useEffect(() => {
    let live = true;
    const run = () => {
      load().catch(() => {
        if (!live) return;
        setListings([]);
        setTape([]);
      });
    };
    run();
    const timer = window.setInterval(run, 15_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [load, address]);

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

  async function listItem() {
    const item = items.find((entry) => entry.objectId === sellItem);
    const amount = Number(sellPrice);
    if (!item) {
      setError('Pick an item to list.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter a price in USDC.');
      return;
    }
    try {
      await runTx(
        (tx) => buildListForSale(tx, item, BigInt(Math.round(amount * 1e6)), sellDays * 86_400_000),
        'Listing for sale',
      );
      setNote(`${item.name} listed for ${amount} USDC.`);
      setSellItem('');
      setSellPrice('');
      await load();
      refresh();
    } catch {
      /* surfaced */
    }
  }

  async function checkout() {
    if (cartListings.length === 0) return;
    const coin = await fetchPaymentCoin(address, cartTotal);
    if (!coin) {
      setError('Not enough USDC for this cart.');
      return;
    }
    try {
      await runTx(
        (tx) =>
          buildTakeCart(
            tx,
            cartListings.map((listing) => ({
              id: listing.id,
              itemType: listing.itemType,
              price: listing.price,
            })),
            coin,
          ),
        'Checking out',
      );
      setNote(`Bought ${cartListings.length} item(s) in one transaction.`);
      setCart([]);
      await load();
      refresh();
    } catch {
      /* surfaced */
    }
  }

  function toggleCart(listing: MarketListing) {
    setCart((current) =>
      current.includes(listing.id)
        ? current.filter((id) => id !== listing.id)
        : [...current, listing.id],
    );
  }

  async function takeListing(listing: MarketListing) {
    try {
      const coin = await fetchPaymentCoin(address, listing.price);
      if (!coin) {
        setError('Not enough USDC for this listing.');
        return;
      }
      await runTx(
        (tx) => buildTakeListing(tx, listing.id, listing.itemType, listing.price, coin),
        'Buying listing',
      );
      setNote(`Bought ${listing.name} for ${usdc(listing.price)} USDC.`);
      await load();
      refresh();
    } catch {
      /* surfaced */
    }
  }

  async function cancelListing(listing: MarketListing) {
    try {
      await runTx((tx) => buildCancelListing(tx, listing.id, listing.itemType), 'Cancelling listing');
      setNote(`Cancelled the listing for ${listing.name}.`);
      await load();
      refresh();
    } catch {
      /* surfaced */
    }
  }

  const selectedCategory = categoryId ?? null;
  const category = categoryId ? CATEGORIES.find((entry) => entry.id === categoryId) ?? null : null;
  const inCategory = (type: string | undefined) =>
    !selectedCategory || categoryForType(type ?? '').id === selectedCategory;
  const shownTape = (tape ?? []).filter((clear) => inCategory(clear.itemType));
  const stats = tape ? summarizeTape(shownTape) : null;
  const lastFor = (itemId: string) => tape?.find((clear) => clear.itemId === itemId) ?? null;

  useEffect(() => {
    if (!listings) return;
    setCart((current) => {
      const next = current.filter((id) =>
        listings.some(
          (listing) => listing.id === id && listing.maker.toLowerCase() !== address.toLowerCase(),
        ),
      );
      return next.length === current.length ? current : next;
    });
  }, [listings, address]);
  const cells = buildCells(tape ?? [], listings ?? []);
  const shownListings = (listings ?? []).filter((listing) => inCategory(listing.itemType));
  const cartListings = (listings ?? []).filter(
    (listing) => cart.includes(listing.id) && listing.maker.toLowerCase() !== address.toLowerCase(),
  );
  const cartTotal = cartListings.reduce((sum, listing) => sum + listing.price, 0n);

  return (
    <main className="market-page">
      <header className="collection-head">
        {categoryId ? (
          <>
            <p className="eyebrow">FTW.AG · category</p>
            <h1>
              {category?.label ?? 'Unknown category'}
              {category?.beta && <span className="beta-tag">beta</span>}
            </h1>
            <p className="lede compact">{category?.blurb ?? 'No such category.'}</p>
            <button className="btn ghost small" onClick={() => onOpenCategory(null)}>
              ← Market
            </button>
          </>
        ) : (
          <>
            <p className="eyebrow">FTW.AG · desk</p>
            <h1>Market</h1>
            <p className="lede compact">
              Choose an asset. Prices are in USDC.{' '}
              {USDC_FAUCET_URL && (
                <a href={USDC_FAUCET_URL} target="_blank" rel="noreferrer">
                  Get testnet USDC
                </a>
              )}
            </p>
          </>
        )}
      </header>

      {error && <div className="error">{error}</div>}
      {note && <p className="hint mono">{note}</p>}

      {!categoryId && (
        <>
        <MarketMap cells={cells} selected={selectedCategory} onSelect={onOpenCategory} />

      <div className="flywheel-strip">
        <span className="hint">Settled peer-to-peer</span>
        <strong>{flywheel ? `${flywheel.total} trades` : '—'}</strong>
        <span className="hint">
          {flywheel
            ? `${flywheel.wallets} wallets · ${flywheel.repeatPairs} repeat pairs · ${flywheel.last7} in the last 7d`
            : 'reading settlements…'}
        </span>
        <span className="hint flywheel-note">
          Terminus settlements only — offers and listings never count.
        </span>
      </div>

        </>
      )}

      {categoryId && (
        <>
      {stats && (
        <div className="tape-strip">
          <div>
            <span className="hint">Last cleared</span>
            <strong>{stats.last ? `${usdc(stats.last.price)} USDC` : '—'}</strong>
          </div>
          <div>
            <span className="hint">7d median</span>
            <strong>{stats.median !== null ? `${usdc(stats.median)} USDC` : '—'}</strong>
          </div>
          <div>
            <span className="hint">Clears 24h / 7d</span>
            <strong>
              {stats.h24} / {stats.d7}
            </strong>
          </div>
          {stats.last?.name && <span className="hint">last: {stats.last.name}</span>}
          <button className="btn ghost small" onClick={() => load().catch(() => {})}>
            Refresh
          </button>
        </div>
      )}

        <section className="market-col">
          <div className="inventory-head">
            <h2>Listings</h2>
            <span className="hint">{shownListings.length} open</span>
          </div>
          <div className="bid-form">
            <select
              className="input"
              value={sellItem}
              onChange={(event) => setSellItem(event.target.value)}
            >
              <option value="">Pick an item…</option>
              {items.map((item) => (
                <option key={item.objectId} value={item.objectId}>
                  {item.name}
                </option>
              ))}
            </select>
            <input
              className="input"
              value={sellPrice}
              inputMode="decimal"
              placeholder="Price in USDC"
              onChange={(event) => setSellPrice(event.target.value)}
            />
            <select
              className="input"
              value={sellDays}
              onChange={(event) => setSellDays(Number(event.target.value))}
            >
              <option value={1}>1 day</option>
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
            </select>
            <button
              className="btn primary small"
              onClick={listItem}
              disabled={!sellItem || !sellPrice.trim() || busy}
            >
              List
            </button>
          </div>

          {listings === null && <p className="hint">Reading the book…</p>}
          {listings && shownListings.length === 0 && (
            <p className="hint">
              {selectedCategory
                ? 'Nothing in this category yet.'
                : 'Nothing listed. List an item from your collection.'}
            </p>
          )}
          {shownListings.map((listing) => (
            <article className="listing" key={listing.id}>
              {listing.image ? (
                <img referrerPolicy="no-referrer" className="listing-img" src={listing.image} alt="" />
              ) : (
                <span className="listing-img empty" />
              )}
              <div className="listing-body">
                <button className="linklike" onClick={() => onOpenItem(listing.itemId)}>
                  {listing.name}
                </button>
                <span className="hint">
                  by {shortAddress(listing.maker)} · ends{' '}
                  {new Date(listing.expiresMs).toLocaleDateString()}
                  {lastFor(listing.itemId)
                    ? ` · last cleared ${usdc(lastFor(listing.itemId)!.price)} USDC`
                    : ''}
                </span>
              </div>
              <div className="listing-price">
                {usdc(listing.price)} <span>USDC</span>
              </div>
              {listing.maker.toLowerCase() === address.toLowerCase() ? (
                <button
                  className="btn ghost small"
                  onClick={() => cancelListing(listing)}
                  disabled={busy}
                >
                  Cancel
                </button>
              ) : (
                <div className="row">
                  <button
                    className="btn ghost small"
                    onClick={() => toggleCart(listing)}
                    disabled={busy}
                  >
                    {cart.includes(listing.id) ? 'In cart' : 'Add'}
                  </button>
                  <button
                    className="btn primary small"
                    onClick={() => takeListing(listing)}
                    disabled={busy}
                  >
                    Take
                  </button>
                </div>
              )}
            </article>
          ))}
        </section>

      <section className="tape">
        <div className="inventory-head">
          <h2>Recent settlements</h2>
          <span className="hint">verified settlements</span>
        </div>
        {tape === null && <p className="hint">Reading settlements…</p>}
        {tape && shownTape.length === 0 && (
          <p className="hint">Nothing settled yet. The first clear becomes the first price.</p>
        )}
        {shownTape.slice(0, 10).map((clear) => (
          <button
            className="tape-row"
            key={`${clear.itemId}-${clear.at}-${clear.kind}`}
            onClick={() => onOpenItem(clear.itemId)}
          >
            <span className="tape-name">{clear.name ?? `${clear.itemId.slice(0, 8)}…`}</span>
            <span className="mono">{usdc(clear.price)} USDC</span>
            <span className="hint">
              {clear.kind === 'ask' ? 'ask' : 'bid'} ·{' '}
              {new Date(clear.at).toLocaleDateString()}
            </span>
          </button>
        ))}
      </section>
        </>
      )}
      {categoryId && cartListings.length > 0 && (
        <div className="cart-bar">
          <div className="cart-bar-info">
            <strong>{cartListings.length} item{cartListings.length === 1 ? '' : 's'}</strong>
            <span className="hint">{usdc(cartTotal)} USDC · one signature · all-or-nothing</span>
          </div>
          <button className="btn ghost small" onClick={() => setCart([])} disabled={busy}>
            Clear
          </button>
          <button className="btn primary" onClick={checkout} disabled={busy}>
            Checkout
          </button>
        </div>
      )}
    </main>
  );
}
