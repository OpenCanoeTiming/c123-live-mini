/**
 * The event page's view (the shell's `EventDetailViewModel`) from the store
 * and the transport's state: header, navigation, the open race, programme.
 * CO L66 (the indicator), L73, L111, L310, L312; #277 choices 2, 3, 12, 15.
 *
 * The table area is `tableArea` below: a placeholder until results and the
 * start list (#294) and on course (#296) fill it.
 */
import type { EventState } from '../store/eventStore';
import type { ConnectionState } from '../transport/handshake';
import type { EventDetailViewModel } from '../shell/EventDetailView';
import { isPerRaceView, type DataView } from '../utils/dataView';
import type { ConnectionStateView, EventHeaderView } from './types';
import { classLabel, dateRangeLabel, shortDayLabel } from './labels';
import { classIds, eventDays, listedRounds, openPhase } from './navigation';
import { selectProgramme } from './programme';

export type EventViewInput = {
  /** The event of the route. */
  eventId: string;
  /** The race of the address, the spectator's choice; `null` = none. */
  addressPhaseId: string | null;
  state: EventState;
  connection: ConnectionState;
  dataView: DataView;
  onCourseOpen: boolean;
};

function initials(title: string): string {
  const words = title.trim().split(/\s+/);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return title.trim().slice(0, 2).toUpperCase();
}

/** Name; subtitle · venue when the details are known; the date range of the Phases (#277 choice 2). */
function header(state: EventState): EventHeaderView | null {
  const event = state.event;
  if (!event) return null;
  const dates = [...state.phases.values()].map((p) => p.date).sort();
  const details = event.details.state === 'known' ? event.details.value : null;
  const parts = [
    details?.subtitle,
    details?.venue,
    dateRangeLabel(dates[0] ?? null, dates[dates.length - 1] ?? null),
  ].filter((p): p is string => Boolean(p));
  return {
    title: event.name,
    subtitle: parts.length > 0 ? parts.join(' · ') : undefined,
    initials: initials(event.name),
    imageUrl: null,
    status: 'running',
  };
}

function connectionView(c: ConnectionState): ConnectionStateView {
  switch (c.status) {
    case 'live':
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

/** The table area: a placeholder until #294 (results, start list) and #296 (on course). */
function tableArea(): Pick<
  EventDetailViewModel,
  'race' | 'results' | 'startlist' | 'categories' | 'viewMode' | 'expandedRows' | 'detailedLoading' | 'favorites'
> & { onCourse: Omit<EventDetailViewModel['onCourse'], 'isOpen'> } {
  return {
    race: 'success',
    results: { kind: 'empty' },
    startlist: null,
    categories: [],
    viewMode: 'simple',
    expandedRows: new Set(),
    detailedLoading: new Set(),
    favorites: { showOnly: false, count: 0 },
    onCourse: { riders: [], receivedAt: null, stale: false, started: 0 },
  };
}

const EMPTY_NAV: EventDetailViewModel['nav'] = { days: [], classes: [], classesStandalone: false, rounds: [] };
const NO_SELECTION: EventDetailViewModel['selection'] = { day: null, classId: null, raceId: null, catId: null, raceClassId: null };

export function selectEventView(input: EventViewInput): EventDetailViewModel {
  const { eventId, state, connection, dataView } = input;
  const table = tableArea();
  const base: EventDetailViewModel = {
    page: 'loading',
    error: null,
    header: null,
    live: true,
    connectionState: connectionView(connection),
    hasConnected: connection.status === 'live' || connection.status === 'stale',
    receivedAt: connection.status === 'live' || connection.status === 'stale' ? connection.lastFrameAt : null,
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
      error: { title: 'Závod nenalezen', description: 'Požadovaný závod nebyl nalezen.' },
    };
  }
  const ready =
    ofThisEvent && (connection.status === 'live' || connection.status === 'stale') && state.eventId === eventId && state.event !== null;
  if (!ready) return base;

  const rounds = listedRounds(state);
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

  return {
    ...base,
    page: 'ready',
    header: header(state),
    nav: {
      days: days.length > 1 ? days.map((d) => ({ value: d, label: shortDayLabel(d) })) : [],
      classes: isPerRaceView(dataView) && classes.length > 1 ? classes : [],
      classesStandalone: standalone(classes.map((c) => c.label)),
      rounds:
        dataView === 'results' && roundsOfClass.length > 1
          ? roundsOfClass.map((r) => ({ value: r.phaseId, label: r.label }))
          : [],
    },
    selection: { day, classId, raceId: open, catId: null, raceClassId: classId },
    programme: selectProgramme(state, open),
    noRaces: rounds.length === 0,
  };
}
