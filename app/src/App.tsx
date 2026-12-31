import { lazy, Suspense, useEffect, useState } from 'react';
import { useI18n } from './lib/i18n';
import { resetLegacyLocalState } from './lib/localReset';
import { useWallet } from './lib/wallet';
import { isEnokiWallet } from '@mysten/enoki';
import { walletBrandClass } from './lib/walletBrand';
import { IS_MAINNET, SUI_CHAIN_ID, SUI_NETWORK_LABEL } from './config';
import TradePage from './pages/TradePage';
import AuthorityPage from './pages/AuthorityPage';
import CollectionPage from './pages/CollectionPage';
import ChatPage from './pages/ChatPage';
import MarketPage from './pages/MarketPage';
import ItemPage from './pages/ItemPage';
import TrustPage from './pages/TrustPage';
import AgentConnectPage from './pages/AgentConnectPage';
import PublicKeyPage from './pages/PublicKeyPage';
import WindowPage from './pages/WindowPage';
import AcceptancePage from './pages/AcceptancePage';
import DemoPage from './pages/DemoPage';
import MultisigPage from './pages/MultisigPage';
import ApproveIntentPage from './pages/ApproveIntentPage';
import AnalyticsConsent from './components/AnalyticsConsent';
import EnokiLogin from './components/EnokiLogin';
import PrivacyPage from './pages/PrivacyPage';
import TermsPage from './pages/TermsPage';
import RecoveryPage from './pages/RecoveryPage';
import ItemPassportPage from './pages/ItemPassportPage';
import DocsPage from './pages/DocsPage';
import FeeSchedule from './components/FeeSchedule';
import AccountMenu from './components/AccountMenu';
import MobileTabBar from './components/MobileTabBar';
import DesktopDock from './components/DesktopDock';
import CopyToast from './components/CopyToast';
import ConnectionDebug from './components/ConnectionDebug';
import SiteFooter from './components/SiteFooter';
import LabsPage from './pages/LabsPage';
const VaultCurvePage = lazy(() => import('./pages/VaultCurvePage'));

const isLabsPath = (pathname: string) => pathname === '/labs' || pathname.startsWith('/labs/');

