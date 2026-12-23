/**
 * A busy event for tier-3 load tests: many classes with two runs each, a big class open, three
 * riders on course. Test support only; the shape is the one of an open slalom day, the numbers
 * are round.
 */
import type { LivePhase, PublicStreamMessage } from '@opencanoetiming/c123-contract';
import type { HydrationBodies } from '../store/eventStore';
import { AT, attempt, entry, event, known, klass, phase, standing } from './builders';

export const BUSY_EVENT_ID = 'evt_busy';
export const OPEN_PHASE = 'C00_R2';
export const RIDERS_ON_COURSE = ['3', '4', '5'];

type Options = { classes?: number; riders?: number };

/** The same event as the data the public reads are made of (test/publicServer). */
export function busyData({ classes = 10, riders = 80 }: Options = {}) {
  const h = busyHydration({ classes, riders });
  return {
    classes: h.event.classes,
    phases: h.event.phases,
    entries: h.entries.flatMap((b) => b.entries),
    attempts: h.attempts.flatMap((b) => b.attempts),
    standings: h.standings.flatMap((b) => b.standings),
    onCourse: h.onCourse!.attempts,
  };
}

export function busyHydration({ classes = 10, riders = 80 }: Options = {}): HydrationBodies {
  const classList = [];
  const phases = [];
  const entries = [];
  const attempts = [];
  const standings = [];
  for (let c = 0; c < classes; c += 1) {
    const classId = `C${String(c).padStart(2, '0')}`;
    classList.push({ ...klass(classId), eventId: BUSY_EVENT_ID });
    for (const run of [1, 2]) {
      const phaseId = `${classId}_R${run}`;
      // The two runs are a linked pair, best of two, as the two-run races of a slalom day are.
      const pair = run === 1 ? { role: 'first', siblingPhaseId: `${classId}_R2`, combination: 'best' } : { role: 'second', siblingPhaseId: `${classId}_R1`, combination: 'best' };
      phases.push(phase(phaseId, { classId, pair: pair as LivePhase['pair'], status: known('running'), programmeOrder: known(c * 2 + run) }));
      const ids: string[] = [];
      for (let i = 1; i <= riders; i += 1) {
        const bib = String(c * 1000 + i);
        const entryId = `e${bib}`;
        ids.push(entryId);
        if (run === 1) entries.push(entry(entryId, { classId, displayName: known(`Rider ${bib}`) }));
        const waiting = phaseId === OPEN_PHASE && RIDERS_ON_COURSE.includes(String(i));
        attempts.push(
          attempt(phaseId, bib, {
            run: known(run),
            status: known(waiting ? 'on-course' : 'finished'),
            outcome: known(
              waiting
                ? { kind: 'running', elapsedSeconds: 20, penaltySeconds: 0 }
                : { kind: 'duration', runSeconds: 90 + i, penaltySeconds: 0, totalSeconds: 90 + i },
            ),
          }),
        );
      }
      standings.push({ ...standing(`${phaseId}:phase`, phaseId, ids), classId });
    }
  }
  const onCourse = attempts.filter((a) => a.phaseId === OPEN_PHASE && a.status.state === 'known' && a.status.value === 'on-course');
  return {
    event: {
      asOfSeq: 100,
      event: event(BUSY_EVENT_ID),
      classes: classList,
      phases,
      courses: [],
    } as unknown as HydrationBodies['event'],
    entries: [{ asOfSeq: 100, entries } as unknown as HydrationBodies['entries'][number]],
    standings: [{ asOfSeq: 100, standings } as unknown as HydrationBodies['standings'][number]],
    attempts: [{ asOfSeq: 100, attempts } as unknown as HydrationBodies['attempts'][number]],
    onCourse: { asOfSeq: 100, attempts: onCourse, featuredByUpstream: null, asOf: AT } as unknown as NonNullable<HydrationBodies['onCourse']>,
  };
}

/** The frames of a stretch of the race: each on-course rider's running time, now and then the set. */
export function runningFrames(count: number, firstSeq = 101): PublicStreamMessage[] {
  const frames: PublicStreamMessage[] = [];
  for (let n = 0; n < count; n += 1) {
    const bib = RIDERS_ON_COURSE[n % RIDERS_ON_COURSE.length]!;
    const seq = firstSeq + n;
    frames.push({
      type: 'attempt.updated',
      seq,
      attemptId: `${OPEN_PHASE}:${bib}`,
      fields: { outcome: known({ kind: 'running', elapsedSeconds: 20 + n / 3, penaltySeconds: 0 }) },
    } as unknown as PublicStreamMessage);
  }
  return frames;
}

