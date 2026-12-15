import { memo } from 'react';
import { ProgramList } from '@czechcanoe/rvp-design-system';
import type { ScheduleDayView } from '../view/types';

interface ScheduleViewProps {
  /** Days of the programme, the race the page shows marked current. */
  days: ScheduleDayView[];
  /** A plain click on a race opens it in place (class, race, results view). */
  onRaceClick?: (raceId: string) => void;
}

/**
 * Event programme (DS ProgramList): one block per day, one row per race (time ·
 * class and round · state), every row a real link to the race; the race the page
 * shows is the current item ("Aktuální", `aria-current="page"`).
 */
function ScheduleViewImpl({ days, onRaceClick }: ScheduleViewProps) {
  return (
    <ProgramList
      days={days}
      headingLevel={2}
      onItemSelect={
        onRaceClick
          ? (item, e) => {
              e.preventDefault();
              onRaceClick(String(item.id));
            }
          : undefined
      }
    />
  );
}

/** Re-rendered only when a prop changes, so that a Clock tick leaves it alone (#365). */
export const ScheduleView = memo(ScheduleViewImpl);
