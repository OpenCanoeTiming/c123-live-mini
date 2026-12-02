import { useId, useMemo, type MouseEvent } from 'react';
import { Badge, Card, StatusBadge } from '@czechcanoe/rvp-design-system';
import type { RaceInfo } from '../services/api';
import { toProgramDays, type ProgramOptions, type ProgramRow } from '../utils/program';
import styles from './ScheduleView.module.css';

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

function isPlainClick(e: MouseEvent): boolean {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/**
 * Event programme: one card per day, one row per race (time · class and round ·
 * state), every row a real link to the race.
 *
 * Interim until DS ProgramList has a current item (ProgramItem.current + aria-current,
 * see #270, G3): the list mirrors ProgramList with DS Card, StatusBadge and Badge on
 * the app's own elements, so the selected race can be highlighted and marked.
 */
export function ScheduleView({ races, classNameMap, eventId, currentRaceId, progress, onRaceClick }: ScheduleViewProps) {
  const idPrefix = useId();
  const days = useMemo(
    () => toProgramDays(races, { eventId, classNameMap, currentRaceId, progress }),
    [races, eventId, classNameMap, currentRaceId, progress]
  );

  const renderRow = (row: ProgramRow) => {
    const second = [row.subtitle, row.progress].filter(Boolean).join(' · ');
    return (
      <li key={row.raceId} className={row.current ? `${styles.item} ${styles.current}` : styles.item}>
        <span className={styles.time}>{row.time}</span>
        <span className={styles.text}>
          <a
            className={styles.link}
            href={row.href}
            aria-current={row.current ? 'page' : undefined}
            onClick={(e) => {
              if (!onRaceClick || !isPlainClick(e)) return;
              e.preventDefault();
              onRaceClick(row.raceId);
            }}
          >
            {row.title}
          </a>
          {second && <span className={styles.sub}>{second}</span>}
        </span>
        <span className={styles.badges}>
          {row.current && (
            <Badge variant="primary" size="sm">
              Aktuální
            </Badge>
          )}
          {row.state && <StatusBadge state={row.state.state} label={row.state.label} size="sm" />}
        </span>
      </li>
    );
  };

  return (
    <div className={styles.program} role="group" aria-label="Program">
      {days.map((day, d) => {
        const headingId = `${idPrefix}-day-${d}`;
        return (
          <Card
            key={day.key}
            padding="none"
            role="group"
            aria-labelledby={day.label ? headingId : undefined}
            header={
              day.label && (
                <h2 id={headingId} className={styles.dayLabel}>
                  {day.label}
                </h2>
              )
            }
          >
            <ul className={styles.items}>{day.rows.map(renderRow)}</ul>
          </Card>
        );
      })}
    </div>
  );
}
