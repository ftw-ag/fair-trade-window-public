// Validation for private block-trade terms. These are coordination terms,
// not an on-chain security token or legal instrument.
function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : '';
}

export function cleanRfq(value) {
  if (!value || typeof value !== 'object') throw new Error('RFQ terms are required.');
  const side = value.side === 'buy' || value.side === 'sell' ? value.side : null;
  const assetId = cleanText(value.assetId, 80).toLowerCase();
  const quantity = cleanText(value.quantity, 24);
  const priceUsdc = cleanText(value.priceUsdc, 24);
  const settlementDate = Number(value.settlementDate);
  const issuer = cleanText(value.issuer, 80).toLowerCase();
  if (!side) throw new Error('RFQ side must be buy or sell.');
  if (!/^0x[0-9a-f]{1,64}$/.test(assetId)) throw new Error('RFQ asset must be a Sui object ID.');
  if (!/^[1-9][0-9]*$/.test(quantity)) throw new Error('RFQ quantity must be a positive integer.');
  if (!/^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/.test(priceUsdc) || Number(priceUsdc) <= 0) throw new Error('RFQ price must be a positive USDC amount.');
  if (!Number.isFinite(settlementDate) || settlementDate <= Date.now() || settlementDate > Date.now() + 180 * 24 * 60 * 60 * 1000) throw new Error('RFQ settlement date must be within the next 180 days.');
  if (issuer && !/^0x[0-9a-f]{1,64}$/.test(issuer)) throw new Error('RFQ issuer must be a Sui address.');
  return { side, assetId, quantity, priceUsdc, settlementDate, ...(issuer ? { issuer } : {}), ...(cleanText(value.note, 240) ? { note: cleanText(value.note, 240) } : {}) };
}
