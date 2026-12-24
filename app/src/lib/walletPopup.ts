const HANDOFF_PATH = '/wallet-handoff.html';
const RETURN_KEY = 'ftw-wallet-return-url';

declare global {
  interface Window {
    __ftwWalletPopupHandoff?: boolean;
  }
}

/**
 * Slush and Enoki both open a new tab at about:blank and only afterwards
 * assign the wallet/OAuth URL. On mobile that blank tab can surface the
 * browser's New Tab/search-history page, and Back from the wallet returns to
 * that page instead of the trade.
 *
 * Put a tiny same-origin handoff page in that tab instead. The wallet still
 * immediately replaces it with its own URL, so the approval flow is unchanged;
 * if the tab comes back through browser history, the handoff page closes it
 * (or offers a link back to the trade).
 */
export function installWalletPopupHandoff() {
  if (typeof window === 'undefined' || window.__ftwWalletPopupHandoff) return;
  const nativeOpen = window.open.bind(window);
  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const value = typeof url === 'string' ? url : url?.href ?? '';
    if ((value === '' || value === 'about:blank') && target === '_blank') {
      try {
        window.localStorage.setItem(RETURN_KEY, window.location.href);
      } catch {}
      return nativeOpen(HANDOFF_PATH, target, features);
    }
    return nativeOpen(url, target, features);
  }) as typeof window.open;
  window.__ftwWalletPopupHandoff = true;
}

installWalletPopupHandoff();
