import type { SessionData } from '../lib/sui';
import type { Room, Side, TradeItem } from '../lib/types';
import Countdown from './Countdown';
import { useI18n } from '../lib/i18n';

type Props = {
  stage: Room['stage'];
  role: Side | null;
  room: Room;
  myItemCount: number;
  session: SessionData | null;
  v2: boolean;
  openPrepHostFee: bigint | null;
  hasDepositPrep: boolean;
  hasSettlePrep: boolean;
  canSettleOnDeposit: boolean;
  depositedNow: boolean;
  theirDeposited: boolean;
  myReady: boolean;
  theirReady: boolean;
  busy: boolean;
  agentBlock: string;
  basketWarning: string | null;
  withdrawn: boolean;
  withdrawResult: TradeItem[] | null;
  orphanEscrow: string;
  onAccept: () => void;
  onConfirm: () => void;
  onDecline: () => void;
  onStartSession: () => void;
  onDeposit: () => void;
  onMarkReady: () => void;
  onSettle: () => void;
  onCancelAndRefund: () => void;
  onNewTrade: () => void;
  onLeave: () => void;
  onViewInventory?: () => void;
  onRefundOrphanEscrow: () => void;
};

export default function TradeActions(props: Props) {
  const { t } = useI18n();
  const {
    stage, role, room, myItemCount, session, v2, openPrepHostFee, hasDepositPrep, hasSettlePrep,
    canSettleOnDeposit, depositedNow, theirDeposited, myReady, theirReady, busy,
    agentBlock, basketWarning, withdrawn, withdrawResult, orphanEscrow,
    onAccept, onConfirm, onDecline, onStartSession, onDeposit, onMarkReady,
    onSettle, onCancelAndRefund, onNewTrade, onLeave, onViewInventory,
    onRefundOrphanEscrow,
  } = props;

  const ownAccepted = role ? room.acceptVersion[role] === room.version : false;
  const otherRole: Side = role === 'maker' ? 'taker' : 'maker';
  const otherAccepted = room.acceptVersion[otherRole] === room.version;
  const ownConfirmed = role ? room.confirmVersion[role] === room.version : false;
  const otherConfirmed = room.confirmVersion[otherRole] === room.version;
  const hasAgentBlock = Boolean(agentBlock);
  const hasBasketWarning = Boolean(basketWarning);
  const deadline = session?.deadlineMs ?? room.deadlineMs ?? 0;
  const expired = Boolean(deadline) && Date.now() >= deadline;
  const locked = session?.status === 1 && !expired;

  return (
    <div className="actions">
      {stage === 'lobby' && (
        <p className="hint accept-status">
          {ownAccepted && otherAccepted
            ? t('room.bothAcceptedOpening')
            : ownAccepted
              ? t('room.youAcceptedWait')
              : otherAccepted
                ? t('room.otherAcceptedNeed')
                : t('room.neitherAccepted')}
        </p>
      )}
      {stage === 'confirm' && (
        <p className="hint accept-status">
          {ownConfirmed && otherConfirmed
            ? t('room.bothConfirmedOpening')
            : ownConfirmed
              ? t('room.youConfirmedWait')
              : otherConfirmed
                ? t('room.otherConfirmedNeed')
                : t('room.bothMustConfirm')}
        </p>
      )}
      {stage === 'lobby' && !myItemCount && (
        <p className="hint accept-block">Add at least one item or token before accepting. A trade needs something from both sides.</p>
      )}
      {stage === 'lobby' && (
        <button className="btn primary" data-testid="accept-offer" onClick={onAccept} disabled={!myItemCount || ownAccepted || busy}>
          {ownAccepted ? t('room.accepted') : t('room.accept')}
        </button>
      )}
      {stage === 'confirm' && (
        <>
          <button className="btn primary" data-testid="confirm-offer" onClick={onConfirm} disabled={ownConfirmed || busy}>
            {ownConfirmed ? t('room.confirmed') : t('room.accept')}
          </button>
          <button className="btn ghost" onClick={onDecline} disabled={busy}>Decline</button>
        </>
      )}
      {stage === 'agreed' && role === 'maker' && (
        <div className="open-review">
          <div className="open-review-row">
            <span>{v2 ? t('room.fee') : t('room.fee')}</span>
            <strong>{openPrepHostFee == null ? t('room.preparing') : v2 ? t('room.derived') : `${(Number(openPrepHostFee) / 1e6).toFixed(2)} USDC`}</strong>
          </div>
          <div className="open-review-row">
            <span>{t('room.settlement')}</span>
            <strong>{t('room.atomicBoth')}</strong>
          </div>
          <p className="hint">{t('room.nothingSigned')}</p>
          <button className="btn primary cta-glow" data-testid="sign-terminus" onClick={onStartSession} disabled={busy || openPrepHostFee == null || hasAgentBlock}>
            {t('room.signOpen')}
          </button>
        </div>
      )}
      {stage === 'agreed' && role === 'taker' && (
        <p className="hint">{t('room.waitHostOpen')}</p>
      )}
      {!depositedNow && role === 'taker' && !theirDeposited && (stage === 'session' || stage === 'takerReady') && (
        <p className="hint">{t('room.waitHostDepositFirst')}</p>
      )}
      {!depositedNow && (stage === 'session' || (stage === 'takerReady' && role === 'maker')) && (role === 'maker' || theirDeposited) && (
        <button className="btn primary cta-glow" data-testid="deposit" onClick={onDeposit} disabled={busy || !room.sessionId || !hasDepositPrep || hasBasketWarning || hasAgentBlock}>
          {!hasDepositPrep ? t('room.preparingDeposit') : canSettleOnDeposit ? t('room.depositSettle') : role === 'taker' ? t('room.depositReady') : t('room.depositTo')}
        </button>
      )}
      {depositedNow && role === 'taker' && !myReady && (stage === 'session' || stage === 'takerReady') && (
        <button className="btn primary" onClick={onMarkReady} disabled={busy || !room.sessionId || hasBasketWarning || hasAgentBlock}>
          {t('room.markReady')}
        </button>
      )}
      {stage === 'session' && depositedNow && role === 'maker' && (
        <p className="hint">{t('room.depositedWaitGuest')}</p>
      )}
      {stage === 'takerReady' && role === 'maker' && !depositedNow && (
        <p className="hint">{t('room.waitYourDeposit')}</p>
      )}
      {stage === 'takerReady' && role === 'taker' && myReady && (
        <p className="hint">{t('room.depositedReadyWaitHost')}</p>
      )}
      {depositedNow && role === 'taker' && !myReady && (
        <p className="hint">The host deposited after you, which reset your ready flag. Tap {t('room.markReady')}.</p>
      )}
      {stage === 'takerReady' && role === 'maker' && depositedNow && !theirReady && (
        <p className="hint">{t('room.waitGuestReady')}</p>
      )}
      {stage === 'takerReady' && role === 'maker' && depositedNow && theirReady && (
        <button className="btn primary cta-glow" data-testid="settle" onClick={onSettle} disabled={busy || !hasSettlePrep || hasBasketWarning || hasAgentBlock}>
          {hasSettlePrep ? t('room.settleTerminus') : t('room.preparingSettlement')}
        </button>
      )}
      {(stage === 'session' || stage === 'takerReady') && (
        <>
          <button
            className="btn ghost small"
            onClick={onCancelAndRefund}
            disabled={busy || !room.sessionId || (locked && !v2)}
            title={locked && !v2 ? 'Both wallets are ready. The contract only allows expiry after the deadline.' : undefined}
          >
            {expired ? t('room.expireRefund') : locked ? (v2 ? t('room.requestCancel') : t('room.lockedDeadline')) : t('room.cancelRefund')}
          </button>
          {locked && (
            <p className="hint">
              {v2
                ? <>Cancel is mutual and advisory: a request does not stop the other side from settling. Both approvals cancel; expiry in <Countdown deadlineMs={deadline} /> is the guaranteed exit.</>
                : <>Both wallets marked ready. Cancellation is no longer allowed; expiry in <Countdown deadlineMs={deadline} /> returns the deposits.</>}
            </p>
          )}
        </>
      )}
      {stage === 'cancelled' && !withdrawn && (
        <>
          <p className="hint">{t('room.cancelledWithdraw')}</p>
          <button className="btn primary cta-glow" onClick={onCancelAndRefund} disabled={busy || !room.sessionId}>
            {t('room.withdrawItems')}
          </button>
        </>
      )}
      {stage === 'cancelled' && withdrawn && (
        <div className="withdraw-success">
          <div className="withdraw-success-head">
            <span className="withdraw-check">✓</span>
            <div>
              <strong>{t('room.itemsReturned')}</strong>
              <p className="hint">{t('room.itemsBack')}</p>
            </div>
          </div>
          {withdrawResult && withdrawResult.length > 0 && (
            <p className="withdraw-items">{withdrawResult.map((item) => item.name).join(' · ')}</p>
          )}
          <div className="withdraw-actions">
            {onViewInventory && <button className="btn secondary small" onClick={onViewInventory}>{t('room.viewInventory')}</button>}
            <button className="btn primary small" onClick={onNewTrade}>{t('room.startAnother')}</button>
            <button className="btn ghost small" onClick={onLeave}>Leave room</button>
          </div>
        </div>
      )}
      {stage === 'cancelled' && orphanEscrow && (
        <button className="btn ghost small" onClick={onRefundOrphanEscrow} disabled={busy}>{t('room.refundEscrow')}</button>
      )}
    </div>
  );
}
