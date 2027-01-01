/**
 * Trade Window capacity rules.
 *
 * Each side gets four item windows. A token leg is a separate optional feature
 * and the fifth asset, so the UI never renders five item boxes.
 */
export const MAX_ITEM_SLOTS = 4;
export const MAX_TOKEN_SLOTS = 1;
export const MAX_ASSETS_PER_SIDE = 5;

type WindowAsset = { coin?: unknown };

export function isTokenLeg(asset: WindowAsset): boolean {
  return Boolean(asset.coin);
}

export function itemCount(assets: WindowAsset[]): number {
  return assets.filter((asset) => !isTokenLeg(asset)).length;
}

export function tokenCount(assets: WindowAsset[]): number {
  return assets.filter(isTokenLeg).length;
}

export function canAddItem(assets: WindowAsset[]): boolean {
  return itemCount(assets) < MAX_ITEM_SLOTS && assets.length < MAX_ASSETS_PER_SIDE;
}

export function canAddToken(assets: WindowAsset[]): boolean {
  return tokenCount(assets) < MAX_TOKEN_SLOTS && assets.length < MAX_ASSETS_PER_SIDE;
}

export function windowCounts(assets: WindowAsset[]): { items: number; tokenLegs: number; total: number } {
  return { items: itemCount(assets), tokenLegs: tokenCount(assets), total: assets.length };
}

/** Item pickers count item windows only; the token leg is not an item slot. */
export function itemObjectIds(assets: Array<{ objectId?: string; coin?: unknown }>): string[] {
  return assets
    .filter((asset) => !isTokenLeg(asset))
    .map((asset) => asset.objectId)
    .filter((id): id is string => Boolean(id));
}
