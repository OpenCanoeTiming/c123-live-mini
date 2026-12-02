/**
 * The mapping seam: live-mini API → rvp-design-system 2 visual model.
 *
 * The design system takes states, not domain (`ResultRow`, `RunCell`,
 * `RunDetailRun`, `Observed<T>`, `Mark`). This is the only layer between the
 * legacy API and the DS results components; M5 rewrites it against CONTRACTS §8
 * and leaves the components alone (#270).
 *
 * Time units:
 *   API:  hundredths of a second (integer); gate penalties in seconds
 *   DS:   seconds (float)
 */

import type {
  GateGridGate,
  Mark,
  Observed,
  ResultRow,
  RunCell,
  RunDetailProps,
  RunDetailRun,
  StatusBadgeState,
} from '@czechcanoe/rvp-design-system';
import type { PublicGate } from '@c123-live-mini/shared';
import type { ResultEntry } from '../services/api';
import type { RunDetailData } from '../hooks/useEventLiveState';
import { getRaceTypeLabel } from './raceTypeLabels';
import { phaseStatus } from './raceStatus';

const NOT_YET: Observed<number> = { state: 'not-yet' };
const UNAVAILABLE: Observed<number> = { state: 'unavailable' };

/** Hundredths → seconds; `null` stays `null` (not known). */
export function seconds(hundredths: number | null | undefined): number | null {
  return hundredths == null ? null : hundredths / 100;
}

function known(value: number): Observed<number> {
  return { state: 'known', value };
}

function observedTime(hundredths: number | null | undefined): Observed<number> {
  return hundredths == null ? NOT_YET : known(hundredths / 100);
}

function observedCount(value: number | null | undefined): Observed<number> {
  return value == null ? NOT_YET : known(value);
}

const DIFF_PATTERN = /^([+-])?(?:(\d+):)?(\d+(?:\.\d+)?)$/;

/**
 * Server gap ("+1.23", "-0.50", "+1:02.30") → seconds. Missing → `undefined`
 * (the leader: nothing to show); a value that does not read as a gap →
 * `unavailable`, never a guessed number.
 */
export function parseDiff(behind: string | null | undefined): Observed<number> | undefined {
  if (!behind) return undefined;
  const match = DIFF_PATTERN.exec(behind.trim());
  if (!match) return UNAVAILABLE;
  const [, sign, minutes, secs] = match;
  const value = (minutes ? Number(minutes) * 60 : 0) + Number(secs);
  return known(sign === '-' ? -value : value);
}

// Legacy statuses (DNS/DNF/DSQ/CAP) and the contract's further marks, matched case-insensitively.
const MARKS: Record<string, Mark> = {
  DNS: 'DNS',
  DNF: 'DNF',
  DSQ: 'DSQ',
  CAP: 'CAP',
  RAL: 'RAL',
  DQB: 'DQB',
  'DSQ-R': 'DSQ-R',
};

export function toMark(status: string | null | undefined): Mark | undefined {
  if (!status) return undefined;
  return MARKS[status.toUpperCase()];
}

/**
 * State of the shown results, from the race status read by the contract's
 * closed set (utils/raceStatus): running, paused, unofficial and revised
 * results are provisional, protested ones in review; scheduled, postponed and
 * cancelled races show no state.
 */
export function raceState(raceStatus: number | null | undefined): StatusBadgeState | undefined {
  switch (phaseStatus(raceStatus)) {
    case 'running':
    case 'paused':
    case 'unofficial':
    case 'revised':
      return 'provisional';
    case 'official':
      return 'official';
    case 'protested':
      return 'review';
    default:
      return undefined;
  }
}

export function toGates(gates: PublicGate[] | null | undefined): GateGridGate[] | undefined {
  if (!gates || gates.length === 0) return undefined;
  return gates.map((g) => ({ gate: g.number, penalty: g.penalty, upstream: g.type === 'reverse' }));
}

export interface RunSlot {
  total: number | null;
  pen: number | null;
  status: string | null;
}

const EMPTY_SLOT: RunSlot = { total: null, pen: null, status: null };

/**
 * BR run 1 / run 2 of a row. Server convention: with both runs `prev*` = BR1 and
 * `time/pen/total` = BR2; with one run `prev*` is null and `betterRunNr` says
 * which run it was (#155). An all-DNF single run (betterRunNr null) is run 1.
 */
