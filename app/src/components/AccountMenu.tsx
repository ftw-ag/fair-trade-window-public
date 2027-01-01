import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { copyText } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { useSleepyPreference, useThemePreference } from '../lib/theme';
import { shortAddress } from '../lib/sui';
import BalanceChip from './BalanceChip';
import { readTradeHistory, type RecentRoom } from '../lib/tradeHistory';

type Props = {
  address: string;
  zkLogin: boolean;
  onLogout: () => void;
  onFees?: () => void;
};

function Icon({ name }: { name: 'docs' | 'fees' | 'privacy' | 'terms' | 'recovery' | 'globe' | 'appearance' | 'logout' | 'chevron' | 'history' }) {
  const paths: Record<string, React.ReactNode> = {
    docs: <><path d="M6 3h9l3 3v15H6z" /><path d="M14 3v4h4M9 11h6M9 15h5" /></>,
    fees: <><path d="M5 4h14v16H5z" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
    privacy: <><path d="M12 3 4 6v5c0 5 3.4 8.5 8 10 4.6-1.5 8-5 8-10V6z" /></>,
    terms: <><path d="M6 3h9l3 3v15H6z" /><path d="M14 3v4h4M9 11h6M9 15h6" /></>,
    recovery: <><circle cx="8" cy="12" r="3" /><path d="M11 12h9M17 12v3M20 12v2" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3Z" /></>,
    appearance: <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 0 0 18Z" /></>,
    logout: <><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H10" /></>,
    chevron: <path d="m9 5 7 7-7 7" />,
    history: <><path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.6" /><path d="M4 4v4.6h4.6M12 8v4l3 2" /></>,
  };
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function SleepyPillIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="2.2" y="6.4" width="19.6" height="11.2" rx="5.6" fill="#5c9cf2" />
      <path d="M3 14.7c1.1 1.8 3.2 2.9 5.6 2.9h6.8c2.4 0 4.5-1.1 5.6-2.9v-2.8c0-.4-.3-.7-.7-.7H3.7c-.4 0-.7.3-.7.7v2.8Z" fill="#2d67c8" opacity=".6" />
      <rect x="3.4" y="7.4" width="8.8" height="4.4" rx="2.2" fill="#d8ebff" opacity=".3" />
      <path d="M7.2 11.7c.7.8 1.5.8 2.2 0M14.6 11.7c.7.8 1.5.8 2.2 0" fill="none" stroke="#102a55" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M9.9 14.3c1.4.8 2.8.8 4.2 0" fill="none" stroke="#102a55" strokeOpacity=".55" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export default function AccountMenu({ address, zkLogin, onLogout, onFees }: Props) {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useThemePreference();
  const { sleepy, setSleepy } = useSleepyPreference();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<RecentRoom[]>([]);
  const [balanceRefresh, setBalanceRefresh] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function copyAddress() {
    await copyText(address).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  function openHistory() {
    setHistory(readTradeHistory(address));
    setOpen(false);
    setHistoryOpen(true);
  }

  return (
    <div className="account-menu" ref={root}>
      <button
        type="button"
        className={`account-trigger${open ? ' open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="account-trigger-dot" aria-hidden="true" />
        <span className="mono">{shortAddress(address)}</span>
        <span className="account-chevron" aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div className="account-panel" role="menu">
          <button type="button" className="account-profile" onClick={() => void copyAddress()} title="Copy full address">
            <span className="account-avatar"><img src="/brand/ftw-mark-nav.png?v=20261217" alt="" /></span>
            <span className="account-profile-copy"><strong>{t('wallet.title')}</strong><small>{shortAddress(address)}</small></span>
            <span className="account-profile-note">{copied ? t('wallet.copied') : t('wallet.copy')}</span>
          </button>

          <div className="account-balance-card">
            <div className="account-balance-head">
              <span>{t('wallet.balances')}</span>
              <button type="button" className="account-balance-refresh" onClick={() => setBalanceRefresh((value) => value + 1)} aria-label={t('wallet.refresh')} title={t('wallet.refresh')}>↻ {t('wallet.refresh')}</button>
            </div>
            <BalanceChip key={balanceRefresh} address={address} />
          </div>

          <nav className="account-list" aria-label="Account">
            {['0x448c31b2c45059637fed544babd89239433bbf60847afd00891d8369f7080d0a', '0xa85d943f7940369f8bc6d8bf956e24a8eae88d682efd283c04ad2be7070f65d7'].includes(address.toLowerCase()) && (
              <a href="/authority"><Icon name="recovery" /><span>Authority control</span><span className="account-row-arrow"><Icon name="chevron" /></span></a>
            )}
            <button type="button" onClick={openHistory}><Icon name="history" /><span>{t('history.title')}</span><span className="account-row-arrow"><Icon name="chevron" /></span></button>
            {zkLogin && <a href="/recover"><Icon name="recovery" /><span>{t('common.recovery')}</span><span className="account-row-arrow"><Icon name="chevron" /></span></a>}
            <a href="/docs"><Icon name="docs" /><span>{t('footer.docs')}</span><span className="account-row-arrow"><Icon name="chevron" /></span></a>
            {onFees && <button type="button" onClick={() => { setOpen(false); onFees(); }}><Icon name="fees" /><span>{t('fees.tab')}</span><span className="account-row-arrow"><Icon name="chevron" /></span></button>}
            <a href="/privacy"><Icon name="privacy" /><span>{t('common.privacy')}</span><span className="account-row-arrow"><Icon name="chevron" /></span></a>
            <a href="/terms"><Icon name="terms" /><span>{t('common.terms')}</span><span className="account-row-arrow"><Icon name="chevron" /></span></a>
            <div className="account-language-row account-appearance-row account-appearance-row--dark">
              <Icon name="appearance" />
              <span>{t('appearance.darkMode')}</span>
              <button
                type="button"
                className="appearance-switch is-dark"
                data-appearance="dark"
                role="switch"
                aria-checked={theme === 'dark'}
                aria-label={t('appearance.darkMode')}
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              >
                <span className="appearance-switch-thumb" aria-hidden="true" />
              </button>
            </div>
            <div className="account-language-row account-appearance-row account-appearance-row--sleepy">
              <SleepyPillIcon />
              <span className="account-appearance-copy">
                <span>{t('appearance.sleepyMode')}</span>
                <small>{t('appearance.sleepyHint')}</small>
              </span>
              <button
                type="button"
                className="appearance-switch is-sleepy"
                data-appearance="sleepy"
                role="switch"
                aria-checked={sleepy}
                aria-label={t('appearance.sleepyMode')}
                title={t('appearance.sleepyHint')}
                onClick={() => setSleepy(!sleepy)}
              >
                <span className="appearance-switch-thumb" aria-hidden="true" />
              </button>
            </div>
            <div className="account-language-row">
              <Icon name="globe" />
              <span>{t('wallet.language')}</span>
              <div className="language-picker account-language" aria-label={t('lang.label')}>
                <button className={locale === 'en' ? 'on' : ''} onClick={() => setLocale('en')}>EN</button>
                <button className={locale === 'zh' ? 'on' : ''} onClick={() => setLocale('zh')}>中文</button>
                <button className={locale === 'vi' ? 'on' : ''} onClick={() => setLocale('vi')}>VI</button>
                <button className={locale === 'es' ? 'on' : ''} onClick={() => setLocale('es')}>ES</button>
                <button className={locale === 'fr' ? 'on' : ''} onClick={() => setLocale('fr')}>FR</button>
                <button className={locale === 'pt' ? 'on' : ''} onClick={() => setLocale('pt')}>PT</button>
              </div>
            </div>
          </nav>

          <button type="button" className="account-logout" onClick={() => { setOpen(false); onLogout(); }}>
            <Icon name="logout" />
            <span>{zkLogin ? 'Sign out' : t('nav.logout')}</span>
          </button>
          <div className="account-panel-foot"><span>FTW.AG</span><span>{t('wallet.resources')}</span></div>
        </div>
      )}

      {historyOpen && createPortal(
        <div className="history-backdrop" onClick={() => setHistoryOpen(false)}>
          <section className="history-sheet" role="dialog" aria-modal="true" aria-label={t('history.title')} onClick={(event) => event.stopPropagation()}>
            <header className="history-head">
              <div><p className="eyebrow">PROFILE</p><h2>{t('history.title')}</h2></div>
              <button type="button" className="btn ghost small" onClick={() => setHistoryOpen(false)}>{t('common.close')}</button>
            </header>
            {history.length === 0 ? (
              <p className="hint history-empty">{t('history.empty')}</p>
            ) : (
              <div className="history-list">
                {history.map((row) => (
                  <div className="history-row" key={row.id}>
                    <span className="history-code mono">{row.id}</span>
                    <span className={`history-status ${row.stage === 'done' ? 'done' : 'cancelled'}`}>{row.stage === 'done' ? t('history.settled') : t('history.cancelled')}</span>
                    <span className="history-meta">{t('history.items', { n: row.itemCount })} · {new Date(row.updatedAt).toLocaleDateString()}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>,
        document.body,
      )}
    </div>
  );
}
