import { shortType } from './sui';

/** What an object is for. Keep this close to the type, not to the price. */
export function utilityOf(type: string): { title: string; text: string } {
  if (type.endsWith('::test_nft::TestNFT')) {
    return {
      title: 'Settlement test item',
      text: 'A testnet object built to exercise atomic settlement. Trade it, bundle it, or burn it.',
    };
  }
  if (type.includes('::deben::')) {
    return {
      title: 'Deben note',
      text: 'A collectible note with a fixed face value and a serial. Luster decays with time; polish preserves it, and forge combines notes.',
    };
  }
  return {
    title: shortType(type),
    text: 'A transferable Sui object. Trade it, bundle it, or list it.',
  };
}
