import { createPortal } from 'react-dom';
import { useI18n } from '../lib/i18n';
import { TabIcon, type TabIconName } from './MobileTabBar';

type DockTab = TabIconName;

/**
 * Desktop primary navigation, rendered as a centred dock below the page.
 * The brand and wallet stay in the top header; only the section switcher moves.
 */
export default function DesktopDock({
  page,
  onTab,
}: {
  page: string;
  onTab: (tab: DockTab) => void;
}) {
  const { t } = useI18n();
  const tabs: Array<{ id: DockTab; label: string }> = [
    { id: 'trade', label: t('nav.trade') },
    { id: 'collection', label: t('nav.inventory') },
  ];
  tabs.push({ id: 'tokenize', label: t('tokenize.tab') }, { id: 'messages', label: t('nav.messages') });

  return createPortal(
    <nav className="desktop-dock" aria-label="Primary desktop">
      <div className="desktop-dock-inner">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`desktop-dock-item${page === tab.id ? ' on' : ''}`}
            aria-current={page === tab.id ? 'page' : undefined}
            onClick={() => onTab(tab.id)}
          >
            <TabIcon name={tab.id} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>
    </nav>,
    document.body,
  );
}
