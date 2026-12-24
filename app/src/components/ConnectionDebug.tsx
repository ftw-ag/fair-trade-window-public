import { useEffect, useState } from 'react';
import { ROOM_HEALTH_URL, ROOM_WS_URL } from '../lib/room';

/**
 * Support diagnostic surface. Open the app with ?debug=1 and send a screenshot.
 * It tests the exact room transport independently of the trade UI.
 */
export default function ConnectionDebug() {
  const [visible, setVisible] = useState(false);
  const [rows, setRows] = useState<Array<[string, string]>>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('debug') !== '1') return;
    setVisible(true);
    const wsUrl = ROOM_WS_URL;
    const healthUrl = ROOM_HEALTH_URL;
    const out: Array<[string, string]> = [
      ['URL', location.href],
      ['Build', Array.from(document.scripts).map((s) => s.src).find((s) => s.includes('/assets/index-'))?.split('/').pop() ?? 'dev'],
      ['Secure context', String(window.isSecureContext)],
      ['Online', String(navigator.onLine)],
      ['WebSocket API', typeof WebSocket],
      ['Room WS', wsUrl],
      ['Health', healthUrl],
    ];
    setRows([...out]);

    const started = performance.now();
    fetch(healthUrl, { cache: 'no-store' })
      .then(async (res) => {
        out.push(['Health result', `${res.status} · ${Math.round(performance.now() - started)}ms`]);
        setRows([...out]);
      })
      .catch((error) => {
        out.push(['Health result', `FAILED · ${error instanceof Error ? error.message : String(error)}`]);
        setRows([...out]);
      });

    let probe: WebSocket | null = null;
    const timer = window.setTimeout(() => {
      out.push(['WS probe', 'TIMEOUT after 15s']);
      setRows([...out]);
      probe?.close();
    }, 15_000);
    try {
      probe = new WebSocket(wsUrl);
      probe.onopen = () => {
        out.push(['WS probe', 'OPEN']);
        setRows([...out]);
      };
      probe.onerror = () => {
        out.push(['WS probe', 'ERROR']);
        setRows([...out]);
      };
      probe.onclose = (event) => {
        out.push(['WS close', `${event.code} ${event.reason || '(no reason)'}`]);
        setRows([...out]);
        window.clearTimeout(timer);
        try { probe?.close(); } catch {}
      };
    } catch (error) {
      out.push(['WS probe', `THROW · ${error instanceof Error ? error.message : String(error)}`]);
      setRows([...out]);
    }

    return () => {
      window.clearTimeout(timer);
      try { probe?.close(); } catch {}
    };
  }, []);

  if (!visible) return null;

  const copy = async () => {
    const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Copy diagnostics:', text);
    }
  };

  return (
    <aside className="connection-debug" aria-label="Connection diagnostics">
      <div className="connection-debug-head">
        <strong>Connection diagnostics</strong>
        <button type="button" onClick={() => setVisible(false)} aria-label="Close diagnostics">×</button>
      </div>
      <div className="connection-debug-rows">
        {rows.map(([key, value]) => (
          <div key={key}><span>{key}</span><code>{value}</code></div>
        ))}
      </div>
      <button type="button" className="btn secondary small" onClick={copy}>
        {copied ? 'Copied' : 'Copy diagnostics'}
      </button>
    </aside>
  );
}
