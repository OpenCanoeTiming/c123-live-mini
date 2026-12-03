/**
 * The programme of an event page (CO L42, L44, L45, L47): one block per
 * Phase `date`, one row per listed round with its scheduled start, its label
 * and its `Phase.status` by lookup, and the finished and total count of the
 * open race.
 */
import type { AttemptStatus } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';
import type { ScheduleDayView } from './types';
import { classLabel, longDayLabel, phaseStatusLook } from './labels';
import { eventDays, listedRounds, type Round } from './navigation';

/** "v cíli": a run time or a finish mark, not a DNS and not a run still open. */
const NOT_DONE: ReadonlySet<AttemptStatus> = new Set(['not-started', 'at-start', 'on-course', 'left-without-finish', 'dns']);

function startTime(round: Round): string {
  const start = round.phase.scheduledStart;
  if (start.state !== 'known') return '—';
  const d = new Date(start.value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function progress(state: EventState, phaseId: string): { done: number; total: number } | undefined {
  const attempts = [...state.attempts.values()].filter((a) => a.phaseId === phaseId);
  if (attempts.length === 0) return undefined;
  const done = attempts.filter((a) => a.status.state === 'known' && !NOT_DONE.has(a.status.value)).length;
  return { done, total: attempts.length };
}

export function racePath(eventId: string, phaseId: string): string {
  return `/events/${encodeURIComponent(eventId)}/race/${encodeURIComponent(phaseId)}`;
}

export function selectProgramme(state: EventState, open: string | null): ScheduleDayView[] {
  const eventId = state.eventId ?? '';
  const rounds = listedRounds(state);
  return eventDays(rounds).map((day) => ({
    label: longDayLabel(day),
    items: rounds
      .filter((r) => r.date === day)
      .map((r) => {
        const c = state.classes.get(r.classId);
        const current = r.phaseId === open;
        return {
          id: r.phaseId,
          time: startTime(r),
          title: c ? classLabel(c) : r.classId,
          subtitle: r.label,
          ...phaseStatusLook(r.phase.status),
          href: `#${racePath(eventId, r.phaseId)}`,
          current,
          progress: current ? progress(state, r.phaseId) : undefined,
        };
      }),
  }));
}
