/**
 * The programme of an event page (CO L42, L44, L45, L47): one block per
 * Phase `date`, one row per listed round with its scheduled start, its label
 * and its `Phase.status` by lookup, and the finished and total count of the
 * open race.
 */
import type { LivePhase } from '@opencanoetiming/c123-contract';
import type { I18n } from '../i18n';
import type { EventState } from '../store/eventStore';
import type { ScheduleDayView } from './types';
import { classLabel, longDayLabel, phaseStatusLook, runLabel } from './labels';
import { listedRounds, type Round } from './navigation';
import { roundProgress } from './results';

function startTime(phase: LivePhase): string {
  const start = phase.scheduledStart;
  if (start.state !== 'known') return '—';
  const d = new Date(start.value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function racePath(eventId: string, phaseId: string): string {
  return `/events/${encodeURIComponent(eventId)}/race/${encodeURIComponent(phaseId)}`;
}

/** A run of a round has its own programme row; the first run of a linked pair is no round of its own. */
type Run = { phase: LivePhase; round: Round; label: string; i: number };

const orderOf = (p: LivePhase): number => (p.programmeOrder.state === 'known' ? p.programmeOrder.value : Number.POSITIVE_INFINITY);

function runsOfRound(state: EventState, r: Round, i18n: I18n): Run[] {
  const sib = r.phase.pair?.role === 'second' ? r.phase.pair.siblingPhaseId : null;
  const first = sib !== null ? state.phases.get(sib) : undefined;
  const own: Run = { phase: r.phase, round: r, label: first ? runLabel(r.phase, i18n) : r.label, i: 0 };
  return first ? [{ phase: first, round: r, label: runLabel(first, i18n), i: 0 }, own] : [own];
}

/** The open race carries its progress (`roundProgress`), only without a category, as today. */
export function selectProgramme(state: EventState, open: string | null, catId: string | null, i18n: I18n): ScheduleDayView[] {
  const eventId = state.eventId ?? '';
  const runs = listedRounds(state, i18n).flatMap((r) => runsOfRound(state, r, i18n)).map((run, i) => ({ ...run, i }));
  const days = [...new Set(runs.map((x) => x.phase.date))].sort();
  return days.map((day) => ({
    label: longDayLabel(day, i18n),
    items: runs
      .filter((x) => x.phase.date === day)
      .sort((a, b) => orderOf(a.phase) - orderOf(b.phase) || a.i - b.i)
      .map(({ phase, round: r, label }) => {
        const c = state.classes.get(r.classId);
        const current = r.phaseId === open && phase.phaseId === r.phaseId;
        return {
          id: phase.phaseId,
          time: startTime(phase),
          title: c ? classLabel(c) : r.classId,
          subtitle: label,
          ...phaseStatusLook(phase.status, i18n),
          href: `#${racePath(eventId, r.phaseId)}`,
          current,
          progress: current && catId === null ? roundProgress(state, r.phaseId, null) : undefined,
        };
      }),
  }));
}
