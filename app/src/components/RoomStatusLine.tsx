import { useEffect, useState } from 'react';
import Countdown from './Countdown';

type Props = {
  stage: string;
  deadlineMs?: number | null;
  locked: boolean;
  withdrawn: boolean;
};

export default function RoomStatusLine({ stage, deadlineMs, locked, withdrawn }: Props) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!deadlineMs) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadlineMs]);

  if (stage === 'cancelled') {
    return (
      <p className="room-status-line" aria-live="polite">
        <i className="room-status-dot" />
        {withdrawn ? 'Cancelled · items returned' : 'Cancelled · withdraw available'}
      </p>
    );
  }
  if (!deadlineMs || (stage !== 'session' && stage !== 'takerReady')) return null;
  const expired = now >= deadlineMs;
  return (
    <p className={`room-status-line${expired ? ' warn' : ''}`} aria-live="polite">
      <i className="room-status-dot" />
      {expired ? (
        'Window closed · expire and refund'
      ) : (
        <>
          {locked ? 'Both ready' : 'Session open'} · window closes in <Countdown deadlineMs={deadlineMs} />
        </>
      )}
    </p>
  );
}
