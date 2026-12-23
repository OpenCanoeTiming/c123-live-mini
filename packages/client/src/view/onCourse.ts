/**
 * The on-course view (CO L40, L62-L65, L67, L96, L308, L313-L317): the pushed set in its order, the first rider featured, the race
 * label of the first Attempt's Phase. A rider shows bib, competitor, club,
 * the judged gates as they arrive and the `running` value as delivered, with
 * the sum of its time and penalties as display arithmetic from one push
 * (RULINGS R-29). Whether a value accrues is read from `outcome.kind`; a
 * finish only from `status`. A finisher stays exactly as long as the set
 * lists it; `left-without-finish` is gone from the course, with no mark.
 * Riders not yet started are not listed, as today.
 */
import type { Attempt, AttemptStatus } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';
import type { I18n } from '../i18n';
import type { OnCourseRiderView } from './types';
import { classLabel, phaseLabel } from './labels';
import { entryOf } from './results';
import { gatesOf } from './runDetail';
import { onCourseAttempts } from './needs';
import { shownRunning, type RunningReceipts } from './runningTime';

export type OnCourseInput = {
  state: EventState;
  receipts: RunningReceipts;
  /** `clock.now()` of the view. */
  now: number;
  isFavorite?: (entryId: string) => boolean;
  i18n: I18n;
};

export type OnCourseSelection = {
  riders: OnCourseRiderView[];
  phaseLabel?: string;
  /** The set's `asOf` as delivered; `null` before any push. */
  asOf: string | null;
  /** Riders listed. */
  started: number;
};

/** Not on the water yet, or gone from it without a finish. */
const NOT_LISTED: ReadonlySet<AttemptStatus> = new Set(['not-started', 'at-start', 'left-without-finish']);

/** The mark of a finisher without a time; `other` is a text of the catalogue. */
const MARK: Partial<Record<AttemptStatus, string>> = {
  'non-ranked': 'NR',
  dns: 'DNS',
  dnf: 'DNF',
  dsq: 'DSQ',
  'dsq-r': 'DSQ-R',
  dqb: 'DQB',
  cap: 'CAP',
  ral: 'RAL',
};

const sum = (a: number, b: number) => Math.round((a + b) * 1000) / 1000;

function roundLabel(state: EventState, phaseId: string, i18n: I18n): string | undefined {
  const phase = state.phases.get(phaseId);
  if (!phase) return undefined;
  const c = state.classes.get(phase.classId);
  return [c ? classLabel(c) : phase.classId, phaseLabel(phase, i18n)].filter(Boolean).join(' · ');
}

function rider(input: OnCourseInput, a: Attempt, status: AttemptStatus): OnCourseRiderView {
  const { state, receipts, now } = input;
  const e = entryOf(state, a);
  const gates = gatesOf(state, a);
  const outcome = a.outcome.state === 'known' ? a.outcome.value : null;
  const onCourse = status === 'on-course';
  const base: OnCourseRiderView = {
    key: a.attemptId,
    bib: /^\d+$/.test(a.bib) ? Number(a.bib) : a.bib,
    name: e?.displayName.state === 'known' ? e.displayName.value : '—',
    club: e?.club.state === 'known' ? e.club.value : undefined,
    running: false,
    time: null,
    total: null,
    gates: Array.isArray(gates) ? gates : undefined,
    rank: a.placement.state === 'known' && a.placement.value.rank !== null ? a.placement.value.rank : undefined,
    favorite: e && input.isFavorite ? input.isFavorite(e.entryId) : undefined,
  };
  if (outcome?.kind === 'running') {
    const receipt = receipts.get(a.attemptId);
    return {
      ...base,
      running: onCourse,
      time: outcome.elapsedSeconds,
      penalty: outcome.penaltySeconds > 0 ? outcome.penaltySeconds : undefined,
      total: sum(outcome.elapsedSeconds, outcome.penaltySeconds),
      receivedAt: receipt?.receivedAt ?? null,
      shown: receipt ? shownRunning(receipt, onCourse, now) : undefined,
    };
  }
  if (outcome?.kind === 'duration') {
    return {
      ...base,
      time: outcome.runSeconds,
      penalty: outcome.penaltySeconds > 0 ? outcome.penaltySeconds : undefined,
      total: outcome.totalSeconds,
    };
  }
  return { ...base, mark: status === 'other' ? input.i18n.t('status.other') : MARK[status] };
}

/**
 * What the on-course view reads of the store, one value each: the set, the Attempts it lists and the
 * maps their names, race labels and gate grids come from. Equal twice over, the view is the same.
 */
export function onCourseInputs(state: EventState): unknown[] {
  return [state.onCourse, ...state.onCourse.attemptIds.map((id) => state.attempts.get(id)), state.entries, state.phases, state.classes, state.courses];
}

export function selectOnCourse(input: OnCourseInput): OnCourseSelection {
  const { state } = input;
  const listed = onCourseAttempts(state).filter((a) => a.status.state === 'known' && !NOT_LISTED.has(a.status.value));
  if (listed.length === 0) return { riders: [], asOf: state.onCourse.asOf, started: 0 };

  const first = listed[0]!;
  const riders = listed.map((a, i) => {
    const r = rider(input, a, (a.status as { value: AttemptStatus }).value);
    const tag = a.phaseId !== first.phaseId ? roundLabel(state, a.phaseId, input.i18n) : undefined;
    return { ...r, featured: i === 0, ...(tag ? { tag } : {}) };
  });
  const label = roundLabel(state, first.phaseId, input.i18n);
  return { riders, ...(label ? { phaseLabel: label } : {}), asOf: state.onCourse.asOf, started: riders.length };
}
