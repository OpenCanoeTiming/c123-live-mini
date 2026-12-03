/**
 * @vitest-environment node
 *
 * The tier-3 harness (TEST-ARCHITECTURE §3.3, §4; RULINGS R-27) and the first
 * synthetic fixture.
 */
import { describe, expect, it } from 'vitest';
import { createTestClock } from '@czechcanoe/rvp-design-system';
import { createHarness, DEFAULT_OFFSET_MS } from './harness';
import { createFixtureSource } from './FixtureSource';
import { createEventStore } from '../store/eventStore';
import firstFinish from './fixtures/slalom-two-runs-first-finish.json';
import { AT, attempt, CONTRACT_VERSION, fixture, known, reads } from '../test/builders';

const ok = () =>
  fixture(reads({ attempts: [attempt('R1', '1')] }), [
    { seq: 101, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('on-course') } },
    { seq: 102, type: 'attempt.updated', attemptId: 'R1:1', fields: { status: known('finished') } },
  ]);

describe('harness: what it refuses', () => {
  it('accepts a valid synthetic fixture', () => {
    expect(() => createHarness(ok())).not.toThrow();
  });

  it('refuses a fixture stating another contract version', () => {
    const f = { ...ok(), domainLayerVersion: { contract: `${CONTRACT_VERSION}-other`, generator: 'x' } };
    expect(() => createHarness(f)).toThrow(/contract/);
  });

  it('refuses a synthetic fixture without a reason', () => {
    expect(() => createHarness({ ...ok(), source: { kind: 'synthetic' } })).toThrow(/reason/);
    expect(() => createHarness({ ...ok(), source: { kind: 'synthetic', reason: '' } })).toThrow(/reason/);
  });

  it('refuses a recording', () => {
    const recorded = { ...ok(), source: { kind: 'recording', excerpt: 'rec#001', sha256: 'abc', reason: 'r' } };
    expect(() => createHarness(recorded)).toThrow(/recording is refused/);
    const raw = [{ ts: 0, src: 'tcp', type: 'OnCourse', data: '<Canoe123 />' }];
    expect(() => createHarness(raw)).toThrow();
  });

  it('refuses a fixture whose first step is not the hydration', () => {
    const f = ok() as { steps: unknown[] };
    expect(() => createHarness({ ...f, steps: f.steps.slice(1) })).toThrow(/hydration/);
  });

  it('refuses a delta step of a type the public stream does not carry', () => {
    const f = ok() as { steps: unknown[] };
    const bad = { observedAt: AT, seq: 103, type: 'write.updated', write: {} };
    expect(() => createHarness({ ...f, steps: [...f.steps, bad] })).toThrow(/write.updated/);
  });

  it('refuses a delta step missing its payload', () => {
    const f = ok() as { steps: unknown[] };
    const bad = { observedAt: AT, seq: 103, type: 'attempt.updated', attemptId: 'R1:1' };
    expect(() => createHarness({ ...f, steps: [...f.steps, bad] })).toThrow(/fields/);
  });

  it('refuses a hydration step whose bodies differ in asOfSeq (TEST-ARCHITECTURE §4: "at one asOfSeq")', () => {
    const f = ok() as { steps: { responses?: Record<string, { asOfSeq: number }> }[] };
    f.steps[0].responses!['/public/events/evt_test/oncourse'].asOfSeq = 104;
    expect(() => createHarness(f)).toThrow(/asOfSeq/);
  });

  it("refuses a hydration step whose bodies agree with each other but not with the step's asOfSeq", () => {
    const f = ok() as { steps: { asOfSeq?: number }[] };
    f.steps[0].asOfSeq = 99;
    expect(() => createHarness(f)).toThrow(/asOfSeq/);
  });

  it('refuses a zero clock offset', () => {
    expect(() => createHarness(ok(), { offsetMs: 0 })).toThrow(/offset/);
  });
});

describe('harness: the Clock', () => {
  it('starts at the stated non-zero offset from the hydration observedAt', () => {
    const h = createHarness(ok());
    expect(DEFAULT_OFFSET_MS).not.toBe(0);
    expect(h.clock.now()).toBe(Date.parse(AT) + DEFAULT_OFFSET_MS);
  });

  it('advances the Clock by the gap between steps before applying each', () => {
    const h = createHarness(ok(), { offsetMs: 250 });
    const start = Date.parse(AT) + 250;
    expect(h.next()).toBe(true);
    expect(h.clock.now()).toBe(start + 1000);
    expect(h.store.getState().attempts.get('R1:1')?.status).toEqual(known('on-course'));
    expect(h.next()).toBe(true);
    expect(h.clock.now()).toBe(start + 2000);
    expect(h.next()).toBe(false);
  });
});

describe('FixtureSource', () => {
  it('plays the steps into a store through the Clock', () => {
    const clock = createTestClock({ now: 5_000 });
    const store = createEventStore();
    const source = createFixtureSource(ok(), { clock, store });
    source.start();
    expect(store.getState().attempts.get('R1:1')?.status).toEqual(known('not-started'));
    clock.advance(999);
    expect(store.getState().attempts.get('R1:1')?.status).toEqual(known('not-started'));
    clock.advance(1);
    expect(store.getState().attempts.get('R1:1')?.status).toEqual(known('on-course'));
    source.stop();
    clock.advance(5_000);
    expect(store.getState().attempts.get('R1:1')?.status).toEqual(known('on-course'));
  });
});

describe('first synthetic fixture: one athlete starts, runs with two gate judgements and finishes', () => {
  it('leaves the athlete finished with a duration outcome', () => {
    const h = createHarness(firstFinish);
    h.runAll();
    const s = h.store.getState();
    const a = s.attempts.get('K1M_BR1:1')!;
    expect(a.status).toMatchObject({ state: 'known', value: 'finished' });
    expect(a.outcome).toMatchObject({ state: 'known', value: { kind: 'duration' } });
    const judged = a.gates.state === 'known' ? a.gates.value.filter((g) => g.penalty !== null) : [];
    expect(judged).toHaveLength(2);
    expect(s.onCourse.attemptIds).toEqual([]);
  });

  it('has the athlete on course, running, in between', () => {
    const h = createHarness(firstFinish);
    let seen = false;
    while (h.next()) {
      const s = h.store.getState();
      const a = s.attempts.get('K1M_BR1:1')!;
      if (a.status.state === 'known' && a.status.value === 'on-course') {
        expect(a.outcome).toMatchObject({ state: 'known', value: { kind: 'running' } });
        seen = true;
      }
    }
    expect(seen).toBe(true);
  });
});
