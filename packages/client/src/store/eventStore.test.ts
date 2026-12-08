/**
 * @vitest-environment node
 *
 * Tier 3 (TEST-ARCHITECTURE §3.3, §4): the client store driven by synthetic
 * fixtures through the harness on a test Clock. Delta application per
 * CONTRACTS §1.6 and §8.4.
 */
import { describe, expect, it } from 'vitest';
import { createHarness } from '../fixture/harness';
import {
  attempt,
  course,
  entry,
  EVENT_ID,
  fixture,
  klass,
  known,
  notApplicable,
  notYet,
  phase,
  reads,
  standing,
} from '../test/builders';

function play(f: Record<string, unknown>) {
  const h = createHarness(f);
  h.runAll();
  return h.store.getState();
}

const gates = known([
  { number: 1, penalty: 0 },
  { number: 2, penalty: 2 },
]);

describe('hydration', () => {
  it('holds every read body of the event', () => {
    const s = play(
      fixture(
        reads({
          phases: [phase('R1')],
          courses: [course()],
          entries: [entry('e1')],
          attempts: [attempt('R1', '1')],
          standings: [standing('S1', 'R1', ['e1'])],
          onCourse: { attempts: [attempt('R1', '1')], featuredByUpstream: null, asOf: '2026-09-19T09:00:00.000Z' },
        }),
      ),
    );
    expect(s.event?.eventId).toBe('evt_test');
    expect([...s.classes.keys()]).toEqual(['K1M']);
    expect([...s.phases.keys()]).toEqual(['R1']);
    expect([...s.courses.keys()]).toEqual(['1']);
    expect([...s.entries.keys()]).toEqual(['e1']);
    expect([...s.attempts.keys()]).toEqual(['R1:1']);
    expect([...s.standings.keys()]).toEqual(['S1']);
    expect(s.onCourse).toEqual({ attemptIds: ['R1:1'], featuredByUpstream: null, asOf: '2026-09-19T09:00:00.000Z' });
  });
});

describe('seq', () => {
  /** Hydrates directly, with the attempts bodies read later than the rest (asOfSeq 104 against 100). */
  function hydratedWithLaterAttempts(attempts: ReturnType<typeof attempt>[]) {
    const h = createHarness(fixture(reads({ asOfSeq: 100, attempts })));
    h.store.hydrate(EVENT_ID, { ...h.hydration, attempts: h.hydration.attempts.map((b) => ({ ...b, asOfSeq: 104 })) });
    return h.store;
  }

  it('discards a message at or below the smallest asOfSeq', () => {
    const store = hydratedWithLaterAttempts([attempt('R1', '1', { status: known('finished') })]);
    store.apply(EVENT_ID, { seq: 99, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('on-course') } });
    store.apply(EVENT_ID, { seq: 100, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('at-start') } });
    expect(store.getState().attempts.get('R1:1')?.status).toEqual(known('finished'));
  });

  it('applies a message above the smallest asOfSeq, though a later body already reflects it', () => {
    const store = hydratedWithLaterAttempts([attempt('R1', '1')]);
    store.apply(EVENT_ID, { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('dns') } });
    expect(store.getState().attempts.get('R1:1')?.status).toEqual(known('dns'));
  });

  it('discards a message already applied', () => {
    const s = play(
      fixture(reads({ attempts: [attempt('R1', '1')] }), [
        { seq: 102, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('finished') } },
        { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('on-course') } },
      ]),
    );
    expect(s.attempts.get('R1:1')?.status).toEqual(known('finished'));
    expect(s.appliedSeq).toBe(102);
  });

  it('applies buffered messages in seq order after hydration', () => {
    const h = createHarness(fixture(reads({ attempts: [attempt('R1', '1')] })));
    h.store.hydrate(EVENT_ID, h.hydration, [
      { seq: 103, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('finished') } },
      { seq: 99, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('dns') } },
      { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('on-course') } },
    ]);
    expect(h.store.getState().attempts.get('R1:1')?.status).toEqual(known('finished'));
  });

  it('pins the seq order of buffered messages: one out of order is not lost to the applied-seq discard', () => {
    // Applied in arrival order, 103 would raise appliedSeq and 102 would be discarded with its gates.
    const h = createHarness(fixture(reads({ attempts: [attempt('R1', '1')] })));
    h.store.hydrate(EVENT_ID, h.hydration, [
      { seq: 103, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('finished') } },
      { seq: 102, type: 'attempt.updated', attemptId: 'R1:1', fields: { gates } },
    ]);
    const a = h.store.getState().attempts.get('R1:1');
    expect(a?.status).toEqual(known('finished'));
    expect(a?.gates).toEqual(gates);
    expect(h.store.getState().appliedSeq).toBe(103);
  });

  it('a heartbeat changes nothing', () => {
    const h = createHarness(
      fixture(reads({ attempts: [attempt('R1', '1')] }), [
        { type: 'heartbeat', asOfSeq: 500, serverTime: '2026-09-19T09:00:01.000Z' },
      ]),
    );
    const before = h.store.getState();
    h.runAll();
    expect(h.store.getState()).toBe(before);
  });
});

