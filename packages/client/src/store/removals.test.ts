/**
 * @vitest-environment node
 *
 * Tier 3 (TEST-ARCHITECTURE §3.3, §4): what takes data away from the client
 * store (CONTRACTS §7.2, §8.4; CLIENT-OBLIGATIONS rows on `scope.replaced`,
 * `attempt.deleted`, `phase.deleted`, removal versus re-bib, and `entryId`
 * within one event): a replace, the two deletes, another event and a second
 * hydration, through the harness on synthetic fixtures (RULINGS R-27).
 */
import { describe, expect, it } from 'vitest';
import type { PublicStanding } from '@opencanoetiming/c123-contract';
import { createHarness } from '../fixture/harness';
import rebaseline from '../fixture/fixtures/slalom-phase-rebaseline.json';
import removed from '../fixture/fixtures/slalom-competitor-and-race-removed.json';
import { AT, attempt, course, entry, EVENT_ID, fixture, known, phase, reads, standing } from '../test/builders';

function play(f: Record<string, unknown>) {
  const h = createHarness(f);
  h.runAll();
  return h.store.getState();
}

function pairStanding(key: string, firstPhaseId: string, secondPhaseId: string, entryIds: string[]): PublicStanding {
  return { ...standing(key, firstPhaseId, entryIds), scope: { kind: 'pair', firstPhaseId, secondPhaseId } };
}

const entryIds = (s: PublicStanding | undefined) => s?.entries.map((e) => e.entryId);

/** Two runs of one class, three competitors, a standing per run and the pair standing. */
const twoRuns = () =>
  reads({
    phases: [phase('R1'), phase('R2')],
    courses: [course()],
    entries: [entry('e1'), entry('e2'), entry('e3')],
    attempts: [
      attempt('R1', '1'),
      attempt('R1', '2'),
      attempt('R1', '3'),
      attempt('R2', '1'),
      attempt('R2', '2'),
      attempt('R2', '3'),
    ],
    standings: [
      standing('S-R1', 'R1', ['e1', 'e2', 'e3']),
      standing('S-R2', 'R2', ['e1', 'e2', 'e3']),
      pairStanding('S-PAIR', 'R1', 'R2', ['e1', 'e2', 'e3']),
    ],
    onCourse: { attempts: [attempt('R1', '2')], asOf: AT },
  });

describe('scope.replaced', () => {
  it('replaces the Attempts and Standings of the Phase, never merges them, and leaves the rest', () => {
    const s = play(
      fixture(twoRuns(), [
        {
          seq: 101,
          type: 'scope.replaced',
          scope: { kind: 'phase', phaseId: 'R1' },
          attempts: [attempt('R1', '1', { status: known('dns') }), attempt('R1', '3')],
          standings: [standing('S-R1', 'R1', ['e3'])],
        },
      ]),
    );
    expect([...s.attempts.keys()].sort()).toEqual(['R1:1', 'R1:3', 'R2:1', 'R2:2', 'R2:3']);
    expect(s.attempts.get('R1:1')?.status).toEqual(known('dns'));
    expect(entryIds(s.standings.get('S-R1'))).toEqual(['e3']);
    // The pair standing names R1 and is absent from the message: removed. R2's own standing stays.
    expect(s.standings.has('S-PAIR')).toBe(false);
    expect(entryIds(s.standings.get('S-R2'))).toEqual(['e1', 'e2', 'e3']);
    expect([...s.phases.keys()]).toEqual(['R1', 'R2']);
    expect([...s.entries.keys()]).toEqual(['e1', 'e2', 'e3']);
    expect([...s.classes.keys()]).toEqual(['K1M']);
    expect([...s.courses.keys()]).toEqual(['1']);
  });

  it('fixture: a re-baseline of a Phase', () => {
    const s = play(rebaseline);
    expect([...s.attempts.keys()].filter((id) => id.startsWith('K1M_BR1:')).sort()).toEqual(['K1M_BR1:1', 'K1M_BR1:2']);
    const a1 = s.attempts.get('K1M_BR1:1')!;
    expect(a1.outcome).toMatchObject({ state: 'known', value: { kind: 'duration', penaltySeconds: 0 } });
    expect(entryIds(s.standings.get('K1M:phase:K1M_BR1'))).toEqual(['e1', 'e2']);
    expect(s.standings.has('K1M:pair:K1M_BR1:K1M_BR2')).toBe(false);
    expect([...s.attempts.keys()].filter((id) => id.startsWith('K1M_BR2:'))).toHaveLength(3);
    expect(s.entries.has('e3')).toBe(true);
    expect([...s.phases.keys()]).toEqual(['K1M_BR1', 'K1M_BR2']);
  });
});

