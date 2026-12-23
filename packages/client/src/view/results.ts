/**
 * The results table of the open race (CO L41, L50, L54, L57, L58, L68-L71,
 * L74, L81, L84-L89, L114, L116, L117).
 *
 * Results are a Standing, as delivered: for a single run the Phase's `phase`
 * standing; for a pair the `pair` standing once the second run names its
 * first, before that the second Phase's `phase` standing. Rows keep the
 * delivered order and rank; the client computes no rank and no order. Each
 * row's runs come from its Attempts as the store holds them, so a mark, a
 * retraction or a contradicted finish shows at once, and a half-correction
 * shows exactly what was delivered. A provisional or under-review result arrives on every
 * row and is deliberately not marked, as on the site before. Under an age category the list is
 * the category's own, as Canoe123 numbers it, its unranked competitors after the ranked ones.
 */
import type { Mark, Observed, ResultRow, RunCell, StatusBadgeState } from '@czechcanoe/rvp-design-system';
import type { Attempt, AttemptStatus, LivePhase, PublicEntry, PublicStanding, StandingEntry } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';
import type { ResultsPanelView } from '../shell/EventDetailView';
import type { I18n } from '../i18n';
import type { CategoryOptionView, ResultRowView, RunDetailView } from './types';
import { keepIdentity } from './keepIdentity';
import { phaseLabel } from './labels';
import { markOf, outcomeOf, runBlock } from './runDetail';

/** What the spectator chose for the table: category, search, favourites only. */
export type TableChoices = {
  catId: string | null;
  query: string;
  showOnlyFavorites: boolean;
  /** Club filter: only this club's boats; `null`/absent = all. */
  club?: string | null;
  /** Favourites by entry; absent = no stars. */
  isFavorite?: (entryId: string) => boolean;
};

const NOT_KNOWN: Observed<number> = { state: 'not-yet' };
const known = (value: number): Observed<number> => ({ state: 'known', value });

/** Finished: a run time or a finish mark, not a DNS and not a run still open. */
const NOT_DONE: ReadonlySet<AttemptStatus> = new Set(['not-started', 'at-start', 'on-course', 'left-without-finish', 'dns']);

/** The runs of a round: the open Phase and, for a linked pair, its first run. */
type Round = { open: LivePhase; first: LivePhase | null };

function roundOf(state: EventState, phaseId: string): Round | null {
  const open = state.phases.get(phaseId);
  if (!open) return null;
  const sibling = open.pair?.role === 'second' ? open.pair.siblingPhaseId : null;
  return { open, first: sibling !== null ? (state.phases.get(sibling) ?? null) : null };
}

/** The Attempts of each Phase, built once for each state of the store, in the order the store holds them. */
const attemptsByPhase = new WeakMap<ReadonlyMap<string, Attempt>, Map<string, Attempt[]>>();

export function attemptsOf(state: EventState, phaseId: string): readonly Attempt[] {
  let index = attemptsByPhase.get(state.attempts);
  if (!index) {
    index = new Map();
    for (const a of state.attempts.values()) {
      const held = index.get(a.phaseId);
      if (held) held.push(a);
      else index.set(a.phaseId, [a]);
    }
    attemptsByPhase.set(state.attempts, index);
  }
  return index.get(phaseId) ?? [];
}

export function entryOf(state: EventState, a: Attempt): PublicEntry | undefined {
  return a.entry.state === 'known' ? state.entries.get(a.entry.value.entryId) : undefined;
}

function categoryOf(e: PublicEntry | undefined): string | null {
  return e?.ageCategoryId.state === 'known' ? e.ageCategoryId.value : null;
}

/** The Standing of the round for one age category (`null` = the class). */
function standingOf(state: EventState, round: Round, catId: string | null): PublicStanding | undefined {
  const ofCat = [...state.standings.values()].filter((s) => s.ageCategoryId === catId);
  const id = round.open.phaseId;
  if (round.first) {
    const pair = ofCat.find((s) => s.scope.kind === 'pair' && s.scope.secondPhaseId === id);
    if (pair) return pair;
  }
  return ofCat.find((s) => s.scope.kind === 'phase' && s.scope.phaseId === id);
}

/**
 * Finished of total of a round, as today: the finishers of the open run
 * (for a pair its second run) of every boat on the round's runs, by
 * `Attempt.status`; with a category, of that category only.
 */