describe('per-field deltas', () => {
  it('leaves an omitted field untouched', () => {
    const s = play(
      fixture(reads({ attempts: [attempt('R1', '1', { gates })] }), [
        { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('on-course') } },
      ]),
    );
    const a = s.attempts.get('R1:1');
    expect(a?.gates).toEqual(gates);
    expect(a?.status).toEqual(known('on-course'));
    expect(a?.bib).toBe('1');
  });

  it('resets a field on an explicit not-yet', () => {
    const s = play(
      fixture(
        reads({
          attempts: [
            attempt('R1', '1', {
              outcome: known({ kind: 'duration', runSeconds: 90, penaltySeconds: 2, totalSeconds: 92 }),
            }),
          ],
        }),
        [{ seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { outcome: notYet } }],
      ),
    );
    expect(s.attempts.get('R1:1')?.outcome).toEqual(notYet);
  });

  it('applies an unavailable envelope as the new value', () => {
    const s = play(
      fixture(reads({ attempts: [attempt('R1', '1', { gates })] }), [
        { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { gates: notApplicable } },
      ]),
    );
    expect(s.attempts.get('R1:1')?.gates).toEqual(notApplicable);
  });

  it('keys an Attempt by attemptId: two Phases with the same bib hold two Attempts', () => {
    const s = play(
      fixture(reads({ phases: [phase('R1'), phase('R2')], attempts: [attempt('R1', '7'), attempt('R2', '7')] }), [
        { seq: 101, type: 'attempt.updated', attemptId: 'R2:7', fields: { status: known('on-course') } },
      ]),
    );
    expect(s.attempts.size).toBe(2);
    expect(s.attempts.get('R1:7')?.status).toEqual(known('not-started'));
    expect(s.attempts.get('R2:7')?.status).toEqual(known('on-course'));
  });

  it('keeps 0, null and an absent key three things', () => {
    const zero = known({ kind: 'duration' as const, runSeconds: 91.5, penaltySeconds: 0, totalSeconds: 91.5 });
    const g = known([{ number: 1, penalty: 0 }, { number: 2, penalty: null }, { number: 3, penalty: 2, memberPenalties: [null, 2] }]);
    const s = play(
      fixture(reads({ attempts: [attempt('R1', '1')] }), [
        { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { outcome: zero, gates: g, pairTotal: known(null) } },
      ]),
    );
    const a = s.attempts.get('R1:1')!;
    expect(a.outcome).toEqual(zero);
    const o = a.outcome.state === 'known' ? a.outcome.value : null;
    expect(o && 'penaltySeconds' in o ? o.penaltySeconds : undefined).toBe(0);
    const gs = a.gates.state === 'known' ? a.gates.value : [];
    expect(gs[0].penalty).toBe(0);
    expect(gs[1].penalty).toBeNull();
    expect('memberPenalties' in gs[0]).toBe(false);
    expect(gs[2].memberPenalties).toEqual([null, 2]);
    expect(a.pairTotal).toEqual(known(null));
  });

  it('creates an Attempt for an unknown id from fields and keeps it while its Phase is not held', () => {
    const whole = attempt('R9', '3');
    const { attemptId: _id, ...fields } = whole;
    const s = play(
      fixture(reads(), [{ seq: 101, type: 'attempt.updated', attemptId: 'R9:3', fields }]),
    );
    expect(s.phases.has('R9')).toBe(false);
    expect(s.attempts.get('R9:3')).toEqual(whole);
  });

  it('applies phase, entry and class deltas per field and creates unknown ids', () => {
    const { phaseId: _p, ...newPhase } = phase('R2');
    const { entryId: _e, ...newEntry } = entry('e2');
    const { classId: _c, ...newClass } = klass('C1M');
    const s = play(
      fixture(reads({ phases: [phase('R1')], entries: [entry('e1')] }), [
        { seq: 101, type: 'phase.updated', phaseId: 'R1', fields: { status: known('running') } },
        { seq: 102, type: 'entry.updated', entryId: 'e1', fields: { club: known('Other') } },
        { seq: 103, type: 'class.updated', classId: 'K1M', fields: { name: known('K1 Men') } },
        { seq: 104, type: 'phase.updated', phaseId: 'R2', fields: newPhase },
        { seq: 105, type: 'entry.updated', entryId: 'e2', fields: newEntry },
        { seq: 106, type: 'class.updated', classId: 'C1M', fields: newClass },
      ]),
    );
    expect(s.phases.get('R1')).toEqual(phase('R1', { status: known('running') }));
    expect(s.entries.get('e1')).toEqual(entry('e1', { club: known('Other') }));
    expect(s.classes.get('K1M')).toEqual({ ...klass(), name: known('K1 Men') });
    expect(s.phases.get('R2')).toEqual(phase('R2'));
    expect(s.entries.get('e2')).toEqual(entry('e2'));
    expect(s.classes.get('C1M')).toEqual(klass('C1M'));
  });
});