describe('attempt.deleted', () => {
  it('removes the Attempt, its entries in every held Standing and its on-course id; keeps its Entry', () => {
    const s = play(fixture(twoRuns(), [{ seq: 101, type: 'attempt.deleted', attemptId: 'R1:2' }]));
    expect(s.attempts.has('R1:2')).toBe(false);
    expect(s.attempts.has('R2:2')).toBe(true);
    expect(entryIds(s.standings.get('S-R1'))).toEqual(['e1', 'e3']);
    expect(entryIds(s.standings.get('S-PAIR'))).toEqual(['e1', 'e3']);
    // R2's standing is fed by R2's Attempts, which stay.
    expect(entryIds(s.standings.get('S-R2'))).toEqual(['e1', 'e2', 'e3']);
    expect(s.onCourse.attemptIds).toEqual([]);
    expect(s.entries.has('e2')).toBe(true);
  });

  it('a later attempt.updated for the same attemptId creates a new Attempt, whole, with another competitor', () => {
    const whole = attempt('R1', '2', { entry: known({ entryId: 'e9' }) });
    const { attemptId: _id, ...fields } = whole;
    const s = play(
      fixture(twoRuns(), [
        { seq: 101, type: 'attempt.deleted', attemptId: 'R1:2' },
        { seq: 102, type: 'attempt.updated', attemptId: 'R1:2', fields },
      ]),
    );
    expect(s.attempts.get('R1:2')).toEqual(whole);
  });

  it('a re-bib that stays in the race (a re-pointed entry) is a field update, never a removal', () => {
    const s = play(
      fixture(twoRuns(), [
        { seq: 101, type: 'attempt.updated', attemptId: 'R1:3', fields: { entry: known({ entryId: 'e7' }) } },
      ]),
    );
    expect(s.attempts.get('R1:3')).toEqual(attempt('R1', '3', { entry: known({ entryId: 'e7' }) }));
    expect(entryIds(s.standings.get('S-R1'))).toEqual(['e1', 'e2', 'e3']);
  });
});

