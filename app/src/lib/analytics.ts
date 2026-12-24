import { track } from '@vercel/analytics';

export const ANALYTICS_CONSENT_KEY = 'ftw-ag:analytics-consent:v1';
const VISITOR_KEY = 'ftw-ag:analytics-visitor:v1';

export type AnalyticsEvent =
  | 'page_view'
  | 'wallet_connected'
  | 'room_created'
  | 'room_joined'
  | 'trade_settled';

export function analyticsConsent(): 'granted' | 'denied' | null {
  try {
    const saved = window.localStorage.getItem(ANALYTICS_CONSENT_KEY);
    return saved === 'granted' || saved === 'denied' ? saved : null;
  } catch {
    return null;
  }
}

function visitorId(): string | null {
  try {
    const existing = window.localStorage.getItem(VISITOR_KEY);
    if (existing) return existing;
    const id = window.crypto.randomUUID();
    window.localStorage.setItem(VISITOR_KEY, id);
    return id;
  } catch {
    return null;
  }
}

/** Only a low-cardinality route label is stored — never search or room codes. */
function pageLabel(): string {
  const first = window.location.pathname.split('/').filter(Boolean)[0] || 'home';
  return first.replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'home';
}

function sendEvent(name: AnalyticsEvent, properties: Record<string, string | number | boolean> = {}, toVercel = true) {
  if (typeof window === 'undefined' || analyticsConsent() !== 'granted') return;
  const page = pageLabel();
  if (toVercel) {
    try { track(name, { ...properties, page }); } catch {}
  }
  const id = visitorId();
  if (!id) return;
  try {
    const body = JSON.stringify({ event: name, visitorId: id, page, ...properties });
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon('/api/analytics', blob)) return;
    }
    void fetch('/api/analytics', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

export function trackPageView() {
  sendEvent('page_view', {}, false);
}

export function trackEvent(name: Exclude<AnalyticsEvent, 'page_view'>, properties: Record<string, string | number | boolean> = {}) {
  sendEvent(name, properties);
}
