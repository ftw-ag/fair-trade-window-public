import { useEffect, useRef, useState } from 'react';

/** Global clipboard confirmation. Copy helpers dispatch `ftw:copied`. */
export default function CopyToast() {
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const onCopied = () => {
      setVisible(true);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setVisible(false), 1800);
    };
    window.addEventListener('ftw:copied', onCopied);
    return () => {
      window.removeEventListener('ftw:copied', onCopied);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  return (
    <div className={`copy-toast${visible ? ' show' : ''}`} role="status" aria-live="polite" aria-atomic="true">
      <span className="copy-toast-check" aria-hidden="true">✓</span>
      Copied to clipboard
    </div>
  );
}
