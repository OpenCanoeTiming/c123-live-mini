/**
 * Legacy API shapes → view types (view/types.ts). The only place where the
 * components' inputs are made from the legacy REST/WebSocket data; the pages call
 * it, the components never see the wire. Replaced when the client reads the
 * contract's resources.
 */
import type {
  CategoryInfo,
  EventDetail,
  EventListItem,
  RaceInfo,
  ResultsResponse,
  StartlistDisplayRow,
} from '../services/api';
import type { RunDetailData } from '../hooks/useEventLiveState';
import type { PublicOnCourseEntry } from '@c123-live-mini/shared';
import { toResultRows, toRunDetail } from '../utils/mapToResultsTable';
import { startColumn, toStartlistRows } from '../utils/startlist';
import { toProgramDays, type ProgramOptions } from '../utils/program';
import { toOnCourseView as legacyOnCourseView } from '../utils/onCourse';
import { eventCardState, formatEventDate } from '../utils/eventList';
import { eventInitials, eventSubtitle } from '../utils/eventHeader';
import type {
  CategoryOptionView,
  EventCardView,
  EventHeaderView,
  OnCourseView,
  ResultsView,
  ScheduleDayView,
  StartlistView,
} from '../view/types';

// ── Event list ───────────────────────────────────────────────────────────────

export function toEventCards(events: EventListItem[]): EventCardView[] {
  return events.map((event) => ({
    id: event.eventId,
    href: `#/events/${event.eventId}`,
    title: event.mainTitle,
    subtitle: event.subTitle,
    location: event.location,
    dateLabel: formatEventDate(event.startDate, event.endDate),
    imageUrl: event.imageUrl,
    state: eventCardState(event.status),
  }));
}

// ── Event header ─────────────────────────────────────────────────────────────

export function toEventHeaderView(event: EventDetail): EventHeaderView {
  return {
    title: event.mainTitle,
    subtitle: eventSubtitle(event),
    initials: eventInitials(event.mainTitle),
    imageUrl: event.imageUrl,
    status: event.status,
  };
}

// ── Category filter ──────────────────────────────────────────────────────────

export function toCategoryOptions(categories: CategoryInfo[]): CategoryOptionView[] {
  return categories.map((cat) => ({ id: cat.catId, label: cat.name }));
}

// ── Results ──────────────────────────────────────────────────────────────────

export interface ResultsViewOptions {
  isBestRun: boolean;
  selectedCatId: string | null;
  /** Class of the race: favourites are keyed by bib and class. */
  classId: string | null;
  isFavorite?: (bib: number, classId: string) => boolean;
  /** Lazily loaded breakdowns, keyed by row id (`${raceId}-${bib}`). */
  detailedCache?: Record<string, RunDetailData>;
}

export function toResultsView(data: ResultsResponse, opts: ResultsViewOptions): ResultsView {
  const { isBestRun, selectedCatId, classId, isFavorite, detailedCache = {} } = opts;
  const mapped = toResultRows(data.results, {
    raceId: data.race.raceId,
    isBestRun,
    selectedCatId,
    classId,
    isFavorite,
  });
  return {
    columns: isBestRun ? 'pair' : 'single',
    rows: mapped.map(({ row, source }) => ({
      row,
      bib: source.bib ?? null,
      detail: toRunDetail(source, detailedCache[String(row.id)] ?? null, isBestRun),
    })),
  };
}

// ── Start list ───────────────────────────────────────────────────────────────

export interface StartlistViewOptions {
  classId: string | null;
  isFavorite?: (bib: number, classId: string) => boolean;
}

export function toStartlistView(entries: StartlistDisplayRow[], opts: StartlistViewOptions): StartlistView {
  return { rows: toStartlistRows(entries, opts), start: startColumn(entries) };
}

// ── Schedule ─────────────────────────────────────────────────────────────────

export function toScheduleView(races: RaceInfo[], opts: ProgramOptions): ScheduleDayView[] {
  return toProgramDays(races, opts).map((day) => ({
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
  }));
}

// ── On course ────────────────────────────────────────────────────────────────

export function toOnCourseView(
  oncourse: PublicOnCourseEntry[],
  races: Pick<RaceInfo, 'raceId' | 'classId' | 'raceType'>[],
  classNameMap: Record<string, string>
): OnCourseView {
  return legacyOnCourseView(oncourse, races, classNameMap);
}
