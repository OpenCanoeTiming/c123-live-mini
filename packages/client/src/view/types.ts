/**
 * View types: what the components draw. Rows, columns, labels and flags, already
 * formatted or formattable without knowing the wire. The components take only
 * these (and DS props); the mapping from the data source lives elsewhere
 * (today legacy/toView.ts). CO L38: the components own only presentation.
 */
import type {
  BadgeVariant,
  GateGridGate,
  ProgramDay,
  ResultRow,
  RunDetailProps,
} from '@czechcanoe/rvp-design-system';
import type { ShownRunning } from './runningTime';

// ── Event list ───────────────────────────────────────────────────────────────

/** Badge of an event card: a running event gets the live mark, the others a plain badge. */
export type EventCardStateView =
  | { live: true; label: string }
  | { live: false; label: string; variant: BadgeVariant };

export interface EventCardView {
  id: string;
  /** Link of the event's detail route. */
  href: string;
  title: string;
  subtitle: string | null;
  location: string | null;
  /** Formatted date or date range; `null` = none. */
  dateLabel: string | null;
  imageUrl: string | null;
  state: EventCardStateView;
}

// ── Event header ─────────────────────────────────────────────────────────────

/** Lifecycle of an event as the header badge reads it. */
export type EventStatusView = 'startlist' | 'running' | 'finished' | 'official';

/** State of the live connection as the header and the on-course panel read it. */
export type ConnectionStateView = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface EventHeaderView {
  title: string;
  /** Subtitle · place · discipline · dates; `undefined` = none. */
  subtitle?: string;
  /** Logo fallback. */
  initials: string;
  imageUrl: string | null;
  status: EventStatusView;
}

// ── Category filter ──────────────────────────────────────────────────────────

export interface CategoryOptionView {
  id: string;
  label: string;
}

// ── Results ──────────────────────────────────────────────────────────────────

/** The `RunDetail` of an expanded row. */
export type RunDetailView = Pick<RunDetailProps, 'bib' | 'ranks' | 'runs'>;

export interface ResultRowView {
  row: ResultRow;
  /** Favourites are keyed by bib; `null` = no star. */
  bib: number | null;
  detail: RunDetailView;
}

export interface ResultsView {
  /** Rows in display order. */
  rows: ResultRowView[];
  /** One run column, or the two runs of a best-run race. */
  columns: 'single' | 'pair';
}

// ── Start list ───────────────────────────────────────────────────────────────

/** Which Start column the table shows: none, one time per row, or both runs stacked (BR). */
export type StartColumnView = 'none' | 'single' | 'pair';

export interface StartlistRowView {
  /** Stable, distinct row key. */
  id: string;
  /** Start order, or the row number when the order is missing. */
  order: number;
  bib: number | null;
  name: string;
  club: string | null;
  /** Category tag after the name. */
  categoryTag: string | null;
  /** Favourite state; `undefined` = no star. */
  favorite?: boolean;
  /** Formatted start times: one per row, or run 1 and run 2 of a merged BR start list. */
  starts: string[];
  /**
   * Birth data as served (CO L322): a date, a year, or `null`. Carried, not drawn: today's
   * table shows no birth data and #277 choice 10 adds it nowhere new.
   */
  birth?: string | null;
}

export interface StartlistView {
  rows: StartlistRowView[];
  start: StartColumnView;
}

// ── Schedule ─────────────────────────────────────────────────────────────────

/** One day of the programme, as the DS ProgramList draws it. */
export type ScheduleDayView = ProgramDay;

// ── On course ────────────────────────────────────────────────────────────────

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
  /** The client's own receipt of the running value (`clock.now()`); the time ticks from it. */
  receivedAt?: number | null;
  /** The running time at the moment of the view: ticking, frozen, stale (view/runningTime). */
  shown?: ShownRunning;
  /** The first rider of the set. */
  featured?: boolean;
  /** The result mark of a finisher, as its `status` carries it. */
  mark?: string;
  favorite?: boolean;
}

export interface OnCourseView {
  riders: OnCourseRiderView[];
  /** "K1 muži · 2. jízda" when every rider is in one race. */
  phaseLabel?: string;
}
