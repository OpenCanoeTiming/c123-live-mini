/**
 * Client-side lookups of the tokens the wire carries (CO L45, L321;
 * CONTRACTS §1.3, §2.4, §3.1): round labels from a Phase's structural fields,
 * the look of a `Phase.status`, day labels. No natural-language domain text
 * is expected on the wire, and no id is ever read for a label.
 */
import type { StatusBadgeState } from '@czechcanoe/rvp-design-system';
import type { Class, LivePhase, Observed, Stage } from '@opencanoetiming/c123-contract';

const STAGE: Record<Stage, string> = {
  run: 'Jízda',
  'time-trial': 'Časovka',
  heats: 'Rozjížďky',
  'quarter-final': 'Čtvrtfinále',
  'semi-final': 'Semifinále',
  final: 'Finále',
  'super-final': 'Superfinále',
  classification: 'Celkové pořadí',
};

/** The two runs of a pair shown as one round, by `combination`. */
const PAIR_ROUND: Record<'best' | 'sum', string> = { best: 'Závod', sum: 'Součet jízd' };

/**
 * The label of a Phase: its organiser-authored `title` when known, else from
 * `pair` (role, and the round of both runs once the second names its first),
 * `stage`, `heats` and `kind`. An unknown token still gets a label.
 */
export function phaseLabel(phase: LivePhase): string {
  if (phase.title.state === 'known' && phase.title.value.trim() !== '') return phase.title.value;
  if (phase.kind === 'classification') return STAGE.classification;
  const { pair } = phase;
  if (pair) {
    if (pair.role === 'first') return '1. jízda';
    return pair.siblingPhaseId !== null ? (PAIR_ROUND[pair.combination] ?? PAIR_ROUND.best) : '2. jízda';
  }
  if (phase.heats && phase.stage === 'run') return STAGE.heats;
  return STAGE[phase.stage] ?? STAGE.run;
}

/** The label of one run of a linked pair on its own programme row: its title, else "1. jízda" / "2. jízda". */
export function runLabel(phase: LivePhase): string {
  if (!phase.pair || phase.pair.role === 'first') return phaseLabel(phase);
  return phaseLabel({ ...phase, pair: { ...phase.pair, siblingPhaseId: null } });
}

/** A class tab: the organiser's class name when known, else its code. */
export function classLabel(c: Class): string {
  return c.name.state === 'known' && c.name.value.trim() !== '' ? c.name.value : c.code;
}

/** How the programme shows a `Phase.status` (#277: today's looks). */
export type PhaseStatusLook = { running?: true; state?: StatusBadgeState; stateLabel?: string };

const STATUS_LOOK: Record<string, PhaseStatusLook> = {
  scheduled: {},
  running: { running: true },
  unofficial: { state: 'provisional' },
  official: { state: 'official' },
  paused: { state: 'unknown', stateLabel: 'Přerušeno' },
  revised: { state: 'unknown', stateLabel: 'Revidováno' },
  protested: { state: 'unknown', stateLabel: 'Protest' },
  postponed: { state: 'unknown', stateLabel: 'Odloženo' },
  cancelled: { state: 'unknown', stateLabel: 'Zrušeno' },
  other: { state: 'unknown', stateLabel: 'Jiný stav' },
};

/** The look of a `Phase.status`; none unless it is known and in the closed set. */
export function phaseStatusLook(status: Observed<string>): PhaseStatusLook {
  if (status.state !== 'known') return {};
  return Object.prototype.hasOwnProperty.call(STATUS_LOOK, status.value) ? STATUS_LOOK[status.value]! : {};
}

const SHORT_DAYS = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];
const LONG_DAYS = ['Neděle', 'Pondělí', 'Úterý', 'Středa', 'Čtvrtek', 'Pátek', 'Sobota'];

function calendarDay(date: string): { weekday: number; day: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const weekday = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return { weekday, day: Number(m[3]), month: Number(m[2]) };
}

/** "So 19.9." from a `Phase.date`, for the day switch. */
export function shortDayLabel(date: string): string {
  const d = calendarDay(date);
  return d ? `${SHORT_DAYS[d.weekday]} ${d.day}.${d.month}.` : date;
}

/** "Sobota 19.9." from a `Phase.date`, for a programme heading. */
export function longDayLabel(date: string): string {
  const d = calendarDay(date);
  return d ? `${LONG_DAYS[d.weekday]} ${d.day}.${d.month}.` : date;
}

const MONTHS = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];

function longDate(date: string, withYear: boolean): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const text = `${Number(m[3])}. ${MONTHS[Number(m[2]) - 1]}`;
  return withYear ? `${text} ${m[1]}` : text;
}

/** "19. září 2026" or "19. září – 20. září 2026"; `null` without a start. */
export function dateRangeLabel(start: string | null, end: string | null): string | null {
  if (!start) return null;
  const first = longDate(start, true);
  if (!first) return null;
  if (!end || end === start) return first;
  const last = longDate(end, true);
  return last ? `${longDate(start, false)} – ${last}` : first;
}
