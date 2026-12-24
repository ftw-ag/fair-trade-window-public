export function normalizedSuiType(value) {
  return String(value || '').toLowerCase().replace(/0x([0-9a-f]+)/g, (_, hex) => hex.padStart(64, '0'));
}

export function normalizedAddress(value) {
  const raw = String(value || '').toLowerCase();
  return /^0x[0-9a-f]{1,64}$/.test(raw) ? `0x${raw.slice(2).padStart(64, '0')}` : raw;
}

export function roomSideTerms(items) {
  return (Array.isArray(items) ? items : []).map((item) => {
    const id = normalizedAddress(item?.objectId);
    const coin = item?.coin;
    if (coin) {
      const amount = String(coin.amount ?? '');
      if (!/^\d{1,30}$/.test(amount)) throw new Error('Room coin amount is invalid.');
      return { id, type: normalizedSuiType(item.type), amount: BigInt(amount), coin: true };
    }
    return { id, type: normalizedSuiType(item.type), amount: 0n, coin: false };
  });
}

export function sessionSideTerms(entries) {
  return (Array.isArray(entries) ? entries : []).map((entry) => {
    const amount = String(entry?.amount ?? '0');
    if (!/^\d{1,30}$/.test(amount)) throw new Error('Session amount is invalid.');
    const type = normalizedSuiType(entry?.item_type);
    return { id: normalizedAddress(entry?.addr), type, amount: BigInt(amount), coin: type.includes('::coin::coin<') };
  });
}

export function termsKey(item, includeAmount) {
  return `${item.id}|${includeAmount ? `${item.type}:${item.amount}` : item.type}`;
}

export function compareSideTerms(roomItems, sessionEntries) {
  const room = roomSideTerms(roomItems);
  const session = sessionSideTerms(sessionEntries);
  for (const includeAmount of [false, true]) {
    const roomValues = room.filter((item) => item.coin === includeAmount).map((item) => termsKey(item, includeAmount)).sort();
    const sessionValues = session.filter((item) => item.coin === includeAmount).map((item) => termsKey(item, includeAmount)).sort();
    if (roomValues.length !== sessionValues.length || roomValues.some((value, index) => value !== sessionValues[index])) {
      return false;
    }
  }
  return true;
}
