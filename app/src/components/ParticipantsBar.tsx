import type { Reputation } from '../lib/tape';
import AddressChip from './AddressChip';
import type { Room, Side } from '../lib/types';
import { useI18n } from '../lib/i18n';

type Props = {
  room: Room;
  role: Side | null;
  reputations: Record<string, Reputation | null>;
  joinNotice: boolean;
};

export default function ParticipantsBar({ room, role, reputations, joinNotice }: Props) {
  const { t } = useI18n();
  const accepted = (side: Side) => room.acceptVersion[side] === room.version;
  const rep = (address: string | null) => (address ? reputations[address] : null);

  return (
    <div className="participants">
      <div className={`participant${role === 'maker' ? ' you' : ''}`}>
        <span className="participant-role">{t('participants.hostOpened')}</span>
        <AddressChip address={room.maker} />
        {role === 'maker' && <span className="pill">{t('participants.you')}</span>}
        <span className="hint">{accepted('maker') ? t('participants.accepted') : t('participants.notAccepted')}</span>
        {rep(room.maker) && (
          <span className="rep-chip badge" title="Completed sessions indexed from chain">
            {rep(room.maker)?.score ?? '—'} · {rep(room.maker)?.completed ?? 0} trades
          </span>
        )}
      </div>
      <div className={`participant${role === 'taker' ? ' you' : ''}${joinNotice ? ' just-joined' : ''}`}>
        <span className="participant-role">{room.taker ? t('participants.guestJoined') : t('room.guest')}</span>
        {room.taker ? <AddressChip address={room.taker} /> : <span className="mono">{t('participants.waitingJoin')}</span>}
        {role === 'taker' && <span className="pill">{t('participants.you')}</span>}
        <span className="hint">{room.taker ? (accepted('taker') ? t('participants.accepted') : t('participants.notAccepted')) : '—'}</span>
        {rep(room.taker) && (
          <span className="rep-chip" title="Completed sessions indexed from chain">
            {rep(room.taker)?.score ?? '—'} · {rep(room.taker)?.completed ?? 0} trades
          </span>
        )}
      </div>
    </div>
  );
}