export default function App() {
  resetLegacyLocalState();
  const { t } = useI18n();
  const {
    wallets,
    wallet,
    account,
    connecting,
    error,
    connect,
    connectTestWallet,
    disconnect,
  } = useWallet();

  const demoHost = typeof window !== 'undefined' && /ftwiz/i.test(window.location.hostname);
  const zkLoginAccount = Boolean(wallet && isEnokiWallet(wallet as any));
  const [trustPath, setTrustPath] = useState(() => window.location.pathname === '/trust');
  const [agentsPath, setAgentsPath] = useState(() => window.location.pathname === '/agents');
  const [windowPath, setWindowPath] = useState(() => window.location.pathname === '/window');
  const [approvePath, setApprovePath] = useState(() => window.location.pathname === '/approve');
  const [page, setPage] = useState<'trade' | 'book' | 'messages' | 'collection' | 'market' | 'labs'>(() => (
    isLabsPath(window.location.pathname)
      ? 'labs'
      : new URLSearchParams(window.location.search).has('offer')
        ? 'book'
        : 'trade'
  ));
  // Keep the trade room mounted across tab switches: the room socket carries a
  // wallet-signed auth, and remounting would ask for that signature again.
  const [collectionMounted, setCollectionMounted] = useState(false);
  const [feeOpen, setFeeOpen] = useState(false);
  const [collectionRefresh, setCollectionRefresh] = useState(0);
  const [marketMounted, setMarketMounted] = useState(false);
  const [tradeRoomActive, setTradeRoomActive] = useState(false);
  const [itemId, setItemId] = useState<string | null>(() => {
    const match = window.location.pathname.match(/^\/item\/(0x[0-9a-fA-F]{64})$/);
    return match ? match[1] : null;
  });
  const [categoryId, setCategoryId] = useState<string | null>(() => {
    const match = window.location.pathname.match(/^\/category\/([a-z0-9-]+)$/);
    return match ? match[1] : null;
  });

  // A deep link to a category should land on the Desk, not the OTC tab.
  useEffect(() => {
    if (!categoryId) return;
    setMarketMounted(true);
    setPage('market');
  }, [categoryId]);

  useEffect(() => {
    const onPop = () => {
      const item = window.location.pathname.match(/^\/item\/(0x[0-9a-fA-F]{64})$/);
      const category = window.location.pathname.match(/^\/category\/([a-z0-9-]+)$/);
      setItemId(item ? item[1] : null);
      setCategoryId(category ? category[1] : null);
      setTrustPath(window.location.pathname === '/trust');
      setAgentsPath(window.location.pathname === '/agents');
      setWindowPath(window.location.pathname === '/window');
      setApprovePath(window.location.pathname === '/approve');
      if (isLabsPath(window.location.pathname)) {
        setPage('labs');
      } else if (window.location.pathname === '/') {
        setPage((current) => current === 'labs' ? 'trade' : current);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const [itemFrom, setItemFrom] = useState<'market' | 'trade' | 'collection'>('market');

  function openItem(id: string, from: 'market' | 'trade' | 'collection' = 'market') {
    window.history.pushState({}, '', `/item/${id}`);
    setItemFrom(from);
    setItemId(id);
  }

  function backFromItem() {
    window.history.pushState({}, '', '/');
    setItemId(null);
    setCategoryId(null);
    if (itemFrom === 'market') {
      backToMarket();
      return;
    }
    setPage(itemFrom);
  }

  function openCategory(id: string | null) {
    if (!id) {
      window.history.pushState({}, '', '/');
      setCategoryId(null);
      setMarketMounted(true);
      setPage('market');
      return;
    }
    window.history.pushState({}, '', `/category/${id}`);
    setItemId(null);
    setCategoryId(id);
    setMarketMounted(true);
    setPage('market');
  }

  function backToMarket() {
    window.history.pushState({}, '', '/');
    setItemId(null);
    setCategoryId(null);
    setMarketMounted(true);
    setPage('market');
  }

  function goTab(next: 'trade' | 'book' | 'messages' | 'collection' | 'market' | 'labs' | 'tokenize') {
    if (next === 'tokenize') {
      window.location.assign('/vaultcurve');
      return;
    }
    const nextPath = next === 'labs' ? '/labs' : '/';
    if (window.location.pathname !== nextPath) window.history.pushState({}, '', nextPath);
    setItemId(null);
    setCategoryId(null);
    if (next === 'collection') {
      setCollectionMounted(true);
      setCollectionRefresh((value) => value + 1);
    }
    if (next === 'market') setMarketMounted(true);
    setPage(next);
    if (next === 'labs' || window.matchMedia('(max-width: 700px)').matches) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function closeTrust() {
    window.history.pushState({}, '', '/');
    setTrustPath(false);
  }

  if (window.location.pathname === '/true-price' || window.location.pathname === '/corporate-actions') {
    window.location.replace('/');
    return null;
  }
  if (window.location.pathname === '/authority') return <AuthorityPage />;
  if (window.location.pathname === '/pubkey') return <PublicKeyPage />;
  if (window.location.pathname === '/multisig') return <MultisigPage />;
  if (window.location.pathname === '/privacy') return <PrivacyPage />;
  if (window.location.pathname === '/terms') return <TermsPage />;
  if (window.location.pathname === '/recover') return <RecoveryPage />;
  if (/^\/passport\/[0-9a-f]{64}$/.test(window.location.pathname)) return <ItemPassportPage />;
  if (window.location.pathname === '/docs') return <DocsPage />;
  if (window.location.pathname === '/vaultcurve' || window.location.pathname.startsWith('/vaultcurve/')) {
    return (
      <Suspense fallback={<div style={{ padding: 48, color: 'var(--color-text-secondary)' }}>Loading VaultCurve…</div>}>
        <VaultCurvePage />
      </Suspense>
    );
  }
  if (window.location.pathname === '/milli' || window.location.pathname.startsWith('/milli/')) {
    window.location.replace(`/labs${window.location.pathname.slice('/milli'.length)}${window.location.search}${window.location.hash}`);
    return null;
  }
  {
    const offerPath = window.location.pathname.match(/^\/offer\/([0-9a-f]{64})$/i);
    if (offerPath) {
      window.location.replace(`/?offer=${offerPath[1]}`);
      return null;
    }
  }
  if (trustPath) return <TrustPage onBack={closeTrust} />;
  if (demoHost) return <DemoPage token="ftwiz-private-2026-demo" />;
  if (window.location.pathname === '/accept') return <AcceptancePage />;
  if (approvePath) return <ApproveIntentPage />;
  if (window.location.pathname === '/local') {
    const mobile = window.matchMedia('(max-width: 700px)').matches;
    if (!mobile) {
      window.location.replace('/');
      return null;
    }
    if (account) return <TradePage address={account.address} localMode />;
  }
  if (windowPath) return <WindowPage />;
  if (agentsPath) return <AgentConnectPage />;

  return (
    <div className={`app ui-classic${account ? '' : ' landing-shell'}${account ? ' has-dock' : ''}${account && page === 'trade' && !itemId && !categoryId && tradeRoomActive ? ' trade-room-active' : ''}`}>
      <CopyToast />
      <AnalyticsConsent />
      <ConnectionDebug />
      <nav className="nav" aria-label="Primary">
        <a className="skip-link" href="#main-content">{t('nav.skip')}</a>
        <button
          type="button"
          className="brand"
          title="FTW.AG — Fair Trade Window"
          aria-label="FTW.AG home"
          onClick={() => goTab('trade')}
        >
          <img
            className="brand-mark"
            src="/brand/ftw-mark-nav-light.png?v=20261217"
            alt=""
            width={36}
            height={36}
            aria-hidden="true"
          />
        </button>
        {account ? (
          <>
            {account.chains?.length && !account.chains.includes(SUI_CHAIN_ID) ? (
              <span className="net-warning" title={`Switch your wallet to ${SUI_NETWORK_LABEL}.`}>{SUI_NETWORK_LABEL}</span>
            ) : null}
            <AccountMenu address={account.address} zkLogin={Boolean(zkLoginAccount)} onLogout={disconnect} onFees={() => setFeeOpen(true)} />
          </>
        ) : (
          <span className="hint">{wallet?.name ?? t('nav.walletNotConnected')}</span>
        )}
      </nav>

      {account && <MobileTabBar page={page} onTab={goTab} />}
      {account && <DesktopDock page={page} onTab={goTab} />}

      <div id="main-content" tabIndex={-1}>
      {page === 'book' ? (
        <WindowPage embedded />
      ) : account ? (
        <>
          <div
            style={{ display: page === 'trade' && !itemId && !categoryId ? undefined : 'none' }}
          >
            <TradePage address={account.address} onViewInventory={() => goTab('collection')} onRoomActiveChange={setTradeRoomActive} />
          </div>
          {page === 'labs' && <LabsPage />}
          {page === 'messages' && !itemId && !categoryId && (
            <ChatPage address={account.address} onOpenTrade={() => goTab('trade')} />
          )}
          {collectionMounted && (
            <div
              style={{
                display: page === 'collection' && !itemId && !categoryId ? undefined : 'none',
              }}
            >
              <CollectionPage address={account.address} onOpenItem={(id) => openItem(id, 'collection')} refreshToken={collectionRefresh} />
            </div>
          )}
          {marketMounted && (
            <div
              style={{
                display: page === 'market' && !itemId && !categoryId ? undefined : 'none',
              }}
            >
              <MarketPage
                address={account.address}
                onOpenItem={openItem}
                onOpenCategory={openCategory}
              />
            </div>
          )}
          {categoryId && !itemId && (
            <MarketPage
              address={account.address}
              onOpenItem={openItem}
              onOpenCategory={openCategory}
              categoryId={categoryId}
            />
          )}
          {itemId && (
            <ItemPage address={account.address} itemId={itemId} onBack={backFromItem} />
          )}
        </>
      ) : (
        <main className="landing">
          <div className="landing-card otc-hero">
            <div className="otc-heading">
              <h1 className="otc-title">
                FAIR TRADE <em className="otc-gold">WINDOW</em>
              </h1>
            </div>
            <div className="landing-auth-row">
              {wallets.filter((w) => !isEnokiWallet(w)).map((w) => (
                <button
                  key={w.name}
                  className={`btn primary wallet-connect ${walletBrandClass(w.name)}`}
                  onClick={() => connect(w)}
                  disabled={connecting}
                >
                  {connecting ? t('nav.connecting') : t('nav.connectWallet', { name: w.name })}
                </button>
              ))}
              <EnokiLogin />
              {!IS_MAINNET && (
                <button className="btn wallet-connect test-wallet-cta" onClick={() => connectTestWallet()} disabled={connecting}>
                  {t('book.useTest')}
                </button>
              )}
            </div>

            {error && <div className="error">{error}</div>}
          </div>
        </main>
      )}
        <FeeSchedule open={feeOpen} onClose={() => setFeeOpen(false)} />
      </div>
      <SiteFooter />
    </div>
  );
}
