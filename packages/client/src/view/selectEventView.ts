/**
 * The event page's view (the shell's `EventDetailViewModel`) from the store
 * and the transport's state: header, navigation, the open race, programme.
 * CO L66 (the indicator), L73, L111, L310, L312.
 *
 * The form of the address (`/#/events/<id>`, `/race/<id>`) is the old site's; only the ids are
 * new, so a saved link of the old line finds no event.
 *
 * The table area is `tableArea` below: the results and the start list of the
 * open race, the on-course panel and the favourites.
 */
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import type { I18n } from '../i18n';
import type { EventState } from '../store/eventStore';
import type { ConnectionState } from '../transport/handshake';
import type { EventDetailViewModel } from '../shell/EventDetailView';
import { isPerRaceView, type DataView } from '../utils/dataView';
import type { ConnectionStateView, EventHeaderView, EventStatusView } from './types';
import { sameOriginPath } from './imagePath';
import { classLabel, dateRangeLabel, shortDayLabel } from './labels';
import { classIds, eventDays, listedRounds, openPhase } from './navigation';
import { selectProgramme } from './programme';
import { selectResults, type TableChoices } from './results';
import { selectStartlist } from './startlist';
import { selectOnCourse } from './onCourse';
import type { RunningReceipts } from './runningTime';
import type { ViewMode } from '../components/ResultList';

/** The spectator's choices for the table of the open race. */
export type TableInput = TableChoices & { viewMode: ViewMode; expandedRows: Set<string> };

const NO_TABLE: TableInput = { catId: null, query: '', showOnlyFavorites: false, viewMode: 'simple', expandedRows: new Set() };

export type EventViewInput = {
  /** The event of the route. */
  eventId: string;
  /** The race of the address, the spectator's choice; `null` = none. */
  addressPhaseId: string | null;
  /** The race of the address did not exist when the page was first read: "race not found". */
  raceMissing?: boolean;
  state: EventState;
  connection: ConnectionState;
  dataView: DataView;
  onCourseOpen: boolean;
  /** Category, search, favourites only, view mode, expanded rows; none chosen when absent. */
  table?: TableInput;
  /** The receipts of the running values and `clock.now()` of the view; no rider is listed without them. */
  live?: { receipts: RunningReceipts; now: number };
  /** The event's favourites; no stars when absent. */
  favourites?: { isFavorite: (entryId: string) => boolean; count: number };
  /** The `status`, `receiving` and `imageUrl` of the event's calendar entry; `null` or absent = not known. */
  calendarEntry?: CalendarEntry | null;
  /**
   * What the page has not read yet (view/needs): `page` = the first view, which cannot be drawn
   * before it (the page's own loading state); `race` = the table of the open race, whose class or
   * Phase is read now (the race's loading state). Absent: nothing is missing.
   */
  loading?: 'page' | 'race';
  /** The language of the page and its texts. */
  i18n: I18n;
};

/** What the event page reads of its calendar entry (CONTRACTS §8.4): the state, `receiving` and the image. */
export type CalendarEntry = Pick<PublicEventSummary, 'status' | 'receiving' | 'imageUrl'>;

/**
 * The header badge from the calendar's `status`: live as running
 * ("Live"), upcoming as the start list, finished as "finished", official as
 * "official results". Not known: running, so that the badge shows the
 * connection state.
 */
const BADGE: Record<PublicEventSummary['status'], EventStatusView> = {
  live: 'running',
  upcoming: 'startlist',
  finished: 'finished',
  official: 'official',
};

function initials(title: string): string {
  const words = title.trim().split(/\s+/);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return title.trim().slice(0, 2).toUpperCase();
}

/**
 * Name; subtitle · venue when the details are known; the date range of the
 * Phases, else the details' dates (CONTRACTS §8.4).
 */
