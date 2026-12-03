/**
 * The event page's views. The set is fixed (MIGRATION note b, #270): every view
 * is always offered, a view without data shows an empty state instead of
 * disappearing from under the thumb.
 */
import type { EventDetail } from '../services/api';

export type DataView = 'results' | 'startlist' | 'oncourse' | 'schedule';

export interface DataViewItem {
  id: DataView;
  label: string;
}

/** BottomBar (phones) and SegmentedControl (desktop) order. */
export const DATA_VIEWS: readonly DataViewItem[] = [
  { id: 'results', label: 'Výsledky' },
  { id: 'startlist', label: 'Startovka' },
  { id: 'oncourse', label: 'Na trati' },
  { id: 'schedule', label: 'Program' },
];

export function isDataView(value: string): value is DataView {
  return DATA_VIEWS.some((v) => v.id === value);
}

/**
 * Results and start list belong to the selected race; on course and programme
 * cover the whole event, so a race change (class, day) never leaves them.
 */
export function isPerRaceView(view: DataView): boolean {
  return view === 'results' || view === 'startlist';
}

/**
 * Whether the results view shows results: there are some, and the event is
 * past the start list (results of a start-list event are start entries).
 */
export function resultsShown(resultsCount: number, eventStatus: EventDetail['status'] | undefined): boolean {
  return resultsCount > 0 && eventStatus !== 'startlist';
}

/**
 * The view a freshly loaded race opens on: its results when they are shown,
 * else its start list; `null` keeps the current view. Applied only while a
 * per-race view is shown (`isPerRaceView`).
 */
export function autoDataView(
  resultsCount: number,
  startlistCount: number,
  eventStatus: EventDetail['status'] | undefined
): DataView | null {
  if (resultsShown(resultsCount, eventStatus)) return 'results';
  if (startlistCount > 0) return 'startlist';
  return null;
}
