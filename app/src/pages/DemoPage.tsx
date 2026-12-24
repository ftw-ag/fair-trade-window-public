import { useEffect, useMemo, useState } from 'react';
import CollectionPage from './CollectionPage';
import TradePage from './TradePage';
import { useWallet } from '../lib/wallet';
import BalanceChip from '../components/BalanceChip';
import DemoFaucet from '../components/DemoFaucet';
import './demo.css';

type DemoProps = { token: string };

export default function DemoPage({ token }: DemoProps) {
  const { account, connecting, testWallets, connectTestWallet, disconnect } = useWallet();
  const initialRoom = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('room') : null;
  const [tab, setTab] = useState<'inventory' | 'trade'>(initialRoom ? 'trade' : 'inventory');
  const [, setItemId] = useState<string | null>(null);
  const valid = useMemo(() => /^[a-zA-Z0-9_-]{16,}$/.test(token), [token]);

  useEffect(() => {
    document.title = 'Private Demo';
    document.documentElement.setAttribute('data-demo', '1');
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow, noarchive';
    document.head.appendChild(robots);
    return () => { document.documentElement.removeAttribute('data-demo'); robots.remove(); };
  }, []);

  if (!valid) {
    return <main className="demo-shell demo-invalid"><div className="demo-card"><p className="demo-kicker">PRIVATE DEMO</p><h1>This link is not valid.</h1><p>Ask the host for a current demo link.</p></div></main>;
  }

  return (
    <main className="demo-shell">
      <header className="demo-header">
        <div className="demo-id"><span className="demo-dot" /><strong>PRIVATE DESK</strong><small>TESTNET</small></div>
        <nav className="demo-tabs" aria-label="Demo sections">
          <button className={tab === 'inventory' ? 'on' : ''} onClick={() => { setTab('inventory'); setItemId(null); }}>Inventory</button>
          <button className={tab === 'trade' ? 'on' : ''} onClick={() => { setTab('trade'); setItemId(null); }}>Trade</button>
        </nav>
        {account ? <div className="demo-wallet-group"><BalanceChip address={account.address} /><button className="demo-wallet" onClick={() => void disconnect()}>{account.address.slice(0, 6)}…{account.address.slice(-4)} · exit</button></div> : <span className="demo-wallet">No wallet</span>}
      </header>

      {account && <DemoFaucet address={account.address} />}

      {!account ? (
        <section className="demo-connect">
          <p className="demo-kicker">CONTROLLED DEMO</p>
          <h1>Choose a test identity.</h1>
          <p className="demo-lede">No download. No real funds. Each identity is generated in this browser and can be discarded when the demo ends.</p>
          <div className="test-wallet-grid demo-test-grid">
            {testWallets.map((wallet) => (
              <button key={wallet.index} className="test-wallet-card" disabled={connecting} onClick={() => connectTestWallet(wallet.index)}>
                <span className="test-wallet-avatar">{wallet.index + 1}</span>
                <span className="test-wallet-copy"><strong>Test wallet {wallet.index + 1}</strong><code>{wallet.address.slice(0, 6)}…{wallet.address.slice(-4)}</code></span>
              </button>
            ))}
          </div>
          <p className="demo-fine">Testnet only. Do not send real assets to these addresses.</p>
        </section>
      ) : tab === 'inventory' ? (
        <CollectionPage address={account.address} onOpenItem={(id) => { setItemId(id); setTab('trade'); }} />
      ) : (
        <TradePage address={account.address} onViewInventory={() => setTab('inventory')} />
      )}

    </main>
  );
}
