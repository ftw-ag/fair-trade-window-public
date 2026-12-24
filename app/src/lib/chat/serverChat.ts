import { roomHttpOrigin } from '../roomHttp';
import { signatureDomain } from '../agentCanonical';

export type ChatRoom = {
  id: string;
  name: string;
  kind: 'group' | 'private-group' | 'dm';
  members?: string[];
  creator?: string;
  lastMessage?: ChatMessage | null;
  unread?: number;
};
export type ChatMessage = { seq?: number; id: string; address: string; text: string; createdAt: number };
export type ChatPage = { messages: ChatMessage[]; hasMore: boolean; before: number | null };

const ROOM_HTTP = roomHttpOrigin();
const TOKEN_KEY = (address: string) => `ftw-ag:chat-token:${address.toLowerCase()}`;

export function clearChatSession(address: string) {
  try {
    const raw = sessionStorage.getItem(TOKEN_KEY(address));
    sessionStorage.removeItem(TOKEN_KEY(address));
    if (raw) {
      const token = JSON.parse(raw)?.token;
      if (token) void fetch(`${ROOM_HTTP}/api/session/revoke`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => {});
    }
  } catch {}
}

function cachedToken(address: string): string | null {
  try {
    const row = JSON.parse(sessionStorage.getItem(TOKEN_KEY(address)) || 'null');
    if (row?.token && row.exp > Math.floor(Date.now() / 1000) + 30) return row.token;
  } catch {}
  return null;
}

async function authenticate(address: string, signPersonalMessage: (message: Uint8Array) => Promise<{ signature: string }>) {
  const timestamp = Math.floor(Date.now() / 1000);
  const origin = window.location.origin;
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const message = `${signatureDomain('ftw-chat-auth')}:${origin}:${address}:${timestamp}:${nonce}`;
  const { signature } = await signPersonalMessage(new TextEncoder().encode(message));
  const response = await fetch(`${ROOM_HTTP}/api/chat/auth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ address, signature, timestamp, origin, nonce }),
  });
  if (!response.ok) throw new Error(`Chat login failed (${response.status}).`);
  const payload = await response.json();
  try { sessionStorage.setItem(TOKEN_KEY(address), JSON.stringify({ token: payload.token, exp: payload.expiresAt })); } catch {}
  return payload.token as string;
}

export function createChatClient(address: string, signPersonalMessage: (message: Uint8Array) => Promise<{ signature: string }>) {
  let token = cachedToken(address);
  const auth = async (force = false) => {
    if (force || !token) token = await authenticate(address, signPersonalMessage);
    return token;
  };
  const request = async (path: string, init: RequestInit = {}, mode: 'required' | 'optional' = 'required', retry = true): Promise<any> => {
    const current = mode === 'required' ? await auth() : token;
    const headers = new Headers(init.headers);
    if (current) headers.set('authorization', `Bearer ${current}`);
    const response = await fetch(`${ROOM_HTTP}${path}`, { ...init, headers });
    if ((response.status === 401 || response.status === 403) && retry) {
      token = null;
      if (mode === 'required') return request(path, init, mode, false);
      return request(path, init, 'optional', false);
    }
    if (!response.ok) throw new Error(`Chat request failed (${response.status}).`);
    return response.json();
  };
  return {
    hasToken: () => Boolean(token),
    async unlock(): Promise<void> {
      token = await auth(true);
    },
    async rooms(): Promise<ChatRoom[]> {
      return (await request('/api/chat/rooms', {}, 'optional')).rooms ?? [];
    },
    async messages(roomId: string, before?: number): Promise<ChatPage> {
      const query = new URLSearchParams({ room: roomId, limit: '200' });
      if (before) query.set('before', String(before));
      const data = await request(`/api/chat/messages?${query.toString()}`, {}, 'optional');
      return { messages: data.messages ?? [], hasMore: Boolean(data.hasMore), before: data.before ?? null };
    },
    watch(roomId: string, onMessage: (message: ChatMessage) => void, onDeleted?: (id: string) => void): () => void {
      if (!token) return () => {};
      let stopped = false;
      let socket: WebSocket | null = null;
      let retry: number | undefined;
      const connect = () => {
        if (stopped) return;
        const wsUrl = ROOM_HTTP.replace(/^http/, 'ws');
        socket = new WebSocket(wsUrl);
        socket.onopen = () => {
          socket?.send(JSON.stringify({ type: 'chat_subscribe', token, room: roomId }));
        };
        socket.onmessage = (event) => {
          try {
            const data = JSON.parse(String(event.data));
            if (data.type === 'chat_message' && data.room === roomId && data.message) onMessage(data.message as ChatMessage);
            if (data.type === 'chat_deleted' && data.room === roomId && data.id) onDeleted?.(String(data.id));
          } catch {}
        };
        socket.onclose = () => {
          if (!stopped) retry = window.setTimeout(connect, 2000);
        };
      };
      connect();
      return () => {
        stopped = true;
        if (retry) window.clearTimeout(retry);
        try { socket?.close(); } catch {}
      };
    },
    async send(roomId: string, text: string): Promise<ChatMessage> {
      return (await request('/api/chat/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ room: roomId, text }),
      })).message;
    },
    async createGroup(name: string, members: string[]): Promise<ChatRoom> {
      return (await request('/api/chat/rooms', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'group', name, members }),
      })).room;
    },
    async addMember(room: string, address: string): Promise<ChatRoom> {
      return (await request('/api/chat/rooms/members', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ room, address }),
      })).room;
    },
    async markRead(room: string): Promise<void> {
      await request('/api/chat/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ room, at: Date.now() }),
      });
    },
    async leaveRoom(room: string): Promise<void> {
      await request('/api/chat/rooms/leave', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room }) });
    },
    async removeMember(room: string, address: string): Promise<ChatRoom> {
      return (await request('/api/chat/rooms/remove', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room, address }) })).room;
    },
    async deleteMessage(room: string, id: string): Promise<void> {
      await request('/api/chat/messages/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room, id }) });
    },
    async dm(peer: string): Promise<ChatRoom> {
      return (await request('/api/chat/rooms', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ peer }),
      })).room;
    },
  };
}
