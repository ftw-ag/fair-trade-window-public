/**
 * Canonicalize a Move type string for client-side comparison.
 *
 * Sui runtime type names can omit 0x and leading zeros. The same type must
 * compare equal across:
 *   0x5a61…::game_item::GameItem
 *   5a61…::game_item::GameItem
 *   0x000…002::coin::Coin<0xa1ec…::usdc::USDC>
 *   2::coin::Coin<a1ec…::usdc::USDC>
 */
export function canonicalType(value) {
  return String(value ?? '')
    .trim()
    .replace(/0x([0-9a-fA-F]+)/g, (_, hex) => {
      const trimmed = hex.toLowerCase().replace(/^0+/, '');
      return trimmed || '0';
    });
}

export function typesEqual(a, b) {
  return canonicalType(a) === canonicalType(b);
}