describe('phase.deleted', () => {
  const withScopes = () => {
    const r = twoRuns();
    const body = r[`/public/events/${EVENT_ID}/classes/K1M/standings`] as { standings: PublicStanding[] };
    body.standings.push(
      { ...standing('S-R2-HEAT', 'R2', ['e1']), scope: { kind: 'heat', phaseId: 'R2', heat: 1 } },
      { ...standing('S-R2-CLS', 'R2', ['e1']), scope: { kind: 'classification', phaseId: 'R2' } },
      { ...standing('S-R2-U23', 'R2', ['e2']), ageCategoryId: 'U23' },
    );
    return r;
  };

  it('removes the Phase, its Attempts and every Standing whose scope names it; keeps the Class, Entries and Courses', () => {
    const s = play(fixture(withScopes(), [{ seq: 101, type: 'phase.deleted', phaseId: 'R2' }]));
    expect([...s.phases.keys()]).toEqual(['R1']);
    expect([...s.attempts.keys()].sort()).toEqual(['R1:1', 'R1:2', 'R1:3']);
    expect([...s.standings.keys()]).toEqual(['S-R1']);
    expect(entryIds(s.standings.get('S-R1'))).toEqual(['e1', 'e2', 'e3']);
    expect([...s.classes.keys()]).toEqual(['K1M']);
    expect([...s.entries.keys()]).toEqual(['e1', 'e2', 'e3']);
    expect([...s.courses.keys()]).toEqual(['1']);
  });

  it('removes a pair standing that names the Phase from the first run’s side', () => {
    const s = play(fixture(twoRuns(), [{ seq: 101, type: 'phase.deleted', phaseId: 'R1' }]));
    expect(s.standings.has('S-PAIR')).toBe(false);
    expect([...s.standings.keys()]).toEqual(['S-R2']);
    expect([...s.attempts.keys()].sort()).toEqual(['R2:1', 'R2:2', 'R2:3']);
  });

  it('a later phase.updated for the same phaseId creates the Phase again, whole', () => {
    const { phaseId: _id, ...fields } = phase('R2', { status: known('running') });
    const s = play(
      fixture(twoRuns(), [
        { seq: 101, type: 'phase.deleted', phaseId: 'R2' },
        { seq: 102, type: 'phase.updated', phaseId: 'R2', fields },
      ]),
    );
    expect(s.phases.get('R2')).toEqual(phase('R2', { status: known('running') }));
    expect([...s.attempts.keys()].filter((id) => id.startsWith('R2:'))).toEqual([]);
  });

  it('fixture: a competitor removed, then a race removed', () => {
    const h = createHarness(removed);
    h.next();
    let s = h.store.getState();
    expect(s.attempts.has('K1M_BR1:2')).toBe(false);
    expect(entryIds(s.standings.get('K1M:phase:K1M_BR1'))).toEqual(['e1']);
    h.runAll();
    s = h.store.getState();
    expect([...s.phases.keys()]).toEqual(['K1M_BR1']);
    expect(s.phases.get('K1M_BR1')?.pair).toBeNull();
    expect([...s.attempts.keys()].sort()).toEqual(['K1M_BR1:1', 'K1M_BR1:3']);
    expect([...s.entries.keys()]).toEqual(['e1', 'e2', 'e3']);
    expect([...s.classes.keys()]).toEqual(['K1M']);
    expect(s.onCourse.attemptIds).toEqual(['K1M_BR1:3']);
  });
});

describe('another event', () => {
  const B = 'evt_b';

  it("after reset(B) nothing of event A can be read", () => {
    const h = createHarness(fixture(twoRuns()));
    expect(h.store.getState().attempts.size).toBe(6);
    h.store.reset(B);
    const s = h.store.getState();
    expect(s.eventId).toBe(B);
    expect(s.event).toBeNull();
    expect(s.attempts.size).toBe(0);
    expect(s.standings.size).toBe(0);
    expect(s.entries.size).toBe(0);
    expect(s.phases.size).toBe(0);
    expect(s.classes.size).toBe(0);
    expect(s.courses.size).toBe(0);
    expect(s.onCourse.attemptIds).toEqual([]);
  });

  it('a late stream message or hydration of A, delivered after the reset, is not applied to B', () => {
    const a = createHarness(fixture(twoRuns()));
    const h = createHarness(fixture(reads({ eventId: B, phases: [phase('R1')], attempts: [attempt('R1', '1')] })));
    const before = h.store.getState();
    expect(before.eventId).toBe(B);
    h.store.apply(EVENT_ID, { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('dns') } });
    h.store.apply(EVENT_ID, { seq: 102, type: 'attempt.deleted', attemptId: 'R1:1' });
    h.store.hydrate(EVENT_ID, a.hydration);
    expect(h.store.getState()).toBe(before);
    h.store.apply(B, { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('dns') } });
    expect(h.store.getState().attempts.get('R1:1')?.status).toEqual(known('dns'));
  });
});

describe('re-hydration', () => {
  it('replaces the content: an entity absent from the new read bodies is gone', () => {
    const h = createHarness(fixture(twoRuns()));
    const next = createHarness(
      fixture(reads({ asOfSeq: 200, phases: [phase('R1')], entries: [entry('e1')], attempts: [attempt('R1', '1')] })),
    );
    h.store.hydrate(EVENT_ID, next.hydration);
    const s = h.store.getState();
    expect([...s.attempts.keys()]).toEqual(['R1:1']);
    expect([...s.phases.keys()]).toEqual(['R1']);
    expect([...s.entries.keys()]).toEqual(['e1']);
    expect(s.standings.size).toBe(0);
    expect(s.onCourse.attemptIds).toEqual([]);
  });
});
