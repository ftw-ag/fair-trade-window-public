import { useEffect, useMemo, useState } from 'react';
import TokenIcon from '../components/TokenIcon';
import TokenVerificationBadge from '../components/TokenVerificationBadge';
import BundleChildRow from '../components/BundleChildRow';
import TokenInspectModal from '../components/TokenInspectModal';
import { tokenVerification, useTokenRecognition } from '../lib/verifiedTokens';
import BeastClaim from '../components/BeastClaim';
import DemoFaucet from '../components/DemoFaucet';
import './collection.css';
import { Transaction } from '@mysten/sui/transactions';
import {
  DEFAULT_NFT_IMAGE,
  GENERIC_NFT_IMAGE,
  IS_MAINNET,
  PACKAGE_ID,
} from '../config';
import { useOwnedItems, useOwnedTokens } from '../lib/useOwnedItems';
import GenericMint from '../components/GenericMint';
import MemeMint from '../components/MemeMint';
import MagnifyIcon from '../components/MagnifyIcon';
import { collectionDisplay } from '../lib/collections';
import { gradeLabel, gradeSymbol } from '../lib/grading';
import { fetchReceipts, type TradeReceiptData } from '../lib/sui';
import { issuerForType } from '../lib/issuers';
import { useWallet } from '../lib/wallet';
import { useI18n } from '../lib/i18n';
import {
  buildBurn,
  buildBurnDeben,
  buildBundleInto,
  buildListForSale,
  buildUnbundle,
  shortType,
  suiClient,
} from '../lib/sui';
import { fetchBundleContents, type BundleContent } from '../lib/dynamicFields';
import { buildKioskTake, fetchKioskItems, type KioskItem } from '../lib/kiosk';
import type { OwnedItem } from '../lib/types';
import ItemPreview from '../components/ItemPreview';
import RecordCard, { summarizeReceipts } from '../components/RecordCard';
import PriceSheet from '../components/PriceSheet';
import PriceList from '../components/PriceList';
import { relativeTime, summarizeItemPrice, usePriceFeed } from '../lib/prices';

/** Object ids currently sitting in an open trade offer, written by the trade page. */
function readOffered(): Set<string> {
  try {
    const raw = window.localStorage.getItem('ftw:offered');
    if (!raw) return new Set();
    const stored = JSON.parse(raw);
    const ids = Array.isArray(stored) ? stored : stored?.ids;
    // A tab closed mid-trade should not lock items forever.
    const fresh = Array.isArray(stored) ? true : Date.now() - Number(stored?.at ?? 0) < 6 * 60 * 60 * 1000;
    if (!fresh) return new Set();
    return new Set(Array.isArray(ids) ? ids.map((id) => String(id).toLowerCase()) : []);
  } catch {
    return new Set();
  }
}

