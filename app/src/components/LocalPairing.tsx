import { useState } from 'react';

export default function LocalPairing({
  status,
  error,
  signing,
  onHost,
  onJoin,
  onSignIn,
}: {
  status: string;
  error: string;
  signing: boolean;
  onHost: () => void;
  onJoin: (code: string) => void;
  onSignIn: () => void;
}) {
  const [code, setCode] = useState('');
  const ready = status === 'ready';
  return (
    <main className="local-page">
      <header className="local-header">
        <a href="/" className="local-brand">FTW<span>.AG</span></a>
        <a href="/" className="local-exit">Close</a>
      </header>
      <div className="local-intro">
        <p className="eyebrow">LOCAL MODE</p>
        <h1>Trade face to face.</h1>
        <p>Host a trade, or join with a room code.</p>
      </div>
      <div className="local-pairing">
        <div className="local-card">
          <span className="local-step">HOST</span>
          <button className="btn primary" disabled={!ready} onClick={onHost}>Host a trade</button>
        </div>
        <div className="local-or">OR</div>
        <div className="local-card">
          <span className="local-step">JOIN</span>
          <form className="local-join" onSubmit={(event) => { event.preventDefault(); if (code.trim()) onJoin(code.trim()); }}>
            <input className="input mono" value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))} placeholder="ROOM CODE" aria-label="Local pairing code" autoCapitalize="characters" />
            <button className="btn primary" disabled={!ready || !code.trim()}>Join</button>
          </form>
        </div>
      </div>
      {status === 'authing' && (
        <div className="local-status"><button className="btn secondary" disabled={signing} onClick={onSignIn}>{signing ? 'Waiting for wallet…' : 'Sign in'}</button></div>
      )}
      {error && <p className="local-status local-error">{error}</p>}
    </main>
  );
}