export function resolveBrRuns(row: ResultEntry): { run1: RunSlot; run2: RunSlot } {
  const br1Status = row.prevStatus ?? null;
  const br2Status = row.currStatus ?? null;
  // BR1 is "present" when it has either a time or a status.
  const hasBr1 = row.prevTotal != null || br1Status != null;
  if (hasBr1) {
    return {
      run1: { total: row.prevTotal ?? null, pen: row.prevPen ?? null, status: br1Status },
      run2: { total: row.total ?? null, pen: row.pen ?? null, status: br2Status },
    };
  }
  const single: RunSlot = { total: row.total ?? null, pen: row.pen ?? null, status: br2Status };
  return row.betterRunNr === 2 ? { run1: EMPTY_SLOT, run2: single } : { run1: single, run2: EMPTY_SLOT };
}

/** Penalty after a run time: shown only when above 0; a clean or missing one stays blank, as before. */
function runPenalty(pen: number | null | undefined): number | undefined {
  return pen != null && pen > 0 ? pen / 100 : undefined;
}

function slotToCell(slot: RunSlot, best: boolean): RunCell {
  const mark = toMark(slot.status);
  if (mark) return { time: null, mark };
  if (slot.total == null) return { time: null }; // missing slot = not known
  return { time: seconds(slot.total), penalty: runPenalty(slot.pen), best };
}

/** DNS/DNF/DSQ… go last; the server order is kept otherwise. */
export function sortMarksLast(results: ResultEntry[]): ResultEntry[] {
  return [...results].sort((a, b) => Number(Boolean(a.status)) - Number(Boolean(b.status)));
}

export interface RowMapOptions {
  raceId: string;
  isBestRun: boolean;
  selectedCatId: string | null;
  /** Class of the race: favourites are keyed by bib and class. */
  classId: string | null;
  isFavorite?: (bib: number, classId: string) => boolean;
}

/** Row id, equal to the detail cache key (`${raceId}-${bib}`) for rows with a bib. */
export function rowId(raceId: string, row: ResultEntry, index: number): string {
  return `${raceId}-${row.bib ?? `i${index}`}`;
}

export function toResultRow(row: ResultEntry, index: number, opts: RowMapOptions): ResultRow {
  const useCategory = Boolean(opts.selectedCatId);
  const mark = toMark(row.status);
  // A status the DS has no mark for stays visible as raw text in the name line.
  const unknownStatus = row.status && !mark ? row.status : undefined;
  // RAL (ranked as last) keeps its placement; every other status has none.
  const ranked = !row.status || mark === 'RAL';
  const shownRank = useCategory ? (row.catRnk ?? row.rnk) : row.rnk;
  const podium =
    !row.status && shownRank != null && shownRank >= 1 && shownRank <= 3 ? (shownRank as 1 | 2 | 3) : undefined;

  let runs: RunCell[];
  let result: Observed<number>;
  if (opts.isBestRun) {
    const { run1, run2 } = resolveBrRuns(row);
    runs = [slotToCell(run1, row.betterRunNr === 1), slotToCell(run2, row.betterRunNr === 2)];
    // Best of both runs; while only one run exists, that run's total.
    result = observedTime(row.totalTotal ?? (row.prevTotal == null ? row.total : null));
  } else {
    runs = row.status ? [] : [{ time: seconds(row.time), penalty: runPenalty(row.pen) }];
    result = observedTime(row.total);
  }

  return {
    id: rowId(opts.raceId, row, index),
    // With ?catId= the server re-ranks rnk within the category, so the category rank is
    // the row's only rank (no DS categoryRank: its "N. celk." line would repeat it).
    rank: ranked ? observedCount(shownRank) : UNAVAILABLE,
    podium,
    bib: row.bib ?? '–',
    name: row.name,
    categoryTag: row.catId ?? undefined,
    club: row.club ?? undefined,
    favorite:
      row.bib != null && opts.classId != null && opts.isFavorite ? opts.isFavorite(row.bib, opts.classId) : false,
    // Favourites are keyed by bib: a row without one gets no star.
    canFavorite: row.bib != null,
    runs,
    result,
    diff: parseDiff(useCategory ? (row.catTotalBehind ?? row.totalBehind) : row.totalBehind),
    mark,
    note: unknownStatus,
  };
}

export interface MappedResultRow {
  row: ResultRow;
  /** The API entry the row was made from (detail, favourites). */
  source: ResultEntry;
}