export default function CollectionPage({
  address,
  onOpenItem,
  refreshToken = 0,
}: {
  address: string;
  onOpenItem: (id: string) => void;
  refreshToken?: number;
}) {
  const { t } = useI18n();
  const isDemoHost = typeof window !== 'undefined' && /ftwiz/i.test(window.location.hostname);
  const { signAndExecute } = useWallet();
  const priceFeed = usePriceFeed();
  const [search, setSearch] = useState('');
  const [issuerFilter, setIssuerFilter] = useState('');
  const [collectionFilter, setCollectionFilter] = useState('');
  const [sort, setSort] = useState('newest');
  const hasInventoryFilters = Boolean(search.trim() || issuerFilter || collectionFilter || sort !== 'newest');
  const {
    items,
    visible,
    countFor,
    refresh,
    showMore,
    hasMore,
    remaining,
    filteredTotal,
  } = useOwnedItems(address, 48, search, issuerFilter, collectionFilter, sort, false);
  const { tokens: tokenBalances, refresh: refreshTokens } = useOwnedTokens(address);
  const issuerNames = useMemo(
    () => [...new Set(items.map((item) => issuerForType(item.type).name))].sort(),
    [items],
  );
  const collectionNames = useMemo(
    () =>
      [...new Set(items.map((item) => item.brand ?? issuerForType(item.type).name))].sort(),
    [items],
  );

  useEffect(() => {
    if (refreshToken > 0) refresh();
  }, [refreshToken, refresh]);



  useEffect(() => {
    if (!address) return;
    let live = true;
    fetchKioskItems(address)
      .then((list) => {
        if (live) setKioskItems(list);
      })
      .catch(() => {
        if (live) setKioskItems([]);
      });
    fetchReceipts(address)
      .then((list) => {
        if (live) setReceipts(list);
      })
      .catch(() => {
        if (live) setReceipts([]);
      });
    return () => {
      live = false;
    };
  }, [address]);


  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<OwnedItem | null>(null);
  const [priceItem, setPriceItem] = useState<OwnedItem | null>(null);
  const [tokenSearch, setTokenSearch] = useState('');
  const [tokensHidden, setTokensHidden] = useState(() => {
    try { return localStorage.getItem('ftw-ag:hide-tokens') === '1'; } catch { return false; }
  });
  const toggleTokens = () => setTokensHidden((value) => {
    const next = !value;
    try { localStorage.setItem('ftw-ag:hide-tokens', next ? '1' : '0'); } catch {}
    return next;
  });
  const [priceView, setPriceView] = useState(false);

  // Reads can serve a cached parent right after an unbundle; keep the count we
  // just made authoritative until the next bundle action.
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const countOf = (id: string) => overrides[id] ?? countFor(id);

  const [receipts, setReceipts] = useState<TradeReceiptData[] | null>(null);
  const [kioskItems, setKioskItems] = useState<KioskItem[] | null>(null);
  const [recordOpen, setRecordOpen] = useState(false);
  const [bundleMode, setBundleMode] = useState(false);
  const [listMode, setListMode] = useState(false);
  const [listTarget, setListTarget] = useState<string | null>(null);
  const [listPrice, setListPrice] = useState('');
  const [listDays, setListDays] = useState(7);
  const [listed, setListed] = useState<Set<string>>(new Set());
  const [burnMode, setBurnMode] = useState(false);
  const [burnSelection, setBurnSelection] = useState<string[]>([]);
  const [burnConfirm, setBurnConfirm] = useState(false);
  const [burned, setBurned] = useState<Set<string>>(new Set());
  const stats = receipts ? summarizeReceipts(receipts) : null;
  const [bundleSelection, setBundleSelection] = useState<string[]>([]);
  const [unbundleMode, setUnbundleMode] = useState(false);
  const [unbundleTarget, setUnbundleTarget] = useState<OwnedItem | null>(null);
  const [unbundleChildren, setUnbundleChildren] = useState<BundleContent[] | null>(null);
  // Contents we know locally for bundles created/unbundled this session, so the
  // preview never shows an empty list while the indexer catches up.
  const [knownContents, setKnownContents] = useState<Record<string, BundleContent[]>>({});

  const offered = readOffered();
  const bundleParent = visible.find((item) => item.objectId === bundleSelection[0]);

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
        include: { effects: true, events: true },
      });
      if (full?.$kind !== 'Transaction') {
        throw new Error(`${label} failed`);
      }
      const status = full.Transaction?.effects?.status;
      if (status && status.success === false) {
        throw new Error(`${label} reverted: ${status.error ?? 'transaction failed'}`);
      }
      setNote(`${label} · ${res.digest}`);
      return full;
    } catch (e) {
      setError(e instanceof Error ? (e.message || `${label} failed.`) : String(e));
      setNote('');
      throw e;
    } finally {
      setBusy(false);
    }
  }

  async function moveFromKiosk(item: KioskItem) {
    try {
      await runTx(
        (tx) => buildKioskTake(tx, item.kioskId, item.capId, item.objectId, item.itemType, address),
        'Moving out of Kiosk',
      );
      await refresh();
      setKioskItems(await fetchKioskItems(address));
    } catch {
      /* surfaced */
    }
  }

  function isOffered(item: OwnedItem) {
    return offered.has(item.objectId.toLowerCase());
  }

  function toggleBundlePick(item: OwnedItem) {
    if (isOffered(item)) {
      setError('That item is in the current trade offer. Remove it from the trade first.');
      return;
    }
    if (!item.type.endsWith('::test_nft::TestNFT')) {
      setError('Only test NFTs can be bundled.');
      return;
    }
    setBundleSelection((prev) =>
      prev.includes(item.objectId)
        ? prev.filter((id) => id !== item.objectId)
        : [...prev, item.objectId],
    );
  }

  async function createBundle() {
    if (bundleSelection.length < 2) return;
    const [parentId, ...childIds] = bundleSelection;
    try {
      const before = countOf(parentId);
      await runTx((tx) => buildBundleInto(tx, parentId, childIds, address), 'Bundling NFTs');
      // The read path can lag the write, so show the new count immediately.
      setOverrides((prev) => ({ ...prev, [parentId]: before + childIds.length }));
      const picked = bundleSelection.slice(1).map((id) => {
        const item = visible.find((entry) => entry.objectId === id);
        return {
          nameType: '0x2::object::ID',
          valueType: item?.type ?? '',
          valueAddress: id,
          name: item?.name ?? '',
          image: item?.image,
        } satisfies BundleContent;
      });
      setKnownContents((prev) => ({ ...prev, [parentId]: [...(prev[parentId] ?? []), ...picked] }));
      setBundleSelection([]);
      setBundleMode(false);
      await refresh();
    } catch {
      /* surfaced */
    }
  }

  async function openUnbundle(item: OwnedItem) {
    if (isOffered(item)) {
      setError('That bundle is in the current trade offer. Remove it from the trade first.');
      return;
    }
    if (!item.bundle) {
      setError('That item is not a bundle.');
      return;
    }
    setUnbundleTarget(item);
    setUnbundleChildren(null);
    const contents = await fetchBundleContents(item.objectId);
    setUnbundleChildren(contents);
    if (contents.length === 0 && (item.bundle ?? 0) > 0) {
      setError('Could not read the bundle contents. Tap the bundle again.');
    }
  }

  async function unbundleChild(childId: string) {
    if (!unbundleTarget) return;
    try {
      const parentId = unbundleTarget.objectId;
      await runTx((tx) => buildUnbundle(tx, parentId, childId), 'Unbundling');
      setUnbundleChildren((prev) => (prev ?? []).filter((child) => child.valueAddress !== childId));
      setKnownContents((prev) => ({
        ...prev,
        [parentId]: (prev[parentId] ?? []).filter((child) => child.valueAddress !== childId),
      }));
      const remaining = Math.max(0, (unbundleTarget.bundle ?? 1) - 1);
      setOverrides((prev) => ({ ...prev, [parentId]: remaining }));
      setUnbundleTarget((prev) =>
        prev ? { ...prev, bundle: Math.max(0, (prev.bundle ?? 1) - 1) } : prev,
      );
      await refresh();
      const fresh = await fetchBundleContents(parentId);
      setUnbundleChildren(fresh.filter((child) => child.valueAddress !== childId));
    } catch {
      /* surfaced */
    }
  }

  function toggleBurnPick(item: OwnedItem) {
    if (isOffered(item)) {
      setError('That item is in the current trade offer. Remove it from the trade first.');
      return;
    }
    if ((countOf(item.objectId) ?? item.bundle ?? 0) > 0) {
      setError('Unbundle this first — a bundle with contents cannot be burned.');
      return;
    }
    setBurnSelection((current) =>
      current.includes(item.objectId)
        ? current.filter((id) => id !== item.objectId)
        : [...current, item.objectId],
    );
  }

  function pickListItem(item: OwnedItem) {
    if (isOffered(item)) {
      setError('That item is in the current trade offer. Remove it from the trade first.');
      return;
    }
    setListTarget((current) => (current === item.objectId ? null : item.objectId));
  }

  async function listForSale() {
    const item = visible.find((entry) => entry.objectId === listTarget);
    const amount = Number(listPrice);
    if (!item) {
      setError('Pick an item to list.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter a price in USDC.');
      return;
    }
    try {
      const priceMist = BigInt(Math.round(amount * 1e6));
      await runTx(
        (tx) => buildListForSale(tx, item, priceMist, listDays * 86_400_000),
        'Listing for sale',
      );
      setListed((current) => new Set([...current, item.objectId]));
      setNote(`${item.name} listed for ${amount} USDC.`);
      setListMode(false);
      setListTarget(null);
      setListPrice('');
      await refresh();
    } catch {
      /* surfaced */
    }
  }

  async function burnSelected() {
    if (burnSelection.length === 0) return;
    try {
      // A bundle whose count has not loaded yet looks like a plain NFT. Verify
      // from chain before signing: a parent with contents cannot be deleted.
      for (const id of burnSelection) {
        const contents = await fetchBundleContents(id);
        if (contents.length > 0) {
          setError('That item still has contents. Unbundle it before burning.');
          return;
        }
      }
      await runTx((tx) => {
        for (const id of burnSelection) {
          const target = items.find((row) => row.objectId === id);
          if (target && /::deben_auth::Note$/.test(target.type)) {
            buildBurnDeben(tx, PACKAGE_ID, id);
          } else {
            buildBurn(tx, id, target?.type ?? '');
          }
        }
      }, 'Burning');
      const gone = burnSelection;
      setBurned((current) => new Set([...current, ...gone]));
      setBurnSelection([]);
      setBurnConfirm(false);
      setBurnMode(false);
      setNote(`${gone.length} item${gone.length === 1 ? '' : 's'} burned.`);
      await refresh();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(
        /resolve function|unresolved|function not found/i.test(message)
          ? 'This build points at an older contract version. Deploy the latest commit, then reload.'
          : message,
      );
    }
  }

  function closeUnbundle() {
    setUnbundleMode(false);
    setUnbundleTarget(null);
    setUnbundleChildren(null);
  }

  return (
    <main className="collection studio-page">
      <header className="collection-head collection-head-tokenize">
        <div>
          <p className="eyebrow">{t('inv.yourWallet')}</p>
          <h1>{t('inv.title')}</h1>
        </div>
        <a className="btn primary small" href="/vaultcurve/create">
          Tokenize an NFT <span aria-hidden="true">↗</span>
        </a>
      </header>

      {isDemoHost && <DemoFaucet address={address} />}
      {isDemoHost && <BeastClaim address={address} />}

      <section className="record-strip">
        <div>
          <p className="eyebrow">{t('inv.terminusRecord')}</p>
          {stats && stats.trades > 0 ? (
            <div className="record-stats">
              <span>
                <strong>{stats.trades}</strong> {t('inv.trades')}
              </span>
              <span>
                <strong>{stats.counterparties}</strong> {t('inv.counterparties')}
              </span>
              <span>
                <strong>{stats.items}</strong> {t('inv.itemsMoved')}
              </span>
            </div>
          ) : (
            <p className="hint">{t('inv.noSettlements')}</p>
          )}
        </div>
        <button
          className="btn secondary small"
          onClick={() => setRecordOpen(true)}
          disabled={!stats || stats.trades === 0}
        >
          {t('inv.shareRecord')}
        </button>
      </section>

      {error && <div className="error">{error}</div>}
      {offered.size > 0 && (
        <p className="hint">{t('inv.lockedOffer')}</p>
      )}
      {note && <p className="hint mono">{note}</p>}

      
      <section className="inventory">
        <div className="inventory-head">
          <div className="inventory-title">
            <h2>{t('inv.items')}</h2>
            <span className={`price-live${priceFeed.error ? ' error' : ''}`}>
              <i />
              {priceFeed.loading && !priceFeed.tape
                ? t('inv.loadingPrices')
                : priceFeed.error
                  ? t('inv.pricesUnavailable')
                  : t('inv.livePrices', { time: relativeTime(priceFeed.updatedAt) })}
            </span>
          </div>
          <div className="inventory-actions">
            <button className="btn secondary small" onClick={() => setPriceView((value) => !value)}>
              {priceView ? t('inv.gridView') : t('inv.priceView')}
            </button>
            <button
              className="btn secondary small"
              onClick={() => {
                setBundleMode((value) => !value);
                setBundleSelection([]);
                setUnbundleMode(false);
                setUnbundleTarget(null);
              }}
            >
              {bundleMode ? t('inv.cancelBundle') : t('inv.createBundle')}
            </button>
            <button
              className="btn secondary small"
              onClick={() => {
                if (unbundleMode) {
                  closeUnbundle();
                  return;
                }
                setUnbundleMode(true);
                setBundleMode(false);
                setBundleSelection([]);
                setBurnMode(false);
                setBurnSelection([]);
                setBurnConfirm(false);
              }}
            >
              {unbundleMode ? t('inv.done') : t('inv.unbundle')}
            </button>
            <button
              className="btn secondary small"
              onClick={() => {
                setBurnMode((value) => !value);
                setBurnSelection([]);
                setBurnConfirm(false);
                setBundleMode(false);
                setBundleSelection([]);
                closeUnbundle();
              }}
            >
              {burnMode ? t('inv.cancelBurn') : t('inv.burn')}
            </button>
            <button
              className="btn secondary small"
              onClick={() => {
                setListMode((value) => !value);
                setListTarget(null);
                setListPrice('');
                setBurnMode(false);
                setBurnSelection([]);
                setBundleMode(false);
                setBundleSelection([]);
                closeUnbundle();
              }}
            >
              {listMode ? t('inv.cancelSell') : t('inv.sell')}
            </button>
          </div>
        </div>

        {bundleMode && (
          <div className="mint-panel bundle-mint">
            <span className="hint">{t('inv.parent', { name: bundleParent?.name ?? t('inv.tapFirstNft') })}</span>
            <span className="hint">{t('inv.onlyNfts')}</span>
            <span className="hint">
              {t('inv.children', { n: Math.max(0, bundleSelection.length - 1) })}
            </span>
            <button
              className="btn secondary small"
              onClick={createBundle}
              disabled={bundleSelection.length < 2 || busy}
            >
              {t('inv.bundleN', { n: bundleSelection.length })}
            </button>
          </div>
        )}

        {listMode && (
          <div className="mint-panel list-panel">
            <span className="hint">
              Tap one item, set a price in USDC. It stays escrowed on-chain until it
              sells, expires or you cancel.
            </span>
            <span className="hint">
              Selected: {visible.find((item) => item.objectId === listTarget)?.name ?? 'none'}
            </span>
            <div className="row">
              <input
                className="input"
                value={listPrice}
                inputMode="decimal"
                placeholder="Price in USDC"
                onChange={(event) => setListPrice(event.target.value)}
              />
              <select
                className="input"
                value={listDays}
                onChange={(event) => setListDays(Number(event.target.value))}
              >
                <option value={1}>1 day</option>
                <option value={7}>7 days</option>
                <option value={30}>30 days</option>
              </select>
              <button
                className="btn primary small"
                onClick={listForSale}
                disabled={!listTarget || !listPrice.trim() || busy}
              >
                List for sale
              </button>
            </div>
          </div>
        )}

        {burnMode && (
          <div className="mint-panel burn-panel">
            <span className="hint">
              Tap items to burn. Locked or bundled items can't be burned.
            </span>
            <span className="hint">
              Selected: {burnSelection.length} item{burnSelection.length === 1 ? '' : 's'}
            </span>
            {burnConfirm ? (
              <div className="row">
                <span className="error">This is permanent. Burned items cannot be recovered.</span>
                <button className="btn primary small" onClick={burnSelected} disabled={busy}>
                  Burn {burnSelection.length} forever
                </button>
                <button className="btn ghost small" onClick={() => setBurnConfirm(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                className="btn primary small"
                onClick={() => setBurnConfirm(true)}
                disabled={burnSelection.length === 0 || busy}
              >
                Burn {burnSelection.length || ''} item{burnSelection.length === 1 ? '' : 's'}
              </button>
            )}
          </div>
        )}

        {unbundleMode && (
          <div className="unbundle-panel">
            {!unbundleTarget ? (
              <span className="hint">Tap one of your bundles below to open it.</span>
            ) : (
              <>
                <div className="unbundle-head">
                  <span className="unbundle-title">
                    {unbundleTarget.name} · {unbundleTarget.bundle} inside
                  </span>
                  <button className="btn ghost small" onClick={closeUnbundle}>
                    Close
                  </button>
                </div>
                {unbundleChildren === null ? (
                  <span className="hint">Reading bundle…</span>
                ) : unbundleChildren.length === 0 ? (
                  <span className="hint">Nothing left inside this bundle.</span>
                ) : (
                  unbundleChildren.map((child) => (
                    <BundleChildRow
                      key={child.valueAddress ?? child.name}
                      child={child}
                      actions={
                        child.valueAddress ? (
                          <button
                            className="btn ghost small"
                            disabled={busy}
                            onClick={() => unbundleChild(child.valueAddress!)}
                          >
                            Unbundle
                          </button>
                        ) : undefined
                      }
                    />
                  ))
                )}
              </>
            )}
          </div>
        )}

        <div className="inventory-tools" role="search" aria-label="Inventory filters">
          <input
            className="input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('inv.searchPlaceholder')}
            aria-label={t('inv.searchPlaceholder')}
          />
          <select
            className="input"
            aria-label="Filter by issuer"
            value={issuerFilter}
            onChange={(event) => setIssuerFilter(event.target.value)}
          >
            <option value="">{t('inv.allIssuers')}</option>
            {issuerNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="Filter by collection"
            value={collectionFilter}
            onChange={(event) => setCollectionFilter(event.target.value)}
          >
            <option value="">{t('inv.allCollections')}</option>
            {collectionNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="Sort inventory"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
          >
            <option value="newest">{t('inv.newest')}</option>
            <option value="name">{t('inv.nameAZ')}</option>
            <option value="serial">{t('inv.serial')}</option>
          </select>
          <span className="hint inventory-summary" aria-live="polite">
            {t('inv.showing', { shown: filteredTotal, visible: visible.length })}
          </span>
          {hasInventoryFilters && (
            <button
              type="button"
              className="inventory-filter-clear"
              onClick={() => {
                setSearch('');
                setIssuerFilter('');
                setCollectionFilter('');
                setSort('newest');
              }}
            >
              {t('inv.clearFilters')}
            </button>
          )}
        </div>

        {priceView ? (
          <PriceList
            items={visible.filter((item) => !burned.has(item.objectId) && !listed.has(item.objectId))}
            tape={priceFeed.tape}
            onOpen={(item) => setPriceItem(item)}
          />
        ) : (
        <div className="grid inventory-grid">
          {visible.length === 0 && <p className="hint">{t('inv.noMatches')}</p>}
          {visible.filter((item) => !burned.has(item.objectId) && !listed.has(item.objectId)).map((item) => {
            const withBundle = { ...item, bundle: countOf(item.objectId) };
            return (
              <CollectionSlot
                key={item.objectId}
                item={withBundle}
                inOffer={isOffered(item)}
                selected={
                  listMode
                    ? listTarget === item.objectId
                    : burnMode
                      ? burnSelection.includes(item.objectId)
                      : bundleSelection.includes(item.objectId)
                }
                title={`${item.name} — ${shortType(item.type)}`}
                onPreview={setPreview}
                onClick={
                  listMode
                    ? () => pickListItem(item)
                    : burnMode
                    ? () => toggleBurnPick(item)
                    : unbundleMode
                      ? () => openUnbundle(withBundle)
                      : bundleMode
                        ? () => toggleBundlePick(item)
                        : undefined
                }
              />
            );
          })}
        </div>
        )}
        {hasMore && (
          <button className="inventory-more" onClick={showMore}>
            {t('inv.showMore', { n: remaining })}
          </button>
        )}
      </section>

      {kioskItems && kioskItems.length > 0 && (
        <section className="inventory kiosk-inventory">
          <div className="inventory-head">
            <h2>{t('inv.inKiosk')}</h2>
            <span className="hint">{t('inv.kioskPolicy', { n: kioskItems.length })}</span>
          </div>
          {kioskItems.map((item) => (
            <article className="listing" key={item.objectId}>
              {item.image ? (
                <img referrerPolicy="no-referrer" className="listing-img" src={item.image} alt="" />
              ) : (
                <span className="listing-img empty" />
              )}
              <div className="listing-body">
                <strong>{item.name}</strong>
                <span className="hint">
                  {t('inv.kioskHeld')}
                  {item.royaltyBps ? ` ${t('inv.creatorRoyalty', { pct: item.royaltyBps / 100 })}` : ''}
                </span>
              </div>
              {item.locked ? (
                <span className="hint kiosk-locked">{t('inv.kioskLocked')}</span>
              ) : (
                <button
                  className="btn secondary small"
                  onClick={() => moveFromKiosk(item)}
                  disabled={busy}
                >
                  {t('inv.moveToWallet')}
                </button>
              )}
            </article>
          ))}
        </section>
      )}

      {tokenBalances.length > 0 && (
        <section className="inventory collection-tokens">
          <div className="inventory-head">
            <div>
              <h2>{t('inv.tokens')}</h2>
              <p className="hint">{t('inv.tokensDesc')}</p>
            </div>
            <span className="collection-token-head-right">
              <input
                className="input token-search"
                value={tokenSearch}
                onChange={(event) => setTokenSearch(event.target.value)}
                placeholder={t('inv.searchTokens')}
                aria-label={t('inv.searchTokens')}
              />
              <span className="hint">{t('inv.coinTypes', { n: tokenBalances.length })}</span>
              <button type="button" className="btn ghost small" onClick={toggleTokens}>
                {tokensHidden ? t('inv.show') : t('inv.hide')}
              </button>
            </span>
          </div>
          {tokensHidden ? (
            <p className="hint">{t('inv.tokensHidden')}</p>
          ) : (
            <div className="collection-token-lines">
              {tokenBalances
                .filter((token) => {
                  const query = tokenSearch.trim().toLowerCase();
                  if (!query) return true;
                  return [token.symbol, token.name, token.type].some((value) => String(value).toLowerCase().includes(query));
                })
                .map((token) => (
                <CollectionTokenLine
                  key={token.type}
                  token={token}
                />
              ))}
              {tokenBalances.length > 0 && tokenBalances.every((token) => {
                const query = tokenSearch.trim().toLowerCase();
                return query && ![token.symbol, token.name, token.type].some((value) => String(value).toLowerCase().includes(query));
              }) && <p className="hint">{t('inv.noTokenMatches')}</p>}
            </div>
          )}
        </section>
      )}

      {!IS_MAINNET && <GenericMint onMinted={refresh} />}
      {!IS_MAINNET && !/ftwiz/i.test(window.location.hostname) && <MemeMint address={address} onMinted={() => { refresh(); refreshTokens(); }} />}






      {recordOpen && receipts && stats && (
        <RecordCard address={address} receipts={receipts} onClose={() => setRecordOpen(false)} />
      )}

      {priceItem && (() => {
        const price = summarizeItemPrice(priceItem, priceFeed.tape);
        return price ? (
          <PriceSheet
            item={priceItem}
            price={price}
            updatedAt={priceFeed.updatedAt}
            onClose={() => setPriceItem(null)}
          />
        ) : null;
      })()}

      {preview && (
        <ItemPreview
          item={preview}
          seedContents={knownContents[preview.objectId]}
          tokenizeHref={`/vaultcurve/create?nft=${preview.objectId}`}
          onOpen={() => {
            const id = preview.objectId;
            setPreview(null);
            onOpenItem(id);
          }}
          onClose={() => setPreview(null)}
        />
      )}
    </main>
  );
}

function CollectionTokenLine({
  token,
}: {
  token: { type: string; symbol: string; name: string; decimals: number; balance: bigint; currencyId?: string };
}) {
  const [error, setError] = useState('');
  const [inspectOpen, setInspectOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  useTokenRecognition();
  const verification = tokenVerification(token.type);

  const formatted = (Number(token.balance) / 10 ** token.decimals).toLocaleString(undefined, { maximumFractionDigits: Math.min(token.decimals, 6) });
  const hue = [...token.symbol].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360;

  async function copyMint() {
    try {
      await navigator.clipboard.writeText(token.type);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError('Could not copy the mint address.');
    }
  }

  return (
    <article
      className="collection-token-card"
      style={{ '--token-hue': `${hue}` } as React.CSSProperties}
    >
      <div className="token-card-top">
        <TokenIcon symbol={token.symbol} verified={verification.verified} />
        <div className="token-card-name">
          <strong>{token.symbol}</strong>
          <small>{token.name}</small>
        </div>
        <TokenVerificationBadge verification={verification} />
      </div>
      <div className="token-card-balance">
        <strong>{formatted}</strong>
        <span>balance</span>
      </div>
      <div className="token-card-mint" title={token.type}>
        <span>{shortType(token.type)}</span>
        <button type="button" onClick={copyMint}>{copied ? 'copied' : 'copy'}</button>
      </div>
      <div className="token-card-actions">
        <button type="button" className="btn ghost small" onClick={() => setInspectOpen(true)}>
          Check token
        </button>
        <span className="hint">{token.decimals} decimals</span>
      </div>
      {error && <p className="error token-card-message">{error}</p>}
      {inspectOpen && (
        <TokenInspectModal
          token={{
            type: token.type,
            symbol: token.symbol,
            name: token.name,
            decimals: token.decimals,
            amount: `${formatted} ${token.symbol}`,
            currencyId: token.currencyId,
          }}
          onClose={() => setInspectOpen(false)}
        />
      )}
    </article>
  );
}

function CollectionSlot({
  item,
  inOffer,
  selected,
  title,
  onClick,
  onPreview,
}: {
  item: OwnedItem;
  inOffer: boolean;
  selected: boolean;
  title: string;
  onClick?: () => void;
  onPreview: (item: OwnedItem) => void;
}) {
  const labeledArt = typeof item.image === 'string' && item.image.includes('/demo/beasts/');
  return (
    <div className={`collection-item${inOffer ? ' locked' : ''}`}>
      <button
        type="button"
        className={`slot filled${item.bundle ? ' bundle' : ''}${selected ? ' picked' : ''}${item.slabScore != null ? ` slab-slot slab-${gradeLabel(item.slabScore).toLowerCase()}` : ''}${labeledArt ? ' labeled-art' : ''}`}
        title={title}
        onClick={onClick}
        onContextMenu={(event) => {
          event.preventDefault();
          onPreview(item);
        }}
        data-object-id={item.objectId}
        data-bundle={item.bundle || undefined}
      >
        {item.image ? (
          <img
            referrerPolicy="no-referrer"
            className="slot-img"
            src={item.image}
            alt=""
            onError={(event) => {
              const img = event.currentTarget;
              if (img.dataset.fallback) return;
              img.dataset.fallback = '1';
              img.src = /::test_nft::TestNFT$/.test(item.type) ? GENERIC_NFT_IMAGE : DEFAULT_NFT_IMAGE;
            }}
          />
        ) : null}
        {item.slabScore != null && <span className="slot-slab-frame" />}
        {item.slabScore != null && (
          <span className={`slot-slab-grade ${gradeLabel(item.slabScore).toLowerCase()}`}>
            {gradeSymbol(item.slabScore)}
          </span>
        )}
        <span className="slot-name">{item.name}</span>
        <span className="slot-sub">
          {item.slabScore != null
            ? `${gradeLabel(item.slabScore)} SLAB`
            : collectionDisplay(item.type, item.brand).issuer}
        </span>
        {item.bundle ? (
          <span className="slot-bundle">
            <span className="slot-bundle-label">Bundle</span>
            <span className="slot-bundle-count">{item.bundle}</span>
          </span>
        ) : null}
        <span
          className="slot-expand"
          role="button"
          aria-label="Magnify item"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onPreview(item);
          }}
        >
          <MagnifyIcon />
        </span>
      </button>
      {inOffer ? <span className="slot-lock" aria-label="In an open trade">🔒</span> : null}
    </div>
  );
}
