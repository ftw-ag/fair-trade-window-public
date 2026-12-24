const KEY = 'ftw-ag:coin-registry:v1';

type Map = Record<string, string>;

function read(): Map {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function rememberCurrency(coinType: string, currencyId: string) {
  try {
    const map = read();
    map[coinType] = currencyId;
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {}
}

export function currencyForCoin(coinType: string): string | null {
  return read()[coinType] ?? null;
}
