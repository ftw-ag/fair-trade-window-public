import { isGenericTestNft, isVerifiedIssuer } from './issuers';
import { isBeast, isGameLantern } from './sui';

export const isSlabType = (type: string) => /::slab::Slab</.test(type);
export const isDebenNoteType = (type: string) => /::deben_auth::Note$/.test(type);

/**
 * Types that the Inventory surfaces as held items. Labs uses the same rule so
 * collection NFTs do not disappear when a name comes from rule-specific
 * metadata (Slab contents, Deben serial, Aetherlings, or lanterns).
 */
export function isKnownInventoryItemType(type: string): boolean {
  return (
    isSlabType(type) ||
    isGenericTestNft(type) ||
    isBeast(type) ||
    isGameLantern(type) ||
    (isDebenNoteType(type) && isVerifiedIssuer(type))
  );
}
