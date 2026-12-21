import { memo } from 'react';
import {
  SegmentedControl,
  Tabs,
  type SegmentedControlItem,
  type TabItem,
} from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import { DATA_VIEWS, isDataView, type DataView } from '../utils/dataView';
import { DESKTOP_QUERY, WIDE_QUERY, useMediaQuery } from '../hooks/useMediaQuery';
import styles from './EventNav.module.css';

export interface EventNavProps {
  /** Day segments; empty = no day switch (single-day event). */
  days: SegmentedControlItem[];
  selectedDay: string | null;
  onDayChange: (day: string) => void;
  /** Class tabs; empty = none shown. */
  classes: TabItem[];
  selectedClassId: string | null;
  onClassChange: (classId: string) => void;
  /** Many or long class names: the class tabs get a row of their own. */
  classesStandalone: boolean;
  /** Round segments of the selected class; empty = none shown. */
  rounds: SegmentedControlItem[];
  selectedRaceId: string | null;
  onRoundChange: (raceId: string) => void;
  view: DataView;
  onViewChange: (view: DataView) => void;
}

/**
 * Navigation band under the EventHeader (MIGRATION note c): one grey band with
 * days · classes · view on desktop. On phones the view switch is the BottomBar
 * (the band's own switch is hidden by a container query at the same 768 px), and
 * the class tabs are a carousel instead of wrapping.
 */
function EventNavImpl({
  days,
  selectedDay,
  onDayChange,
  classes,
  selectedClassId,
  onClassChange,
  classesStandalone,
  rounds,
  selectedRaceId,
  onRoundChange,
  view,
  onViewChange,
}: EventNavProps) {
  const { t } = useI18n();
  const viewItems: SegmentedControlItem[] = DATA_VIEWS.map((v) => ({ value: v.id, label: t(v.labelKey) }));
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const wide = useMediaQuery(WIDE_QUERY);
  const classesInline = wide && !classesStandalone;

  const classTabs = classes.length > 0 && (
    <div className={`${styles.classes} ${classesInline ? styles.classesInline : ''}`}>
      <Tabs
        aria-label={t('nav.class')}
        variant="nav"
        size="sm"
        overflow={desktop ? 'wrap' : 'carousel'}
        tabs={classes}
        activeTab={selectedClassId ?? undefined}
        onChange={onClassChange}
      />
    </div>
  );

  return (
    <div className={styles.nav}>
      <div className={styles.band}>
        <div className={styles.inner}>
          <div className={styles.row}>
            {days.length > 0 && (
              <div className={styles.days}>
                <SegmentedControl
                  size="sm"
                  aria-label={t('nav.day')}
                  items={days}
                  value={selectedDay ?? String(days[0].value)}
                  onChange={onDayChange}
                />
              </div>
            )}
            {classesInline && classTabs}
            <div className={styles.view}>
              <SegmentedControl
                size="sm"
                aria-label={t('nav.viewSwitch')}
                items={viewItems}
                value={view}
                onChange={(value) => {
                  if (isDataView(value)) onViewChange(value);
                }}
              />
            </div>
          </div>
          {!classesInline && classTabs}
          {rounds.length > 0 && (
            <div className={styles.rounds}>
              <SegmentedControl
                size="sm"
                aria-label={t('nav.round')}
                items={rounds}
                value={selectedRaceId ?? ''}
                onChange={onRoundChange}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Re-rendered only when a prop changes, so that a Clock tick leaves it alone (#365). */
export const EventNav = memo(EventNavImpl);