function header(state: EventState, calendarEntry: CalendarEntry | null, i18n: I18n): EventHeaderView | null {
  const event = state.event;
  if (!event) return null;
  const dates = [...state.phases.values()].map((p) => p.date).sort();
  const details = event.details.state === 'known' ? event.details.value : null;
  const span =
    dates.length > 0
      ? dateRangeLabel(dates[0]!, dates[dates.length - 1]!, i18n)
      : dateRangeLabel(details?.startDate ?? null, details?.endDate ?? null, i18n);
  const parts = [details?.subtitle, details?.venue, span].filter((p): p is string => Boolean(p));
  return {
    title: event.name,
    subtitle: parts.length > 0 ? parts.join(' · ') : undefined,
    initials: initials(event.name),
    imageUrl: sameOriginPath(calendarEntry?.imageUrl),
    status: calendarEntry === null ? 'running' : BADGE[calendarEntry.status],
  };
}

/** `clock.now()` at the last frame of the stream; `null` = none (the event is read, or not yet opened). */
export function frameTimeOf(connection: ConnectionState): number | null {
  return connection.status === 'live' || connection.status === 'stale' ? connection.lastFrameAt : null;
}

function connectionView(c: ConnectionState): ConnectionStateView {
  switch (c.status) {
    case 'live':
    case 'read':
      return 'connected';
    case 'stale':
      return 'reconnecting';
    case 'connecting':
      return 'connecting';
    default:
      return 'disconnected';
  }
}

/** Many or long class names get a row of their own on desktop (as today). */
function standalone(labels: string[]): boolean {
  return labels.length > 3 || labels.reduce((n, l) => n + l.length, 0) > 12;
}

type TableArea = Pick<
  EventDetailViewModel,
  'race' | 'results' | 'startlist' | 'categories' | 'resultClubs' | 'club' | 'viewMode' | 'expandedRows' | 'detailedLoading' | 'favorites'
> & { onCourse: Omit<EventDetailViewModel['onCourse'], 'isOpen'> };

/**
 * The on-course part of the table area. It is the only part that follows the Clock (`live.now`),
 * so the event page computes it apart from the rest, on each tick.
 */
export function onCourseArea(
  state: EventState | null,
  input: Pick<EventViewInput, 'live' | 'favourites' | 'connection' | 'calendarEntry' | 'i18n'> | undefined,
  receivedAt: number | null,
): TableArea['onCourse'] {
  const onCourse =
    state && input?.live && input.calendarEntry?.status === 'live' && input.calendarEntry.receiving
      ? selectOnCourse({ state, receipts: input.live.receipts, now: input.live.now, isFavorite: input.favourites?.isFavorite, i18n: input.i18n })
      : null;
  return onCourse
    ? {
        riders: onCourse.riders,
        ...(onCourse.phaseLabel ? { phaseLabel: onCourse.phaseLabel } : {}),
        asOf: onCourse.asOf,
        receivedAt,
        stale: input?.connection.status === 'stale',
        started: onCourse.started,
      }
    : { riders: [], receivedAt: null, stale: false, started: 0 };
}

/**
 * The table area: results, categories and start list of the open race from
 * the store, the on-course panel and the favourites. The run details come
 * with the race, so nothing is ever loading. When the
 * connection is stale the riders stay and the panel says since when (CO L66).
 * No rider is listed unless the event's calendar `status` is `live` and its
 * `receiving` is `true` (RULINGS R-31; CONTRACTS §8.4).
 */
function tableArea(
  state: EventState | null,
  open: string | null,
  table: TableInput,
  receivedAt: number | null,
  i18n: I18n,
  dataView: DataView,
  input?: Pick<EventViewInput, 'live' | 'favourites' | 'connection' | 'calendarEntry'>,
): { area: TableArea; catId: string | null } {
  // The rows are built for the results view and the start list for the start list; the other view
  // is only asked whether it has anything (the page opens a fresh race on the one that has).
  const selected = state && open !== null ? selectResults(state, open, table, i18n, dataView === 'results') : null;
  const hasList = selected?.results.kind === 'list';
  const wantsStartlist = dataView === 'startlist' || (dataView === 'results' && !hasList);
  const area: TableArea = {
    race: 'success',
    results: selected?.results.kind === 'list' ? { ...selected.results, receivedAt } : (selected?.results ?? { kind: 'empty' }),
    startlist: state && open !== null && wantsStartlist ? selectStartlist(state, open, table) : null,
    categories: selected?.categories ?? [],
    resultClubs: selected?.clubs ?? [],
    club: table.club ?? null,
    viewMode: table.viewMode,
    expandedRows: table.expandedRows,
    detailedLoading: new Set(),
    favorites: { showOnly: table.showOnlyFavorites, count: input?.favourites?.count ?? 0 },
    onCourse: onCourseArea(state, input && { ...input, i18n }, receivedAt),
  };
  return { area, catId: selected?.catId ?? null };
}

