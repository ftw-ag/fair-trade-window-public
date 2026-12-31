import { createPortal } from 'react-dom';
import { useI18n } from '../lib/i18n';
import BeakerIcon from './BeakerIcon';

type Tab = 'trade' | 'collection' | 'labs' | 'tokenize' | 'messages';

export type TabIconName = Tab;

export function TabIcon({ name }: { name: TabIconName }) {
  if (name === 'labs') return <BeakerIcon size={20} />;
  const paths: Record<TabIconName, React.ReactNode> = {
    trade: <><path d="M4 7h12l-2.5-2.5M20 17H8l2.5 2.5" /><path d="M16 7h4v4M8 17H4v-4" /></>,
    collection: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 10h16M10 10v10" /></>,
    labs: null,
    tokenize: <><path d="M12 3 4 7v10l8 4 8-4V7l-8-4Z" /><path d="m4 7 8 4 8-4M12 11v10" /></>,
    messages: <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.8 8.8 0 0 1-3.6-.8L3 21l1.7-4.8A8.4 8.4 0 1 1 21 11.5Z" />,
  };
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export default function MobileTabBar({ page, onTab }: { page: string; onTab: (tab: Tab) => void }) {
  const { t } = useI18n();
  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'trade', label: t('nav.trade') },
    { id: 'collection', label: t('nav.inventory') },
    { id: 'tokenize', label: t('tokenize.tab') },
    { id: 'messages', label: t('nav.messages') },
  ];
  return createPortal(
    <nav className="mobile-tabbar" aria-label="Primary mobile">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={page === tab.id ? 'on' : ''}
          aria-current={page === tab.id ? 'page' : undefined}
          onClick={() => onTab(tab.id)}
        >
          <TabIcon name={tab.id} />
          <span>{tab.label}</span>
        </button>
      ))}
    </nav>,
    document.body,
  );
}
