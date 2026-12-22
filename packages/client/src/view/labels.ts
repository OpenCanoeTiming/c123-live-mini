/**
 * Client-side lookups of the tokens the wire carries (CO L45, L321;
 * CONTRACTS §1.3, §2.4, §3.1): round labels from a Phase's structural fields,
 * the look of a `Phase.status`, day labels. No natural-language domain text
 * is expected on the wire, and no id is ever read for a label.
 */
import type { StatusBadgeState } from '@czechcanoe/rvp-design-system';
import type { Class, LivePhase, Observed, Stage } from '@opencanoetiming/c123-contract';
import type { I18n, MessageKey } from '../i18n';
import { monthName, weekdayName } from '../i18n/dates';

const STAGE: Record<Stage, MessageKey> = {
  run: 'stage.run',
  'time-trial': 'stage.time-trial',
  heats: 'stage.heats',
  'quarter-final': 'stage.quarter-final',
  'semi-final': 'stage.semi-final',
  final: 'stage.final',
  'super-final': 'stage.super-final',
  classification: 'stage.classification',
};

/** The two runs of a pair shown as one round, by `combination`. */
const PAIR_ROUND: Record<'best' | 'sum', MessageKey> = { best: 'round.best', sum: 'round.sum' };

/**
 * The label of a Phase: its organiser-authored `title` when known, else from
 * `pair` (role, and the round of both runs once the second names its first),
 * `stage`, `heats` and `kind`. An unknown token still gets a label.
 */
export function phaseLabel(phase: LivePhase, { t }: I18n): string {
  if (phase.title.state === 'known' && phase.title.value.trim() !== '') return phase.title.value;
  if (phase.kind === 'classification') return t(STAGE.classification);
  const { pair } = phase;
  if (pair) {
    if (pair.role === 'first') return t('run.first');
    return pair.siblingPhaseId !== null ? t(PAIR_ROUND[pair.combination] ?? PAIR_ROUND.best) : t('run.second');
  }
  if (phase.heats && phase.stage === 'run') return t(STAGE.heats);
  return t(STAGE[phase.stage] ?? STAGE.run);
}

/** The label of one run of a linked pair on its own programme row: its title, else "1. jízda" / "2. jízda". */
export function runLabel(phase: LivePhase, i18n: I18n): string {
  if (!phase.pair || phase.pair.role === 'first') return phaseLabel(phase, i18n);
  return phaseLabel({ ...phase, pair: { ...phase.pair, siblingPhaseId: null } }, i18n);
}

/** A class tab: the organiser's class name when known, else its code. */
export function classLabel(c: Class): string {
  return c.name.state === 'known' && c.name.value.trim() !== '' ? c.name.value : c.code;
}

/** How the programme shows a `Phase.status`, as the site showed it before. */
export type PhaseStatusLook = { running?: true; state?: StatusBadgeState; stateLabel?: string };

const STATUS_LOOK: Record<string, PhaseStatusLook | { state: StatusBadgeState; stateLabelKey: MessageKey }> = {
  scheduled: {},
  running: { running: true },
  unofficial: { state: 'provisional' },
  official: { state: 'official' },
  paused: { state: 'unknown', stateLabelKey: 'status.paused' },
  revised: { state: 'unknown', stateLabelKey: 'status.revised' },
  protested: { state: 'unknown', stateLabelKey: 'status.protested' },
  postponed: { state: 'unknown', stateLabelKey: 'status.postponed' },
  cancelled: { state: 'unknown', stateLabelKey: 'status.cancelled' },
  other: { state: 'unknown', stateLabelKey: 'status.other' },
};

/** The look of a `Phase.status`; none unless it is known and in the closed set. */
export function phaseStatusLook(status: Observed<string>, { t }: I18n): PhaseStatusLook {
  if (status.state !== 'known') return {};
  if (!Object.prototype.hasOwnProperty.call(STATUS_LOOK, status.value)) return {};
  const look = STATUS_LOOK[status.value]!;
  if (!('stateLabelKey' in look)) return look;
  return { state: look.state, stateLabel: t(look.stateLabelKey) };
}

function calendarDay(date: string): { weekday: number; day: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const weekday = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return { weekday, day: Number(m[3]), month: Number(m[2]) };
}

/** "So 19.9." from a `Phase.date`, for the day switch. */
export function shortDayLabel(date: string, { lang, t }: I18n): string {
  const d = calendarDay(date);
  return d ? t('date.shortDay', { weekday: weekdayName(lang, d.weekday, 'short'), day: d.day, month: d.month }) : date;
}

/** "Sobota 19.9." from a `Phase.date`, for a programme heading. */
export function longDayLabel(date: string, { lang, t }: I18n): string {
  const d = calendarDay(date);
  return d ? t('date.shortDay', { weekday: weekdayName(lang, d.weekday, 'long'), day: d.day, month: d.month }) : date;
}

function longDate(date: string, withYear: boolean, { lang, t }: I18n): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const day = Number(m[3]);
  const month = monthName(lang, Number(m[2]));
  return withYear ? t('date.dayMonthYear', { day, month, year: m[1]! }) : t('date.dayMonth', { day, month });
}

/** "19. září 2026" or "19. září – 20. září 2026"; `null` without a start. */
export function dateRangeLabel(start: string | null, end: string | null, i18n: I18n): string | null {
  if (!start) return null;
  const first = longDate(start, true, i18n);
  if (!first) return null;
  if (!end || end === start) return first;
  const last = longDate(end, true, i18n);
  return last ? i18n.t('date.range', { start: longDate(start, false, i18n)!, end: last }) : first;
}
