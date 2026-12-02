import { useMemo } from 'react';
import { ProgramList, type ProgramDay } from '@czechcanoe/rvp-design-system';
import type { RaceInfo } from '../services/api';
import { toProgramDays, type ProgramOptions } from '../utils/program';

interface ScheduleViewProps {
  races: RaceInfo[];
  classNameMap: Record<string, string>;
  eventId: string;
  currentRaceId?: string | null;
  /** Finished / total of the selected race, from its loaded results. */
  progress?: ProgramOptions['progress'];
  /** A plain click on a race opens it in place (class, race, results view). */
  onRaceClick?: (raceId: string) => void;
}

/**
 * Event programme (DS ProgramList): one block per day, one row per race (time ·
 * class and round · state), every row a real link to the race; the race the page
 * shows is the current item ("Aktuální", `aria-current="page"`).
 */
export function ScheduleView({ races, classNameMap, eventId, currentRaceId, progress, onRaceClick }: ScheduleViewProps) {
  const days = useMemo<ProgramDay[]>(
    () =>
      toProgramDays(races, { eventId, classNameMap, currentRaceId, progress }).map((day) => ({
        label: day.label ?? undefined,
        items: day.rows.map((row) => ({
          id: row.raceId,
          time: row.time,
          title: row.title,
          subtitle: [row.subtitle, row.progress].filter(Boolean).join(' · ') || undefined,
          state: row.state?.state,
          stateLabel: row.state?.label,
          href: row.href,
          current: row.current,
        })),
      })),
    [races, eventId, classNameMap, currentRaceId, progress]
  );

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