describe('whole-resource messages', () => {
  it('replaces a Standing by its standingKey, never merging the old entries', () => {
    const s = play(
      fixture(reads({ standings: [standing('S1', 'R1', ['e1', 'e2']), standing('S2', 'R2', ['e3'])] }), [
        { seq: 101, type: 'standing.updated', standing: standing('S1', 'R1', ['e2']) },
      ]),
    );
    expect(s.standings.get('S1')).toEqual(standing('S1', 'R1', ['e2']));
    expect(s.standings.get('S2')).toEqual(standing('S2', 'R2', ['e3']));
  });

  it('replaces a Course whole', () => {
    const s = play(
      fixture(reads({ courses: [course('1', 4)] }), [{ seq: 101, type: 'course.updated', course: course('1', 6) }]),
    );
    expect(s.courses.get('1')).toEqual(course('1', 6));
  });

  it('replaces the on-course set in the message order', () => {
    const s = play(
      fixture(
        reads({
          attempts: [attempt('R1', '3'), attempt('R1', '12'), attempt('R1', '5')],
          onCourse: { attempts: [attempt('R1', '5'), attempt('R1', '3')], asOf: '2026-09-19T09:00:00.000Z' },
        }),
        [
          {
            seq: 101,
            type: 'oncourse.updated',
            attemptIds: ['R1:12', 'R1:3'],
            featuredByUpstream: 'R1:3',
            asOf: '2026-09-19T09:00:05.000Z',
          },
        ],
      ),
    );
    expect(s.onCourse).toEqual({
      attemptIds: ['R1:12', 'R1:3'],
      featuredByUpstream: 'R1:3',
      asOf: '2026-09-19T09:00:05.000Z',
    });
  });

  it('keeps the read and every oncourse.updated in their own order, never sorted by id (CO L108)', () => {
    const h = createHarness(
      fixture(
        reads({
          attempts: [attempt('R1', '3'), attempt('R1', '12'), attempt('R1', '5')],
          onCourse: { attempts: [attempt('R1', '5'), attempt('R1', '3')], asOf: '2026-09-19T09:00:00.000Z' },
        }),
        [
          {
            seq: 101,
            type: 'oncourse.updated',
            attemptIds: ['R1:5', 'R1:12', 'R1:3'],
            featuredByUpstream: 'R1:5',
            asOf: '2026-09-19T09:00:05.000Z',
          },
        ],
      ),
    );
    expect(h.store.getState().onCourse.attemptIds).toEqual(['R1:5', 'R1:3']);
    h.runAll();
    expect(h.store.getState().onCourse.attemptIds).toEqual(['R1:5', 'R1:12', 'R1:3']);
  });
});
