const LINKS = [
  {
    title: 'Protocol',
    items: [
      ['Docs', '/docs', false],
      ['White paper', '/docs/ftw-protocol-white-paper-v0.6.pdf', true],
      ['Trust center', '/trust', false],
    ],
  },
  {
    title: 'Build',
    items: [
      ['GitHub', 'https://github.com/ftw-ag', true],
      ['Public source', 'https://github.com/ftw-ag/fair-trade-window-public', true],
      ['Agent docs', '/agents', false],
    ],
  },
  {
    title: 'Community',
    items: [
      ['X', 'https://x.com/fairtradewindow', true],
      ['Telegram', 'https://t.me/ftw_ag', true],
      ['Contact', 'mailto:hello@ftw.ag', false],
    ],
  },
  {
    title: 'Legal',
    items: [
      ['Privacy', '/privacy', false],
      ['Terms', '/terms', false],
      ['Security', '/.well-known/security.txt', true],
    ],
  },
] as const;

export default function SiteFooter() {
  return (
    <footer className="site-footer" aria-label="FTW.AG footer">
      <div className="footer-identity">
        <a className="footer-brand" href="/">
          FTW<span>.AG</span>
        </a>
        <p>Peer-to-peer offers and atomic settlement for unique assets on Sui testnet.</p>
      </div>
      <nav className="footer-nav" aria-label="FTW.AG resources">
        {LINKS.map((group) => (
          <div className="footer-group" key={group.title}>
            <h2>{group.title}</h2>
            {group.items.map(([label, href, external]) => (
              <a
                key={label}
                href={href}
                {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
              >
                {label}
                {external ? ' ↗' : ''}
              </a>
            ))}
          </div>
        ))}
      </nav>
      <div className="footer-meta">
        <span>Sui Testnet · Pre-audit</span>
        <span>© 2026 FTW.AG</span>
      </div>
    </footer>
  );
}
