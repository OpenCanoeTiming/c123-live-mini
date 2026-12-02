/**
 * Start list → table rows (the M5 seam for the start list): order, bib, name,
 * favourite state and the formatted start times. Components only display.
 */

import type { StartlistDisplayRow } from '../services/api';

/** Which Start column the table shows: none, one time per row, or both runs stacked (BR). */
export type StartColumn = 'none' | 'single' | 'pair';

export interface StartlistTableRow {
  /** Stable, distinct row key. */
  id: string;
  /** Start order, or the row number when the order is missing. */
  order: number;
  bib: number | null;
  name: string;
  club: string | null;
  /** Category tag after the name (catId). */
  categoryTag: string | null;
  /** Favourite state; `undefined` = no star (no bib, or a race without a class). */
  favorite?: boolean;
  /** Formatted start times: one per row, or run 1 and run 2 of a merged BR start list. */
  starts: string[];
}

export interface StartlistMapOptions {
  classId: string | null;
  isFavorite?: (bib: number, classId: string) => boolean;
}

/** A bare time of day, "H:MM" or "HH:MM:SS" (the start times of a Canoe123 start list). */
const TIME_OF_DAY = /^(\d{1,2}):(\d{2})(?::\d{2}(?:[.,]\d+)?)?$/;

/** Local HH:MM; '—' when missing, the raw text when it cannot be parsed. */
export function formatStartTime(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  const bare = TIME_OF_DAY.exec(isoString);
  if (bare) return `${bare[1].padStart(2, '0')}:${bare[2]}`;
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return isoString;
  return `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
}

function isMergedBr(entries: StartlistDisplayRow[]): boolean {
  return entries.some((e) => e.run1StartTime !== undefined || e.run2StartTime !== undefined);
}

/**
 * The Start column appears only when some entry has a start time (maintainer
 * decision G4). Interim until the DS StartlistTable can leave its Start column
 * out (see #270): the table is the generic DS Table with an optional column.
 */
export function startColumn(entries: StartlistDisplayRow[]): StartColumn {
  if (isMergedBr(entries)) {
    return entries.some((e) => e.run1StartTime || e.run2StartTime) ? 'pair' : 'none';
  }
  return entries.some((e) => e.startTime != null) ? 'single' : 'none';
}

export function toStartlistRows(entries: StartlistDisplayRow[], options: StartlistMapOptions): StartlistTableRow[] {
  const pair = isMergedBr(entries);
  const { classId, isFavorite } = options;
  return entries.map((e, i) => ({
    id: `${e.athleteId ?? 'x'}-${e.catId ?? 'x'}-${e.startOrder ?? i}-${i}`,
    order: e.startOrder ?? i + 1,
    bib: e.bib,
    name: e.name,
    club: e.club,
    categoryTag: e.catId,
    favorite: e.bib != null && classId && isFavorite ? isFavorite(e.bib, classId) : undefined,
    starts: pair
      ? [formatStartTime(e.run1StartTime), formatStartTime(e.run2StartTime)]
      : [formatStartTime(e.startTime)],
  }));
}

/** Footer of a filtered start list (DS reference pattern of ResultsPanel `footer`). */
export function shownCount(shown: number, total: number): string {
  return `Zobrazeno ${shown} z ${total}`;
}
