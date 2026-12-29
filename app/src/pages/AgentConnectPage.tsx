import { useState } from 'react';
import { copyText } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import SiteFooter from '../components/SiteFooter';

const CONFIG = `{
  "mcpServers": {
    "ftw": {
      "type": "http",
      "url": "https://ftw.ag/mcp"
    }
  }
}`;

export default function AgentConnectPage() {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const copy = () => {
    void copyText(CONFIG).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  return (
    <main className="agent-connect-page">
      <header className="agent-connect-nav">
        <a className="agent-connect-brand" href="/">
          <span>FTW<span>.AG</span></span>
          <small>{t('brand.sub')}</small>
        </a>
        <a className="agent-connect-back" href="/">← {t('nav.trade')}</a>
      </header>

      <section className="agent-connect-card">
        <p className="eyebrow">{t('fees.protocol')} · MCP</p>
        <h1>Connect your agent<br /><em>to the Fair Trade Window.</em></h1>
        <p className="agent-connect-lede">
          Paste this into your agent client. It gets read access to the FTW intent registry.
          No API key. No custody. No automatic signing.
        </p>

        <div className="agent-connect-endpoint">
          <span>MCP endpoint</span>
          <code>https://ftw.ag/mcp</code>
        </div>

        <pre className="agent-connect-code">{CONFIG}</pre>

        <div className="agent-connect-actions">
          <button className="btn primary" onClick={copy}>{copied ? 'Copied' : 'Copy MCP config'}</button>
          <a className="btn ghost" href="/">Back to trade window</a>
        </div>

        <p className="agent-connect-note">
          For stdio-only clients: <code>npx -y mcp-remote https://ftw.ag/mcp</code>
        </p>
      </section>

      <SiteFooter />
    </main>
  );
}
