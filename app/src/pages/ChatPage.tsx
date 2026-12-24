import { useEffect, useMemo, useRef, useState } from 'react';
import { createChatClient, clearChatSession, type ChatMessage, type ChatRoom } from '../lib/chat/serverChat';
import { shortAddress } from '../lib/sui';
import ChatText from '../components/ChatText';
import { useWallet } from '../lib/wallet';
import { useI18n } from '../lib/i18n';

type Props = { address: string; onOpenTrade: () => void };

const CHAT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const freshMessages = (rows: ChatMessage[]) => rows.filter((message) => Number(message.createdAt || 0) >= Date.now() - CHAT_TTL_MS);

function chatErrorMessage(error: unknown, fallback: string) {
  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) return 'Chat is reconnecting. Retrying…';
  return error instanceof Error ? error.message : fallback;
}

const FALLBACK_GROUPS: ChatRoom[] = [
  { id: 'general', name: 'General', kind: 'group' },
  { id: 'nfts', name: 'NFTs', kind: 'group' },
  { id: 'gaming', name: 'Gaming', kind: 'group' },
  { id: 'block-trades', name: 'Block Trades', kind: 'group' },
];

export default function ChatPage({ address, onOpenTrade }: Props) {
  const { account, signPersonalMessage } = useWallet();
  const { t } = useI18n();
  const clientRef = useRef<ReturnType<typeof createChatClient> | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [activeId, setActiveId] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [oldest, setOldest] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [peer, setPeer] = useState('');
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupMembers, setGroupMembers] = useState('');
  const [memberInput, setMemberInput] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Connecting…');
  const [locked, setLocked] = useState(true);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 700px)').matches);
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list');

  useEffect(() => {
    const media = window.matchMedia('(max-width: 700px)');
    const update = () => setIsMobile(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('reset') !== 'chat') return;
    clearChatSession(address);
    url.searchParams.delete('reset');
    window.history.replaceState({}, '', url);
    setLocked(true);
  }, [address]);

  useEffect(() => {
    if (!account) return;
    let live = true;
    const client = createChatClient(account.address, signPersonalMessage);
    clientRef.current = client;
    setLocked(!client.hasToken());
    client.rooms()
      .then((next) => {
        if (!live) return;
        setRooms(next);
        setLocked(!client.hasToken());
        setActiveId((current) => current || next[0]?.id || '');
        setStatus('Connected.');
      })
      .catch((err) => { if (live) { setLocked(true); setError(chatErrorMessage(err, 'Chat unavailable.')); setStatus('Offline.'); } });
    return () => { live = false; };
  }, [account?.address, signPersonalMessage]);

  const active = useMemo(() => rooms.find((room) => room.id === activeId) ?? null, [rooms, activeId]);

  useEffect(() => {
    const client = clientRef.current;
    if (!client || !activeId) return;
    let live = true;
    let timer: number | undefined;
    setMessages([]);
    stickToBottom.current = true;
    setHasMore(false);
    setOldest(null);
    const pull = () => client.messages(activeId)
      .then((page) => {
        if (!live) return;
        const cutoff = page.before ?? Number.POSITIVE_INFINITY;
        setMessages((current) => freshMessages([...current.filter((message) => (message.seq ?? 0) < cutoff), ...page.messages]));
        setHasMore(page.hasMore);
        setOldest((current) => current ?? page.before);
        setError('');
      })
      .catch((err) => { if (live) setError(chatErrorMessage(err, 'Could not load messages.')); });
    pull();
    timer = window.setInterval(pull, 3000);
    const stopWatch = client.watch(activeId, (message) => {
      if (!live) return;
      setMessages((current) => current.some((item) => item.id === message.id) ? current : freshMessages([...current, message]));
    }, (id) => {
      if (live) setMessages((current) => current.filter((message) => message.id !== id));
    });
    return () => { live = false; if (timer) window.clearInterval(timer); stopWatch(); };
  }, [activeId, locked]);

  async function unlockDms() {
    const client = clientRef.current;
    if (!client) return;
    try {
      await client.unlock();
      setLocked(false);
      setRooms(await client.rooms());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unlock DMs.');
    }
  }

  useEffect(() => {
    const client = clientRef.current;
    if (!client || !activeId || locked) return;
    const last = messages[messages.length - 1]?.createdAt || 0;
    if (!last) return;
    client.markRead(activeId).catch(() => {});
    setRooms((current) => current.map((room) => room.id === activeId ? { ...room, unread: 0 } : room));
  }, [activeId, locked, messages]);

  useEffect(() => {
    if (stickToBottom.current) messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setMessages((current) => freshMessages(current));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  function onMessagesScroll() {
    const el = messagesRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  }

  async function loadOlder() {
    const client = clientRef.current;
    if (!client || !activeId || !oldest || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await client.messages(activeId, oldest);
      setMessages((current) => [...page.messages, ...current]);
      setOldest(page.before);
      setHasMore(page.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load older messages.');
    } finally { setLoadingOlder(false); }
  }

  async function reloadRooms() {
    const next = await clientRef.current?.rooms().catch(() => null);
    if (next) setRooms(next);
  }

  async function send() {
    const text = draft.trim();
    const client = clientRef.current;
    if (!text || !activeId || !client) return;
    setDraft('');
    setError('');
    try {
      await client.send(activeId, text);
      setLocked(false);
      const page = await client.messages(activeId);
      setMessages(freshMessages(page.messages));
      setOldest(page.before);
      setHasMore(page.hasMore);
      reloadRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Message failed.');
      setDraft(text);
    }
  }

  function openRoom(roomId: string) {
    setActiveId(roomId);
    if (isMobile) setMobileView('chat');
  }

  async function openDmWith(nextPeer: string) {
    const client = clientRef.current;
    if (!client || !/^0x[0-9a-fA-F]{1,64}$/.test(nextPeer)) return;
    try {
      const room = await client.dm(nextPeer);
      setLocked(false);
      setRooms((current) => current.some((item) => item.id === room.id) ? current : [room, ...current]);
      openRoom(room.id);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open DM.');
    }
  }

  async function createGroup() {
    const client = clientRef.current;
    const members = groupMembers.split(/[,\s]+/).map((value) => value.trim()).filter(Boolean);
    if (!client || !groupName.trim() || members.length === 0) {
      setError('Enter a group name and at least one wallet.');
      return;
    }
    try {
      const room = await client.createGroup(groupName.trim(), members);
      setLocked(false);
      setRooms((current) => [room, ...current]);
      openRoom(room.id);
      setGroupName('');
      setGroupMembers('');
      setGroupOpen(false);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    }
  }

  async function addMember() {
    const client = clientRef.current;
    const nextMember = memberInput.trim();
    if (!client || !activeId || !/^0x[0-9a-fA-F]{1,64}$/.test(nextMember)) {
      setError('Enter a full 0x address.');
      return;
    }
    try {
      const room = await client.addMember(activeId, nextMember);
      setLocked(false);
      setRooms((current) => current.map((item) => item.id === room.id ? room : item));
      setMemberInput('');
      setAddOpen(false);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add member.');
    }
  }

  async function leaveActiveGroup() {
    const client = clientRef.current;
    if (!client || !active || active.kind !== 'private-group') return;
    if (!window.confirm('Leave this private group?')) return;
    try {
      await client.leaveRoom(active.id);
      const next = rooms.filter((room) => room.id !== active.id);
      setRooms(next);
      setActiveId(next[0]?.id || '');
      if (isMobile) setMobileView('list');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not leave group.'); }
  }

  async function removePerson(member: string) {
    const client = clientRef.current;
    if (!client || !active || active.creator !== address) return;
    if (!window.confirm(`Remove ${shortAddress(member)}?`)) return;
    try {
      const room = await client.removeMember(active.id, member);
      setRooms((current) => current.map((item) => item.id === room.id ? room : item));
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not remove member.'); }
  }

  async function removeMessage(id: string) {
    const client = clientRef.current;
    if (!client || !active) return;
    try {
      await client.deleteMessage(active.id, id);
      setMessages((current) => current.filter((message) => message.id !== id));
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not delete message.'); }
  }

  async function openDm() {
    const client = clientRef.current;
    const nextPeer = peer.trim();
    if (!client || !/^0x[0-9a-fA-F]{1,64}$/.test(nextPeer)) {
      setError('Enter a full 0x address.');
      return;
    }
    try {
      const room = await client.dm(nextPeer);
      setLocked(false);
      setRooms((current) => current.some((item) => item.id === room.id) ? current : [room, ...current]);
      openRoom(room.id);
      setPeer('');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open DM.');
    }
  }

  const groups = rooms.filter((room) => room.kind === 'group');
  const channelGroups = groups.length ? groups : locked ? FALLBACK_GROUPS : [];
  const privateGroups = rooms.filter((room) => room.kind === 'private-group');
  const dms = rooms.filter((room) => room.kind === 'dm');
  const unreadTotal = dms.reduce((total, room) => total + (room.unread || 0), 0);

  return (
    <main className={`chat-page${isMobile ? ` mobile-${mobileView}` : ''}`}>
      <aside className="chat-rail">
        <header className="chat-rail-head"><h1>Messages</h1><div className="row"><button className="btn ghost small" onClick={() => setGroupOpen((value) => !value)}>New group</button><button className="btn ghost small" onClick={onOpenTrade}>Trade</button></div></header>
        {groupOpen && (
          <form className="chat-dm-form" onSubmit={(event) => { event.preventDefault(); createGroup(); }}>
            <input className="input" value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="Group name" aria-label="Group name" />
            <input className="input mono" value={groupMembers} onChange={(event) => setGroupMembers(event.target.value)} placeholder="0x addresses, comma separated" aria-label="Group members" />
            <button className="btn secondary small" disabled={!groupName.trim() || !groupMembers.trim()}>Create group</button>
          </form>
        )}
        <section className="chat-section">
          <span className="eyebrow">Groups</span>
          {channelGroups.map((room) => <button key={room.id} className={`chat-room${activeId === room.id ? ' on' : ''}`} onClick={() => { if (locked) unlockDms(); else openRoom(room.id); }}><span>{room.name}</span>{!!room.unread && <span className="chat-unread">{room.unread > 99 ? '99+' : room.unread}</span>}</button>)}
        </section>
        <div className="chat-signin-bottom">
          {locked ? (
            <>
              <button className="btn primary chat-signin" onClick={unlockDms}>Sign in to messages</button>
              <p className="hint chat-signin-note">Sign once to load channels, DMs and private groups. No transaction.</p>
            </>
          ) : (
            <button className="btn ghost small chat-signin" onClick={unlockDms}>Re-sign in to messages</button>
          )}
        </div>
        <section className="chat-section">
          <span className="eyebrow">Private groups</span>
          {privateGroups.length === 0 && <p className="hint">No private groups yet.</p>}
          {privateGroups.map((room) => <button key={room.id} className={`chat-room${activeId === room.id ? ' on' : ''}`} onClick={() => openRoom(room.id)}><span>{room.name}</span><span className="chat-room-tail"><small>private</small>{!!room.unread && <span className="chat-unread">{room.unread > 99 ? '99+' : room.unread}</span>}</span></button>)}
        </section>
        <section className="chat-section">
          <span className="eyebrow">Direct messages{unreadTotal > 0 && <span className="chat-unread chat-unread-head">{unreadTotal > 99 ? '99+' : unreadTotal}</span>}</span>
          {!locked && dms.length === 0 && <p className="hint">No DMs yet.</p>}
          {!locked && dms.map((room) => {
            const peerAddress = room.members?.find((member) => member !== address) || '';
            return <button key={room.id} className={`chat-room${activeId === room.id ? ' on' : ''}`} onClick={() => openRoom(room.id)}><span>{peerAddress ? shortAddress(peerAddress) : 'DM'}</span><span className="chat-room-tail"><small>private</small>{!!room.unread && <span className="chat-unread">{room.unread > 99 ? '99+' : room.unread}</span>}</span></button>;
          })}
        </section>
        <form className="chat-dm-form" onSubmit={(event) => { event.preventDefault(); openDm(); }}>
          <input className="input mono" value={peer} onChange={(event) => setPeer(event.target.value.trim())} placeholder="0x address" aria-label="DM address" />
          <button className="btn secondary small" disabled={!peer}>New DM</button>
        </form>
        <div className="chat-status"><p className="hint">{status}</p><p className="hint mono">{shortAddress(address)}</p><div className="row"><button className="btn ghost small" onClick={reloadRooms}>Refresh</button><button className="btn ghost small" onClick={async () => { await navigator.clipboard.writeText(address).catch(() => {}); }}>Copy address</button></div></div>
      </aside>
      <section className="chat-stage">
        {active ? (
          <>
            <header className="chat-stage-head">
              {isMobile && <button className="btn ghost small chat-back" onClick={() => setMobileView('list')}>← Channels</button>}
              <div><p className="eyebrow">{active.kind === 'dm' ? 'Private DM' : active.kind === 'private-group' ? 'Private group' : 'Group'}</p><h2>{active.kind === 'dm' ? shortAddress(active.members?.find((member) => member !== address) || '') : active.name}</h2></div>
              {active.kind === 'private-group' && (
                <div className="chat-member-add">
                  {addOpen ? (
                    <form onSubmit={(event) => { event.preventDefault(); addMember(); }}>
                      <input className="input mono" value={memberInput} onChange={(event) => setMemberInput(event.target.value.trim())} placeholder="0x address" aria-label="Member address" />
                      <button className="btn secondary small" disabled={!memberInput}>Add</button>
                      <button className="btn ghost small" type="button" onClick={() => setAddOpen(false)}>Cancel</button>
                    </form>
                  ) : <button className="btn ghost small" onClick={() => setAddOpen(true)}>Add people</button>}
                </div>
              )}
              {active.kind === 'private-group' && <button className="btn ghost small" onClick={leaveActiveGroup}>Leave</button>}
            </header>
            {active.kind === 'private-group' && (
              <div className="chat-members">
                {active.members?.map((member) => (
                  <span key={member} className="chat-member">
                    {shortAddress(member)}{member === active.creator ? ' · admin' : ''}
                    {active.creator === address && member !== address && (
                      <button className="chat-member-remove" onClick={() => removePerson(member)} aria-label={`Remove ${shortAddress(member)}`}>×</button>
                    )}
                  </span>
                ))}
              </div>
            )}
            {(active.kind === 'dm' || active.kind === 'private-group') && (
              <p className="hint chat-privacy">{t('chat.privacy')} {t('chat.retention')}</p>
            )}
            <div className="chat-messages" ref={messagesRef} onScroll={onMessagesScroll}>
              {hasMore && <button className="btn ghost small chat-older" onClick={loadOlder} disabled={loadingOlder}>{loadingOlder ? t('chat.loading') : t('chat.loadOlder')}</button>}
              {messages.length === 0 && <p className="hint chat-empty">{t('chat.empty')}</p>}
              {messages.map((message) => {
                const mine = message.address.toLowerCase() === address.toLowerCase();
                return (
                  <article key={message.id} className={`chat-message${mine ? ' mine' : ''}`}>
                    <div className="chat-meta"><button className="chat-author" onClick={() => { if (!mine) openDmWith(message.address); }} disabled={mine}>{mine ? 'You' : shortAddress(message.address)}</button><span>{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{ (mine || active.creator === address) && <button className="chat-delete" onClick={() => removeMessage(message.id)} aria-label="Delete message">×</button>}</span></div>
                    <p><ChatText raw={message.text} /></p>
                  </article>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
            {error && <p className="error">{error}</p>}
            <div className="chat-composer">
              <input className="input" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') send(); }} placeholder="Message…" />
              <button className="btn primary small" onClick={send} disabled={!draft.trim()}>Send</button>
            </div>
          </>
        ) : <div className="chat-empty-stage"><p className="eyebrow">Wallet-backed chat</p><h2>Select a conversation.</h2><p className="hint">History is stored by wallet.</p></div>}
      </section>
    </main>
  );
}
