/**
 * The programme of an event page (CO L42, L44, L45, L47): one block per
 * Phase `date`, one row per listed round with its scheduled start, its label
 * and its `Phase.status` by lookup, and the finished and total count of the
 * open race.
 */
import type { EventState } from '../store/eventStore';
import type { ScheduleDayView } from './types';
import { classLabel, longDayLabel, phaseStatusLook } from './labels';
import { eventDays, listedRounds, type Round } from './navigation';
import { roundProgress } from './results';

function startTime(round: Round): string {
  const start = round.phase.scheduledStart;
  if (start.state !== 'known') return '—';
  const d = new Date(start.value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function racePath(eventId: string, phaseId: string): string {
  return `/events/${encodeURIComponent(eventId)}/race/${encodeURIComponent(phaseId)}`;
}

/** The open race carries its progress (`roundProgress`), only without a category, as today. */
export function selectProgramme(state: EventState, open: string | null, catId: string | null = null): ScheduleDayView[] {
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
          progress: current && catId === null ? roundProgress(state, r.phaseId, null) : undefined,
        };
      }),
  }));
}
