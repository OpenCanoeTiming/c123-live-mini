/**
 * The event page's views. The set is fixed (MIGRATION note b, #270): every view
 * is always offered, a view without data shows an empty state instead of
 * disappearing from under the thumb.
 */
import type { MessageKey } from '../i18n';

export type DataView = 'results' | 'startlist' | 'oncourse' | 'schedule';

export interface DataViewItem {
  id: DataView;
  /** The key of the label in the catalogue. */
  labelKey: MessageKey;
}

/** BottomBar (phones) and SegmentedControl (desktop) order. */
export const DATA_VIEWS: readonly DataViewItem[] = [
  { id: 'results', labelKey: 'view.results' },
  { id: 'startlist', labelKey: 'view.startlist' },
  { id: 'oncourse', labelKey: 'view.oncourse' },
  { id: 'schedule', labelKey: 'view.schedule' },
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