/** Rows in display order (status rows last) with their source entries. */
export function toResultRows(results: ResultEntry[], opts: RowMapOptions): MappedResultRow[] {
  return sortMarksLast(results).map((source, i) => ({ row: toResultRow(source, i, opts), source }));
}

type RunValues = readonly [
  time: number | null | undefined,
  pen: number | null | undefined,
  total: number | null | undefined,
  gates: PublicGate[] | null | undefined,
];

function runBlock(label: string, [time, pen, total, gates]: RunValues, counts: boolean, status: string | null | undefined): RunDetailRun {
  return {
    label,
    time: seconds(time),
    penalty: seconds(pen),
    total: seconds(total),
    gates: toGates(gates),
    // The better run counts only when it has data; a run without a total shows its status (#162).
    counts: counts && total != null,
    mark: total == null ? toMark(status) : undefined,
  };
}

/**
 * `RunDetail` props of an expanded row from the lazily loaded breakdown.
 * Header (#159): bib (a dash without one), then "N. CAT" — the category rank
 * only together with its category, the category alone when there is no rank.
 */
export function toRunDetail(
  row: ResultEntry,
  detail: RunDetailData | null,
  isBestRun: boolean
): Pick<RunDetailProps, 'bib' | 'ranks' | 'runs'> {
  // A category without a rank shows its label alone (#159), never "– DM".
  const ranks: NonNullable<RunDetailProps['ranks']> = row.catId
    ? [row.catRnk != null ? { rank: row.catRnk, label: row.catId } : { label: row.catId }]
    : [];
  const base = { bib: row.bib ?? '–', ranks };
  if (!detail) return { ...base, runs: [] };

  const primary: RunValues = [detail.time, detail.pen, detail.total, detail.gates];
  if (!isBestRun) {
    return { ...base, runs: [runBlock('Jízda', primary, false, row.status)] };
  }

  // BR: always two blocks; single-run data goes to its run by betterRunNr.
  const prev: RunValues = [detail.prevTime, detail.prevPen, detail.prevTotal, detail.prevGates];
  const empty: RunValues = [null, null, null, null];
  const hasBoth = detail.prevTotal != null;
  const r1 = hasBoth ? prev : row.betterRunNr === 2 ? empty : primary;
  const r2 = hasBoth || row.betterRunNr === 2 ? primary : empty;
  return {
    ...base,
    runs: [
      runBlock('1. jízda', r1, row.betterRunNr === 1, row.prevStatus),
      runBlock('2. jízda', r2, row.betterRunNr === 2, row.currStatus),
    ],
  };
}

const NOT_FINISHED = new Set<string>(['DNS', 'DNS-A', 'DNS-B']);

function finished(slot: RunSlot): boolean {
  if (slot.total != null) return true;
  return Boolean(slot.status) && !NOT_FINISHED.has(slot.status!.toUpperCase());
}

export interface ResultsProgressInput {
  raceType: string;
  /** Unfiltered results of the race (search and favourites do not change the progress). */
  results: ResultEntry[];
  /** Boats on the start list (of the selected category); 0 = unknown, the results count instead. */
  starters: number;
}

export interface ResultsProgressCounts {
  /** "po 2. jízdě", "po 1. jízdě" or the round label ('' when unknown). */
  phase: string;
  done: number;
  total: number;
}

/** Phase and "N z M v cíli" counts of a race (status line and programme). */
export function resultsProgressCounts({ raceType, results, starters }: ResultsProgressInput): ResultsProgressCounts {
  let phase: string;
  let done: number;
  if (raceType === 'best-run-2') {
    phase = 'po 2. jízdě';
    done = results.filter((r) => finished(resolveBrRuns(r).run2)).length;
  } else {
    phase = raceType === 'best-run-1' ? 'po 1. jízdě' : getRaceTypeLabel(raceType);
    done = results.filter((r) => finished({ total: r.total ?? null, pen: null, status: r.status ?? null })).length;
  }
  return { phase, done, total: starters > 0 ? starters : results.length };
}

/**
 * Progress note of the status line (MIGRATION note d): "po 2. jízdě · 8 z 24 v cíli".
 * BR races count the run of the race (the second runs on BR2); other races
 * lead with their round. "v cíli" = a run time or a finish status (DNF, DSQ…),
 * not a DNS.
 */
export function resultsProgress(input: ResultsProgressInput): string {
  const { phase, done, total } = resultsProgressCounts(input);
  const count = `${done} z ${total} v cíli`;
  return phase ? `${phase} · ${count}` : count;
}