export function roundProgress(state: EventState, phaseId: string, catId: string | null): { done: number; total: number } | undefined {
  const round = roundOf(state, phaseId);
  if (!round) return undefined;
  const inCat = (a: Attempt) => catId === null || categoryOf(entryOf(state, a)) === catId;
  const open = attemptsOf(state, round.open.phaseId).filter(inCat);
  const all = [...open, ...(round.first ? attemptsOf(state, round.first.phaseId).filter(inCat) : [])];
  const boats = new Set(all.map((a) => (a.entry.state === 'known' ? `e:${a.entry.value.entryId}` : `b:${a.bib}`)));
  if (boats.size === 0) return undefined;
  const done = open.filter((a) => a.status.state === 'known' && !NOT_DONE.has(a.status.value)).length;
  return { done, total: boats.size };
}

function progressText(state: EventState, round: Round, catId: string | null, i18n: I18n): string {
  const role = round.open.pair?.role;
  const phase = role === 'second' ? i18n.t('run.afterSecond') : role === 'first' ? i18n.t('run.afterFirst') : phaseLabel(round.open, i18n);
  const counts = roundProgress(state, round.open.phaseId, catId);
  if (!counts) return phase;
  const count = i18n.t('results.progress.finished', { done: counts.done, total: counts.total });
  return phase ? `${phase} · ${count}` : count;
}

