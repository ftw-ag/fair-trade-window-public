import { suiClient } from './sui';

/** Read the live sqrt price used to derive the slippage guard at deposit time. */
export async function fetchCetusPoolSqrtPrice(poolId: string): Promise<bigint> {
  const result: any = await suiClient.getObjects({
    objectIds: [poolId],
    include: { json: true },
  });
  const object = result.objects?.[0];
  if (!object) throw new Error('The Cetus pool for this market was not found.');
  const json = object.json ?? {};
  if (json.is_pause === true) throw new Error('This Cetus pool is paused.');
  const sqrtPrice = json.current_sqrt_price;
  if (!sqrtPrice) throw new Error('The Cetus pool price is unavailable.');
  const value = BigInt(String(sqrtPrice));
  if (value <= 0n) throw new Error('The Cetus pool price is invalid.');
  return value;
}
