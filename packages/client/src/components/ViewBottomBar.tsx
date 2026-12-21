import { memo } from 'react';
import { BottomBar, Icon, type BottomBarItem, type IconName } from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import { DATA_VIEWS, type DataView } from '../utils/dataView';

interface ViewBottomBarProps {
  view: DataView;
  onViewChange: (view: DataView) => void;
}

const ICONS: Record<DataView, IconName> = {
  results: 'list',
  startlist: 'users',
  oncourse: 'activity',
  schedule: 'clock',
};

/**
 * Phone view switch (MIGRATION note b): the fixed four views in every state,
 * hidden by the DS from a 768 px container. The views are not routes, so the items
 * are DS buttons (no `href`, `aria-current="true"`) and `onSelect` switches the view.
 */
function ViewBottomBarImpl({ view, onViewChange }: ViewBottomBarProps) {
  const { t } = useI18n();
  const items: BottomBarItem[] = DATA_VIEWS.map((v) => ({
    id: v.id,
    label: t(v.labelKey),
    active: v.id === view,
    icon: <Icon name={ICONS[v.id]} />,
  }));

  const handleSelect = (item: BottomBarItem) => {
    const target = DATA_VIEWS.find((v) => v.id === item.id);
    if (target) onViewChange(target.id);
  };

  return <BottomBar items={items} sticky aria-label={t('nav.viewSwitch')} onSelect={handleSelect} />;
}

/** Re-rendered only when a prop changes, so that a Clock tick leaves it alone (#365). */
export const ViewBottomBar = memo(ViewBottomBarImpl);
