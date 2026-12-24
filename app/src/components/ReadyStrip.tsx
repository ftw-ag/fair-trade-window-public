import { useI18n } from '../lib/i18n';

type ReadyStripProps = {
  hostReady: boolean;
  guestReady: boolean;
  youReady: boolean;
};

export default function ReadyStrip({ hostReady, guestReady, youReady }: ReadyStripProps) {
  const { t } = useI18n();
  return (
    <div className="ready-strip" aria-live="polite">
      <span className="ready-side">
        <i className={hostReady ? 'on' : ''} />
        {t('ready.host')} <b>{hostReady ? t('ready.ready') : t('ready.pending')}</b>
      </span>
      <span className="ready-side">
        <i className={guestReady ? 'on' : ''} />
        {t('ready.guest')} <b>{guestReady ? t('ready.ready') : t('ready.pending')}</b>
      </span>
      <span className={`ready-you${youReady ? ' on' : ''}`}>
        {youReady ? t('ready.youReady') : t('ready.markReady')}
      </span>
    </div>
  );
}