const EMPTY_NAV: EventDetailViewModel['nav'] = { days: [], classes: [], classesStandalone: false, rounds: [] };
const NO_SELECTION: EventDetailViewModel['selection'] = { day: null, classId: null, raceId: null, catId: null, raceClassId: null };

export function selectEventView(input: EventViewInput): EventDetailViewModel {
  const { eventId, state, connection, dataView, i18n } = input;
  const { t } = i18n;
  const chosen = input.table ?? NO_TABLE;
  const choices: TableInput = input.favourites ? { ...chosen, isFavorite: input.favourites.isFavorite } : chosen;
  const table = tableArea(null, null, choices, null, i18n, dataView).area;
  const base: EventDetailViewModel = {
    page: 'loading',
    error: null,
    header: null,
    live: connection.status !== 'read',
    connectionState: connectionView(connection),
    hasConnected: connection.status === 'live' || connection.status === 'stale',
    receivedAt: frameTimeOf(connection),
    nav: EMPTY_NAV,
    selection: NO_SELECTION,
    dataView,
    ...table,
    onCourse: { ...table.onCourse, isOpen: input.onCourseOpen },
    programme: [],
    noRaces: false,
  };

  const ofThisEvent = 'eventId' in connection && connection.eventId === eventId;
  if (ofThisEvent && connection.status === 'event-not-found') {
    return {
      ...base,
      page: 'error',
      error: { title: t('error.notFound.title'), description: t('error.notFound.description') },
    };
  }
  if (ofThisEvent && connection.status === 'unavailable') {
    // The first load went unanswered (the transport repeats it; the page returns when it succeeds).
    return {
      ...base,
      page: 'error',
      error: { title: t('error.loadEvent.title'), description: t('error.loadEvent.description') },
    };
  }
  const ready =
    ofThisEvent && (connection.status === 'live' || connection.status === 'stale' || connection.status === 'read') && state.eventId === eventId && state.event !== null;
  if (!ready) return base;
  if (input.raceMissing) {
    return { ...base, page: 'error', error: { title: t('error.notFound.title'), description: t('error.notFound.description') } };
  }

  if (input.loading === 'page') return base;

  const rounds = listedRounds(state, i18n);
  const open = openPhase(state, input.addressPhaseId);
  const openRound = rounds.find((r) => r.phaseId === open) ?? null;
  const days = eventDays(rounds);
  const day = openRound?.date ?? days[0] ?? null;
  const ofDay = rounds.filter((r) => r.date === day);
  const classes = classIds(state, ofDay).map((id) => {
    const c = state.classes.get(id);
    return { id, label: c ? classLabel(c) : id };
  });
  const classId = openRound?.classId ?? null;
  const roundsOfClass = ofDay.filter((r) => r.classId === classId);
  const { area, catId } = tableArea(state, open, choices, base.receivedAt, i18n, dataView, input);

  return {
    ...base,
    ...area,
    // The race is read now: its table is the race's loading state; the on-course panel is not part of it.
    ...(input.loading === 'race'
      ? { race: 'loading' as const, results: { kind: 'empty' as const }, startlist: null, categories: [], resultClubs: [] }
      : {}),
    onCourse: { ...area.onCourse, isOpen: input.onCourseOpen },
    page: 'ready',
    header: header(state, input.calendarEntry ?? null, i18n),
    nav: {
      days: days.length > 1 ? days.map((d) => ({ value: d, label: shortDayLabel(d, i18n) })) : [],
      classes: isPerRaceView(dataView) && classes.length > 1 ? classes : [],
      classesStandalone: standalone(classes.map((c) => c.label)),
      rounds:
        dataView === 'results' && roundsOfClass.length > 1
          ? roundsOfClass.map((r) => ({ value: r.phaseId, label: r.label }))
          : [],
    },
    selection: { day, classId, raceId: open, catId, raceClassId: classId },
    programme: selectProgramme(state, open, catId, i18n),
    noRaces: rounds.length === 0,
  };
}
