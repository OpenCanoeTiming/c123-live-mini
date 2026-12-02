import type { MouseEvent } from 'react';
import { BottomBar, Icon, type BottomBarItem, type IconName } from '@czechcanoe/rvp-design-system';
import { DATA_VIEWS, type DataView } from '../utils/dataView';

interface ViewBottomBarProps {
  view: DataView;
  onViewChange: (view: DataView) => void;
  /** Real hash route of the current race; every item links to it. */
  href: string;
}

const ICONS: Record<DataView, IconName> = {
  results: 'list',
  startlist: 'users',
  oncourse: 'activity',
  schedule: 'clock',
};

/**
 * Phone view switch (MIGRATION note b): the fixed four views in every state,
 * hidden by the DS from a 768 px container.
 *
 * Interim until the DS BottomBar has a button mode / onSelect (see #270): its items
 * are links only, and the views are not routes. Each item therefore links to the
 * current race's real deep link, so opening it in a new tab lands on the same race,
 * and a plain click is taken over here and switches the view in place. The clicked
 * item is found by its position among the bar's links, which follow `items`.
 */
export function ViewBottomBar({ view, onViewChange, href }: ViewBottomBarProps) {
  const items: BottomBarItem[] = DATA_VIEWS.map((v) => ({
    id: v.id,
    label: v.label,
    href,
    active: v.id === view,
    // fill="none": interim until the DS Icon stops passing fill={undefined} (see #270)
    icon: <Icon name={ICONS[v.id]} fill="none" />,
  }));

  const handleClick = (e: MouseEvent<HTMLElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = (e.target as Element).closest('a');
    if (!link || !e.currentTarget.contains(link)) return;
    const index = Array.from(e.currentTarget.querySelectorAll('a')).indexOf(link);
    const target = DATA_VIEWS[index];
    if (!target) return;
    e.preventDefault();
    onViewChange(target.id);
  };

  return <BottomBar items={items} sticky aria-label="Zobrazení dat" onClick={handleClick} />;
}
