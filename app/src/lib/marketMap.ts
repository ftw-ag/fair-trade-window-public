import type { Clear } from './tape';
import type { Listing } from './market';
import { normalizeMoveType } from './sui';
import { TEST_NFT_TYPE } from '../config';

export type Category = {
  id: string;
  label: string;
  /** Item type names that belong here (empty = editorial placeholder). */
  types: string[];
  blurb: string;
  /** Consumer categories are labelled beta in the map. */
  beta?: boolean;
};

/**
 * Editorial map. Add a type to a category and the map fills itself; leave it
 * empty and the cell is honest about being "forming" rather than inventing data.
 */
export const CATEGORIES: Category[] = [
  {
    id: 'test',
    label: 'Test NFTs',
    types: [TEST_NFT_TYPE],
    blurb: 'The current testnet collection.',
  },
];

export function categoryForType(type: string): Category {
  const wanted = normalizeMoveType(type);
  const found = CATEGORIES.find((category) =>
    category.types.some((candidate) => normalizeMoveType(candidate) === wanted),
  );
  return found ?? { id: 'other', label: 'Other', types: [type], blurb: 'Uncategorized types.' };
}

export type Cell = {
  category: Category;
  clears: number;
  cleared: bigint;
  openOffers: bigint;
  offers: number;
  value: number;
  forming: boolean;
};

/** Aggregate the tape, asks and bids into categories. */
export function buildCells(tape: Clear[], listings: Listing[]): Cell[] {
  const cells = new Map<string, Cell>();
  const ensure = (category: Category): Cell => {
    const existing = cells.get(category.id);
    if (existing) return existing;
    const cell: Cell = {
      category,
      clears: 0,
      cleared: 0n,
      openOffers: 0n,
      offers: 0,
      value: 0,
      forming: category.types.length === 0,
    };
    cells.set(category.id, cell);
    return cell;
  };

  for (const category of CATEGORIES) ensure(category);

  const now = Date.now();
  for (const clear of tape) {
    if (now - clear.at > 86_400_000) continue;
    const category = categoryForType(clear.itemType ?? '');
    const cell = ensure(category);
    cell.clears += 1;
    cell.cleared += clear.price;
  }
  for (const listing of listings) {
    const cell = ensure(categoryForType(listing.itemType));
    cell.openOffers += listing.price;
    cell.offers += 1;
  }
  for (const cell of cells.values()) {
    // Size by cleared notional + open offer notional, in USDC units.
    cell.value = Number(cell.cleared + cell.openOffers) / 1e6;
    if (cell.value === 0 && cell.offers > 0) cell.value = cell.offers;
    cell.forming = cell.category.types.length === 0 && cell.offers === 0 && cell.clears === 0;
  }
  return [...cells.values()].sort((a, b) => b.value - a.value);
}
