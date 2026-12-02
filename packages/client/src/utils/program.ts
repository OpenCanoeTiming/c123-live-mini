/**
 * Races → programme rows (the M5 seam for the schedule): day groups, time,
 * class and round, the state badge from the C123 race status, the deep link,
 * and the current race. Components only display.
 */

import type { StatusBadgeState } from '@czechcanoe/rvp-design-system';
import type { RaceInfo } from '../services/api';
import { getRaceTypeLabel } from './raceTypeLabels';
import { formatStartTime } from './startlist';
import { phaseStatus, type PhaseStatus } from './raceStatus';

export interface ProgramState {
  state: StatusBadgeState;
  /** Overrides the DS label of the state; omitted = the DS label (Oficiální, Předběžné). */
  label?: string;
}

export interface ProgramRow {
  raceId: string;
  /** Deep link of the race. */
  href: string;
  /** HH:MM, '—' without a start time. */
  time: string;
  /** Class name, or the class id without a name. */
  title: string;
  /** Plain round label (never the merged-BR "Závod"). */
  subtitle: string;
  state?: ProgramState;
  /** The race selected on the page. */
  current: boolean;
  /** "N z M v cíli" where the page has it (the selected race). */
  progress?: string;
}

export interface ProgramDayGroup {
  key: string;
  /** Weekday heading; `null` = no heading (races without time, or no race has a time). */
  label: string | null;
  rows: ProgramRow[];
}

export interface ProgramOptions {
  eventId: string;
  classNameMap: Record<string, string>;
  currentRaceId: string | null | undefined;
  /** Finished / total of one race, from its loaded results. */
  progress?: { raceId: string; done: number; total: number };
}

const PROGRAM_STATE: Partial<Record<PhaseStatus, ProgramState>> = {
  running: { state: 'live', label: 'Probíhá' },
  paused: { state: 'stale', label: 'Přerušeno' },
  unofficial: { state: 'provisional' },
  official: { state: 'official' },
  revised: { state: 'provisional', label: 'Revidováno' },
  protested: { state: 'review', label: 'Protest' },
  postponed: { state: 'unknown', label: 'Odloženo' },
  cancelled: { state: 'unknown', label: 'Zrušeno' },
};

/**
 * State badge of a race, from its race status read by the contract's closed
 * set (utils/raceStatus). Unofficial and official read as in the results panel
 * (`raceState`); a scheduled race and an unknown status show none.
 */
export function programState(raceStatus: number | null | undefined): ProgramState | undefined {
  const phase = phaseStatus(raceStatus);
  return phase ? PROGRAM_STATE[phase] : undefined;
}

const DAY_NAMES = ['Neděle', 'Pondělí', 'Úterý', 'Středa', 'Čtvrtek', 'Pátek', 'Sobota'];

/** "Sobota 18.4." from YYYY-MM-DD. */
export function formatDayHeader(date: string): string {
  const d = new Date(date + 'T00:00:00');
  if (isNaN(d.getTime())) return date;
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`;
}

const UNKNOWN_DAY = '__unknown__';

function localDay(startTime: string | null): string {
  if (!startTime) return UNKNOWN_DAY;
  const d = new Date(startTime);
  if (isNaN(d.getTime())) return UNKNOWN_DAY;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Every race of the event in race order, grouped by local day. A heading
 * appears as soon as one day is known (also for a single day); races without
 * a time form a last group without heading, and when no race has a time the
 * programme is one list without heading.
 */
export function toProgramDays(races: RaceInfo[], options: ProgramOptions): ProgramDayGroup[] {
  const { eventId, classNameMap, currentRaceId, progress } = options;
  const sorted = [...races].sort((a, b) => (a.raceOrder ?? 0) - (b.raceOrder ?? 0));

  const groups = new Map<string, ProgramRow[]>();
  for (const race of sorted) {
    const key = localDay(race.startTime);
    const row: ProgramRow = {
      raceId: race.raceId,
      href: `#/events/${eventId}/race/${race.raceId}`,
      time: formatStartTime(race.startTime),
      title: classNameMap[race.classId ?? ''] ?? race.classId ?? '',
      subtitle: getRaceTypeLabel(race.raceType),
      state: programState(race.raceStatus),
      current: race.raceId === currentRaceId,
      progress:
        progress && progress.raceId === race.raceId ? `${progress.done} z ${progress.total} v cíli` : undefined,
    };
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  return [...groups.entries()]
    .sort(([a], [b]) => (a === UNKNOWN_DAY ? 1 : b === UNKNOWN_DAY ? -1 : a < b ? -1 : a > b ? 1 : 0))
    .map(([key, rows]) => ({ key, label: key === UNKNOWN_DAY ? null : formatDayHeader(key), rows }));
}
