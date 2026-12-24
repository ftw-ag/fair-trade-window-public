(() => {
  const RETURN_KEY = 'ftw-wallet-return-url';
  const title = document.getElementById('handoff-title');
  const copy = document.getElementById('handoff-copy');
  const returnBox = document.getElementById('handoff-return');
  const returnLink = document.getElementById('handoff-link');

  try {
    const saved = window.localStorage.getItem(RETURN_KEY);
    if (saved) {
      const target = new URL(saved, window.location.origin);
      if (target.origin === window.location.origin) returnLink.href = target.href;
    }
  } catch {}

  let returned = false;
  function cameBackFromWallet() {
    if (returned) return;
    returned = true;
    // The wallet popup was opened by this page's script, so browsers may let
    // it close itself and put the user back in the FTW tab. If they do not,
    // leave a clear escape hatch instead of the browser's old tab history.
    try { window.close(); } catch {}
    window.setTimeout(() => {
      if (window.closed) return;
      title.textContent = 'Back from your wallet';
      copy.hidden = true;
      returnBox.hidden = false;
    }, 250);
  }

  const navigation = performance.getEntriesByType?.('navigation')?.[0];
  const legacyType = performance.navigation?.type;
  if (navigation?.type === 'back_forward' || legacyType === 2) cameBackFromWallet();
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) cameBackFromWallet();
  });
})();
