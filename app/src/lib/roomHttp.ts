/**
 * Resolve the room HTTP origin for token revocation and chat API calls.
 * Prefer an explicit HTTP URL, then derive it from the configured WebSocket
 * URL. This keeps staging/custom deployments from revoking on production.
 */
export function roomHttpOrigin(env: Record<string, unknown> = import.meta.env as unknown as Record<string, unknown>) {
  const explicit = String(env.VITE_ROOM_HTTP_URL || '').trim().replace(/\/$/, '');
  if (explicit) return explicit;

  const websocket = String(env.VITE_ROOM_WS_URL || '').trim();
  if (websocket) {
    try {
      return new URL(websocket, typeof window !== 'undefined' ? window.location.origin : 'https://ftw.ag').origin;
    } catch {}
  }

  return env.PROD ? 'https://ftw-ag-room.onrender.com' : 'http://127.0.0.1:8787';
}
