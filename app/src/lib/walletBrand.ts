export function walletBrandClass(name: string): string {
  const value = String(name || '').toLowerCase();
  if (value.includes('slush')) return 'wallet-slush';
  if (value.includes('sui')) return 'wallet-sui';
  return 'wallet-generic';
}
