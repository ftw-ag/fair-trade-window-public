import { useState } from 'react';
import type { Room, Side } from '../lib/types';

const STAGES: { key: Room['stage']; title: string; chain?: boolean }[] = [
  { key: 'lobby', title: 'Offer' },
  { key: 'agreed', title: 'Accepted' },
  { key: 'session', title: 'Deposits', chain: true },
  { key: 'takerReady', title: 'Settlement', chain: true },
  { key: 'done', title: 'Complete', chain: true },
];

function describe(stage: Room['stage'], role: Side | null): string {
  switch (stage) {
    case 'lobby':
      return 'Both sides add up to nine items. Any change resets both Accepts.';
    case 'confirm':
    case 'agreed':
      return role === 'maker'
        ? 'Both accepted. Sign and open Terminus in one transaction.'
        : 'Both accepted. Waiting for the host to open Terminus.';
    case 'session':
      return role === 'maker'
        ? 'Deposit your basket in one transaction. The guest deposits and marks ready in one transaction.'
        : 'Deposit + mark ready in one transaction.';
    case 'takerReady':
      return role === 'maker'
        ? 'Both deposits are in. Mark ready and settle every item atomically in one transaction.'
        : 'Deposited and ready. Waiting for the host to settle in one transaction.';
    case 'done':
      return 'Every item delivered. Four wallet confirmations total: open, deposit, deposit + ready, settle.';
    default:
      return '';
  }
}

export default function StageTracker({ room, role }: { room: Room; role: Side | null }) {
  const [open, setOpen] = useState(false);
  const cancelled = room.stage === 'cancelled';
  const currentStage = room.stage === 'confirm' ? 'agreed' : room.stage;
  const idx = cancelled
    ? STAGES.length - 1
    : Math.max(0, STAGES.findIndex((s) => s.key === currentStage));
  const current = STAGES[idx];
  const accepted =
    Number(room.acceptVersion.maker === room.version) +
    Number(room.acceptVersion.taker === room.version);
  const summary = cancelled
    ? 'Cancelled · withdraw from the room'
    : `${current?.title ?? 'Offer'} · ${accepted}/2 accepted`;

  if (!open) {
    return (
      <section className={`tracker tracker-compact${cancelled ? ' cancelled' : ''}`}>
        <button
          type="button"
          className="tracker-compact-head"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          <span className="tracker-compact-kicker">Terminus tracking</span>
          <strong>{cancelled ? 'Cancelled' : `Step ${idx + 1} of ${STAGES.length}`}</strong>
          <span className="tracker-compact-summary">{summary}</span>
          <span className="tracker-compact-chev" aria-hidden="true">▾</span>
        </button>
      </section>
    );
  }

  if (cancelled) {
    return (
      <section className="tracker">
        <div className="tracker-head">
          <button
            type="button"
            className="tracker-head-toggle"
            aria-expanded={true}
            onClick={() => setOpen(false)}
          >
            <h2>Terminus tracking</h2>
            <span className="tracker-head-chev" aria-hidden="true">▴</span>
          </button>
          <span className="pill">Cancelled</span>
        </div>
        <div className="note-box">
          Trade cancelled. Both sides can withdraw their deposited items from the room.
        </div>
        <button type="button" className="tracker-toggle" aria-expanded={true} onClick={() => setOpen(false)}>
          Hide details <span aria-hidden="true">▴</span>
        </button>
      </section>
    );
  }
  const progress = ((idx + 1) / STAGES.length) * 100;
  // Collapsed, the timeline only carries what already happened plus the step
  // being worked on; the rest stays one tap away.
  const visible = open ? STAGES : STAGES.slice(0, idx + 1);

  return (
    <section className="tracker">
      <div className="tracker-head">
        <button
          type="button"
          className="tracker-head-toggle"
          aria-expanded={true}
          onClick={() => setOpen(false)}
        >
          <h2>Terminus tracking</h2>
          <span className="tracker-head-chev" aria-hidden="true">▴</span>
        </button>
        <span className="pill">
          Step {idx + 1} of {STAGES.length}
        </span>
      </div>
      <div className="tracker-note hint">
        {STAGES.length} room stages · 4 wallet confirmations
        {room.stage === 'lobby' && ` · ${accepted}/2 accepted`}
      </div>
      <div className="tracker-progress">
        <span style={{ width: `${progress}%` }} />
      </div>
      <ol className={open ? 'open' : ''}>
        {visible.map((stage, i) => {
          const state = i < idx ? 'done' : i === idx ? 'current' : 'pending';
          const showDesc = open || i === idx;
          return (
            <li key={stage.key} className={`tracker-step ${state}${showDesc ? '' : ' compact'}`}>
              <span className="tracker-dot">{state === 'done' ? '✓' : i + 1}</span>
              <div>
                <div className="tracker-title">
                  {stage.title}
                  {stage.chain && <span className="tracker-badge badge">Terminus</span>}
                </div>
                {showDesc && <div className="tracker-desc">{describe(stage.key, role)}</div>}
              </div>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className="tracker-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? 'Hide details' : idx < STAGES.length - 1 ? 'Show all steps' : 'Show details'}
        <span aria-hidden="true">{open ? ' ▴' : ' ▾'}</span>
      </button>
    </section>
  );
}
