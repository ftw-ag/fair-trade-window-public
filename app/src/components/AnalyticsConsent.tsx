import { useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { ANALYTICS_CONSENT_KEY, trackPageView } from '../lib/analytics';

type Consent = 'granted' | 'denied' | null;

export default function AnalyticsConsent() {
  const [consent, setConsent] = useState<Consent>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(ANALYTICS_CONSENT_KEY);
      if (saved === 'granted' || saved === 'denied') setConsent(saved);
    } catch {}
    setReady(true);
  }, []);

  useEffect(() => {
    if (ready && consent === 'granted') trackPageView();
  }, [ready, consent]);

  function choose(value: Exclude<Consent, null>) {
    setConsent(value);
    try { localStorage.setItem(ANALYTICS_CONSENT_KEY, value); } catch {}
  }

  return (
    <>
      {consent === 'granted' && <Analytics />}
      {ready && consent === null && (
        <aside className="consent-banner" aria-label="Analytics consent">
          <p>We use optional analytics to understand the testnet funnel: Vercel page views and our own aggregate event log. Core trading works without it.</p>
          <div className="consent-actions">
            <button className="btn primary small" type="button" onClick={() => choose('granted')}>Allow analytics</button>
            <button className="btn ghost small" type="button" onClick={() => choose('denied')}>Essential only</button>
            <a className="consent-link" href="/privacy">Privacy</a>
          </div>
        </aside>
      )}
    </>
  );
}