/** The status line's state from `Phase.status`, as today. */
function panelState(p: LivePhase): StatusBadgeState | undefined {
  if (p.status.state !== 'known') return undefined;
  switch (p.status.value) {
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

/** Penalty after a run time: only above 0, as today. */
const penaltyShown = (pen: number) => (pen > 0 ? pen : undefined);

function pairCell(a: Attempt | undefined, best: boolean): RunCell {
  const o = outcomeOf(a);
  const mark = markOf(o);
  if (mark) return { time: null, mark };
  if (o?.kind === 'duration') return { time: o.totalSeconds, penalty: penaltyShown(o.penaltySeconds), best };
  return { time: null };
}

function shownStatus(a: Attempt | undefined): AttemptStatus | null {
  return a && a.status.state === 'known' ? a.status.value : null;
}

type RowContext = {
  i18n: I18n;
  state: EventState;
  round: Round;
  byBib: Map<string, Attempt>;
  firstRuns: readonly Attempt[];
  isFavorite?: (entryId: string) => boolean;
  /** The standing of the round for an age category, found once for the rows that share it. */
  standingIn: (catId: string) => PublicStanding | undefined;
};

function firstRunOf(ctx: RowContext, se: StandingEntry): Attempt | undefined {
  return (
    ctx.firstRuns.find((a) => a.entry.state === 'known' && a.entry.value.entryId === se.entryId) ??
    ctx.firstRuns.find((a) => a.bib === se.bib)
  );
}

function detailRanks(ctx: RowContext, se: StandingEntry, cat: string | null): RunDetailView['ranks'] {
  if (cat === null) return [];
  const rank = standingOf(ctx.state, ctx.round, cat)?.entries.find((x) => x.entryId === se.entryId)?.rank ?? null;
  const categories = ctx.state.classes.get(ctx.round.open.classId)?.ageCategories;
  const label = (categories?.state === 'known' ? categories.value : []).find((c) => c.ageCategoryId === cat)?.name ?? cat;
  return [rank !== null ? { rank: known(rank), label } : { label }];
}

function toRow(ctx: RowContext, se: StandingEntry): ResultRowView {
  const { state, round } = ctx;
  const a = ctx.byBib.get(se.bib);
  const e = state.entries.get(se.entryId);
  const cat = categoryOf(e);
  const bib = a?.bib ?? se.bib;
  const o = outcomeOf(a);
  const pair = round.open.pair;

  let runs: RunCell[];
  let result: Observed<number>;
  let mark: Mark | undefined;
  let note: string | undefined;
  let detailRuns: RunDetailView['runs'];
  if (pair) {
    const counting = a?.countingRun.state === 'known' ? a.countingRun.value : null;
    const [run1, run2] = pair.role === 'first' ? [a, undefined] : [round.first ? firstRunOf(ctx, se) : undefined, a];
    runs = [pairCell(run1, counting === 1), pairCell(run2, counting === 2)];
    if (pair.role === 'first') result = o?.kind === 'duration' ? known(o.totalSeconds) : NOT_KNOWN;
    else result = a?.pairTotal.state === 'known' && a.pairTotal.value !== null ? known(a.pairTotal.value) : NOT_KNOWN;
    detailRuns = [runBlock(state, ctx.i18n.t('run.first'), run1, counting === 1), runBlock(state, ctx.i18n.t('run.second'), run2, counting === 2)];
  } else {
    mark = markOf(o) ?? (shownStatus(a) === 'non-ranked' ? 'NR' : undefined);
    note = o?.kind === 'no-result' && o.status === 'other' ? ctx.i18n.t('status.other') : undefined;
    const timed = o?.kind === 'duration' ? o : null;
    runs = o?.kind === 'no-result' ? [] : [{ time: timed?.runSeconds ?? null, penalty: timed ? penaltyShown(timed.penaltySeconds) : undefined }];
    result = timed ? known(timed.totalSeconds) : NOT_KNOWN;
    detailRuns = [runBlock(state, ctx.i18n.t('stage.run'), a, false)];
  }

  const rank = se.rank;
  const row: ResultRow = {
    id: `${round.open.phaseId}:${se.entryId}`,
    rank: rank !== null ? known(rank) : NOT_KNOWN,
    podium: rank !== null && rank >= 1 && rank <= 3 && !mark ? (rank as 1 | 2 | 3) : undefined,
    bib,
    name: e?.displayName.state === 'known' ? e.displayName.value : '—',
    categoryTag: cat ?? undefined,
    club: e?.club.state === 'known' ? e.club.value : undefined,
    favorite: ctx.isFavorite?.(se.entryId) ?? false,
    canFavorite: ctx.isFavorite !== undefined && /^\d+$/.test(bib),
    runs,
    result,
    diff: se.behindSeconds !== null ? known(se.behindSeconds) : undefined,
    mark,
    running: shownStatus(a) === 'on-course' || undefined,
    note,
  };
  return {
    row,
    bib: /^\d+$/.test(bib) ? Number(bib) : null,
    detail: { bib, ranks: detailRanks(ctx, se, cat), runs: detailRuns },
  };
}

/**
 * The rows as they were last built, by row id, with what each was built from. A row is built again
 * only when something it reads changed: its own boat's Attempts, its entry, the standing entry and
 * the category standing it ranks in, the phase and course of its runs, the class's categories, the
 * language and its star. A message about another class or phase changes none of those, so every
 * row of the open race comes back as the object it was, with nothing compared. When a row is
 * built again (a standing of this phase changed, say) it is compared with the old one alone and
 * the old object is kept if they are equal, so only the rows that differ are new.
 */
type Held = { from: readonly unknown[]; view: ResultRowView };
const builtRows = new Map<string, Held>();
const BUILT_ROWS_LIMIT = 20_000;

/** The phase of an Attempt and its course: what the gate grid of the run reads. */
function courseOf(state: EventState, a: Attempt | undefined): unknown[] {
  const phase = a ? state.phases.get(a.phaseId) : undefined;
  const courseId = phase?.courseId.state === 'known' ? phase.courseId.value : null;
  return [phase, courseId !== null ? state.courses.get(courseId) : undefined];
}

function rowOf(ctx: RowContext, se: StandingEntry): ResultRowView {
  const { state, round } = ctx;
  const a = ctx.byBib.get(se.bib);
  const e = state.entries.get(se.entryId);
  const first = round.open.pair?.role === 'second' && round.first ? firstRunOf(ctx, se) : undefined;
  const cat = categoryOf(e);
  const from = [
    a,
    e,
    first,
    se,
    round.open,
    round.first,
    ctx.i18n,
    ctx.isFavorite?.(se.entryId) ?? false,
    ctx.isFavorite !== undefined,
    state.classes.get(round.open.classId)?.ageCategories,
    cat === null ? undefined : ctx.standingIn(cat),
    ...courseOf(state, a),
    ...courseOf(state, first),
  ];
  const key = `${state.eventId}|${round.open.phaseId}:${se.entryId}`;
  const held = builtRows.get(key);
  if (held && held.from.length === from.length && held.from.every((x, i) => x === from[i])) return held.view;
  if (builtRows.size > BUILT_ROWS_LIMIT) builtRows.clear();
  const view = keepIdentity(held?.view, toRow(ctx, se));
  builtRows.set(key, { from, view });
  return view;
}

/** Search (name, club, bib) and favourites only, as today. */
export function matches(
  choices: TableChoices,
  entryId: string,
  fields: { name: string; club: string | null | undefined; bib: string },
): boolean {
  if (choices.showOnlyFavorites && !(choices.isFavorite?.(entryId) ?? false)) return false;
  if (choices.club && fields.club !== choices.club) return false;
  const q = choices.query.trim().toLowerCase();
  if (!q) return true;
  return fields.name.toLowerCase().includes(q) || (fields.club ?? '').toLowerCase().includes(q) || fields.bib.includes(q);
}

export type ResultsSelection = {
  results: ResultsPanelView;
  /** The age categories of the round's published category Standings: the class's listed ones by name in its order, unlisted ids after. */
  categories: CategoryOptionView[];
  /** The chosen category if the round has it; `null` = the class. */
  catId: string | null;
  /** Clubs present in the shown standing (after the category), sorted. */
  clubs: string[];
};

/** The clubs of some rows, distinct, sorted by Czech collation. */
export function clubsOf(clubs: Array<string | null | undefined>): string[] {
  return [...new Set(clubs.filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'cs'));
}

/**
 * The results of a round. Without `withRows` the rows are not built (the page shows another view)
 * and the list is empty: what is selected is that there is one, and the categories.
 */
export function selectResults(state: EventState, phaseId: string, choices: TableChoices, i18n: I18n, withRows = true): ResultsSelection {
  const round = roundOf(state, phaseId);
  if (!round) return { results: { kind: 'empty' }, categories: [], catId: null, clubs: [] };

  // The ids of the round's published category Standings; the class's name when it lists the id,
  // in its order, and the bare id after them otherwise.
  const id = round.open.phaseId;
  const published = new Set(
    [...state.standings.values()]
      .filter((s) => (s.scope.kind === 'phase' && s.scope.phaseId === id) || (s.scope.kind === 'pair' && s.scope.secondPhaseId === id))
      .flatMap((s) => (s.ageCategoryId === null ? [] : [s.ageCategoryId])),
  );
  const ageCategories = state.classes.get(round.open.classId)?.ageCategories;
  const listed = (ageCategories?.state === 'known' ? ageCategories.value : []).filter((c) => published.has(c.ageCategoryId));
  const categories = [
    ...listed.map((c) => ({ id: c.ageCategoryId, label: c.name })),
    ...[...published].filter((p) => !listed.some((c) => c.ageCategoryId === p)).sort().map((p) => ({ id: p, label: p })),
  ];
  const catId = categories.some((c) => c.id === choices.catId) ? choices.catId : null;

  const standing = standingOf(state, round, catId);
  if (!standing) return { results: catId ? { kind: 'emptyCategory' } : { kind: 'empty' }, categories, catId, clubs: [] };

  // Only that there is a list is asked for: the rows are for the results view alone.
  if (!withRows) {
    return {
      results: { kind: 'list', view: { rows: [], columns: round.open.pair ? 'pair' : 'single' }, state: panelState(round.open), progress: '', total: 0 },
      categories,
      catId,
      clubs: [],
    };
  }
  const ofCat = new Map<string, PublicStanding | undefined>();
  const ctx: RowContext = {
    i18n,
    state,
    round,
    byBib: new Map(attemptsOf(state, round.open.phaseId).map((a) => [a.bib, a])),
    firstRuns: round.first ? attemptsOf(state, round.first.phaseId) : [],
    isFavorite: choices.isFavorite,
    standingIn: (cat) => {
      if (!ofCat.has(cat)) ofCat.set(cat, standingOf(state, round, cat));
      return ofCat.get(cat);
    },
  };
  const all = standing.entries.map((se) => ({ se, view: rowOf(ctx, se) }));
  const rows = all
    .filter(({ se, view }) => matches(choices, se.entryId, { name: view.row.name, club: view.row.club, bib: String(view.row.bib) }))
    .map(({ view }) => view);

  return {
    results: {
      kind: 'list',
      view: { rows, columns: round.open.pair ? 'pair' : 'single' },
      state: panelState(round.open),
      progress: progressText(state, round, catId, i18n),
      total: all.length,
    },
    categories,
    catId,
    clubs: clubsOf(all.map(({ view }) => view.row.club)),
  };
}
