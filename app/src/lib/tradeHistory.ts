import type { Room, Side } from './types';

export type RecentRoom = {
  id: string;
  role: Side;
  stage: Room['stage'];
  sessionId: string | null;
  itemCount: number;
  updatedAt: number;
};

const KEY = (address: string) => `ftw-ag:recent-rooms:${address.toLowerCase()}`;
const FINISHED: Room['stage'][] = ['done', 'cancelled'];

function readStored(address: string): RecentRoom[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY(address)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((row) => row && typeof row.id === 'string');
  } catch {
    return [];
  }
}

export function readRecentRooms(address: string): RecentRoom[] {
  return readStored(address)
    .filter((row) => !FINISHED.includes(row.stage))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8);
}

export function readTradeHistory(address: string): RecentRoom[] {
  return readStored(address)
    .filter((row) => FINISHED.includes(row.stage))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 40);
}

export function rememberRecentRoom(address: string, room: Room, role: Side | null) {
  if (!role) return;
  const next: RecentRoom = {
    id: room.id,
    role,
    stage: room.stage,
    sessionId: room.sessionId,
    itemCount: (room.items.maker?.length ?? 0) + (room.items.taker?.length ?? 0),
    updatedAt: room.updatedAt || Date.now(),
  };
  const current = readStored(address).filter((row) => row.id !== next.id);
  try {
    window.localStorage.setItem(KEY(address), JSON.stringify([next, ...current].slice(0, 60)));
  } catch {}
}
