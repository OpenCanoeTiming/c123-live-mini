/**
 * On-course entries → on-course panel riders (the M5 seam for the panel): the
 * started riders in the delivered order, seconds instead of hundredths, the
 * penalty and total as delivered (G1), the live rank as delivered (G2), the gates,
 * and the phase label from the riders' own race. Components only display.
 */

import type { GateGridGate } from '@czechcanoe/rvp-design-system';
import type { PublicOnCourseEntry } from '@c123-live-mini/shared';
import type { RaceInfo } from '../services/api';
import { toGates } from './mapToResultsTable';
import { getRaceTypeLabel } from './raceTypeLabels';

/** Entries that have actually started (#139); the on-course panel lists only these. */
export function startedOnCourse(oncourse: PublicOnCourseEntry[]): PublicOnCourseEntry[] {
  return oncourse.filter((e) => e.dtStart != null && e.dtStart !== '');
}

export interface OnCourseRiderView {
  key: string;
  bib: number;
  name: string;
  club?: string;
  /** Class (or round) of the rider, only when the riders come from several races. */
  tag?: string;
  /** Still on the water: the times tick; finished: they stand. */
  running: boolean;
  /** Running or finish time in seconds, as delivered. */
  time: number | null;
  /** Penalty seconds so far, only when above 0: then the panel shows "time +pen = total". */
  penalty?: number;
  /** Time plus penalty in seconds, as delivered. */
  total: number | null;
  /** Live rank, as delivered. */
  rank?: number;
  gates?: GateGridGate[];
}

export interface OnCourseView {
  riders: OnCourseRiderView[];
  /** "K1 muži · 2. jízda" when every rider is in one race. */
  phaseLabel?: string;
}

type RaceRef = Pick<RaceInfo, 'raceId' | 'classId' | 'raceType'>;

function seconds(hundredths: number | null): number | null {
  return hundredths === null ? null : hundredths / 100;
}

function className(race: RaceRef, classNameMap: Record<string, string>): string {
  return race.classId ? (classNameMap[race.classId] ?? race.classId) : '';
}

/**
 * The panel covers the whole event, so its label comes from the riders' race, never
 * from the class the viewer has selected. Riders of several races carry their class
 * (or, within one class, their round) as a tag instead.
 */
export function toOnCourseView(
  oncourse: PublicOnCourseEntry[],
  races: RaceRef[],
  classNameMap: Record<string, string>
): OnCourseView {
  const started = startedOnCourse(oncourse);
  if (started.length === 0) return { riders: [] };

  const raceById = new Map(races.map((r) => [r.raceId, r]));
  const raceIds = [...new Set(started.map((e) => e.raceId))];
  const known = raceIds.map((id) => raceById.get(id));

  let phaseLabel: string | undefined;
  let tagOf: (e: PublicOnCourseEntry) => string | undefined = () => undefined;
  if (raceIds.length === 1) {
    const race = known[0];
    if (race) {
      phaseLabel = [className(race, classNameMap), getRaceTypeLabel(race.raceType)].filter(Boolean).join(' · ') || undefined;
    }
  } else {
    const classes = new Set(known.map((r) => r?.classId ?? null));
    tagOf = (e) => {
      const race = raceById.get(e.raceId);
      if (!race) return undefined;
      return (classes.size > 1 ? className(race, classNameMap) : getRaceTypeLabel(race.raceType)) || undefined;
    };
  }

  const riders = started.map((e): OnCourseRiderView => ({
    key: `${e.raceId}-${e.bib}`,
    bib: e.bib,
    name: e.name,
    club: e.club || undefined,
    tag: tagOf(e),
    running: !e.completed,
    time: seconds(e.time),
    penalty: e.pen != null && e.pen > 0 ? e.pen / 100 : undefined,
    total: seconds(e.total),
    rank: e.rank ?? undefined,
    gates: toGates(e.gates),
  }));

  return phaseLabel ? { riders, phaseLabel } : { riders };
}
