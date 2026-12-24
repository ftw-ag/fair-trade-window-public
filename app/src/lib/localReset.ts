const KEY = 'ftw-ag:local-schema';
const VERSION = '2';

/** One-time client cleanup after the legacy room reset. */
export function resetLegacyLocalState() {
  try {
    if (localStorage.getItem(KEY) === VERSION) return;
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith('ftw-ag:recent-rooms:') || key === 'ftw:offered') {
        localStorage.removeItem(key);
      }
    }
    localStorage.setItem(KEY, VERSION);
  } catch {
    /* private mode */
  }
}
