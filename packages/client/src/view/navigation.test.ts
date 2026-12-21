/**
 * @vitest-environment node
 *
 * Tier 3 (TEST-ARCHITECTURE §3.3): the navigation of an event page, selected
 * from the store on synthetic fixtures (RULINGS R-27). CO L27, L28, L47, L73,
 * L93, L111, L312, L321; the defaults of #277 choices 3 and 12.
 */
import { describe, expect, it } from 'vitest';
import { createHarness } from '../fixture/harness';
import twoDay from '../fixture/fixtures/slalom-two-day-two-classes.json';
import { AT, attempt, fixture, klass, known, notYet, phase, reads, standing } from '../test/builders';
import { classIds, eventDays, listedRounds, openPhase, roundOf } from './navigation';
import { phaseLabel as phaseLabelIn } from './labels';
import { CZECH } from '../i18n';

const phaseLabel = (p: Parameters<typeof phaseLabelIn>[0]) => phaseLabelIn(p, CZECH);

const labels = (state: Parameters<typeof listedRounds>[0], classId: string) =>
  listedRounds(state, CZECH)
    .filter((r) => r.classId === classId)
    .map((r) => [r.phaseId, r.label]);

describe('days', () => {
  it("come from each Phase's own date, never from the event details", () => {
    const h = createHarness(twoDay);
    const s = h.store.getState();
    // The details name one day; the Phases run on two.
    expect(s.event?.details).toMatchObject({ value: { startDate: '2026-09-19', endDate: '2026-09-19' } });
    expect(eventDays(listedRounds(s, CZECH))).toEqual(['2026-09-19', '2026-09-20']);
  });
});

describe('class tabs and rounds', () => {
  it('lists the classes in programme order, without a Kayak Cross class', () => {
    const s = createHarness(twoDay).store.getState();
    // K1M's first run, at the head of the programme, is listed as its pair's round.
    expect(classIds(s, listedRounds(s, CZECH))).toEqual(['K1M', 'C1Z']);
  });

  it('labels every round from its fields, never from its opaque id', () => {
    const s = createHarness(twoDay).store.getState();
    expect(labels(s, 'K1M')).toEqual([
      ['p-a21', 'Závod'],
      ['p-e44', 'Finále A'],
    ]);
    expect(labels(s, 'C1Z')).toEqual([
      ['p-c90', '1. jízda'],
      ['p-b18', 'Finále'],
    ]);
  });

  it('takes the organiser title when it is known', () => {
    expect(phaseLabel(phase('p-1', { stage: 'final', title: known('Finále B') }))).toBe('Finále B');
    expect(phaseLabel(phase('p-1', { stage: 'final', title: notYet }))).toBe('Finále');
  });

  it('labels each structure by lookup', () => {
    const first = { role: 'first' as const, siblingPhaseId: null, combination: 'best' as const };
    expect(phaseLabel(phase('p-1', { pair: first }))).toBe('1. jízda');
    expect(phaseLabel(phase('p-1', { pair: { ...first, role: 'second' } }))).toBe('2. jízda');
    expect(phaseLabel(phase('p-1', { pair: { ...first, role: 'second', siblingPhaseId: 'p-0' } }))).toBe('Závod');
    expect(phaseLabel(phase('p-1', { stage: 'semi-final' }))).toBe('Semifinále');
    expect(phaseLabel(phase('p-1', { stage: 'quarter-final' }))).toBe('Čtvrtfinále');
    expect(phaseLabel(phase('p-1', { heats: true, stage: 'heats' }))).toBe('Rozjížďky');
    for (const stage of ['run', 'time-trial', 'heats', 'super-final', 'classification'] as const) {
      expect(phaseLabel(phase('p-1', { stage }))).not.toBe('');
    }
  });

  it('lists no classification Phase', () => {
    const s = createHarness(twoDay).store.getState();
    expect(listedRounds(s, CZECH).map((r) => r.phaseId)).not.toContain('p-d02');
    expect(listedRounds(s, CZECH).map((r) => r.phaseId)).not.toContain('p-x08');
  });

  it('keeps a first run listed while no Phase names it, and drops it once its second run does', () => {
    const h = createHarness(twoDay);
    expect(labels(h.store.getState(), 'C1Z').map(([id]) => id)).toEqual(['p-c90', 'p-b18']);
    h.runAll();
    const s = h.store.getState();
    expect(labels(s, 'C1Z')).toEqual([
      ['p-f55', 'Závod'],
      ['p-b18', 'Finále'],
    ]);
    expect(roundOf(s, 'p-c90')).toBe('p-f55');
  });

  it('lists both runs while the second still names no first run', () => {
    const first = { role: 'first' as const, siblingPhaseId: null, combination: 'best' as const };
    const s = createHarness(
      fixture(
        reads({
          classes: [klass('K1M')],
          phases: [
            phase('r-1', { pair: first, programmeOrder: known(1) }),
            phase('r-2', { pair: { ...first, role: 'second' }, programmeOrder: known(2) }),
          ],
        }),
      ),
    ).store.getState();
    expect(labels(s, 'K1M')).toEqual([
      ['r-1', '1. jízda'],
      ['r-2', '2. jízda'],
    ]);
  });
});

describe('which race is open', () => {
  it('opens the race of the address', () => {
    const s = createHarness(twoDay).store.getState();
    expect(openPhase(s, 'p-e44')).toBe('p-e44');
  });

  it('else the round whose Standing changed last', () => {
    const s = createHarness(twoDay).store.getState();
    // The only Standing is run 1's of K1M; its round is the pair.
    expect(openPhase(s, null)).toBe('p-a21');
  });

  it('takes the round whose Standing changed last, by asOf, not the oldest (CO L73)', () => {
    const later = (s: ReturnType<typeof standing>, asOf: string) => ({ ...s, asOf });
    const h = createHarness(
      fixture(
        reads({
          phases: [phase('r-1', { programmeOrder: known(1) }), phase('r-2', { programmeOrder: known(2) })],
          standings: [standing('s1', 'r-1', []), later(standing('s2', 'r-2', []), '2026-09-19T09:01:00.000Z')],
        }),
        [{ seq: 101, type: 'standing.updated', standing: later(standing('s1', 'r-1', []), '2026-09-19T09:02:00.000Z') }],
      ),
    );
    expect(openPhase(h.store.getState(), null)).toBe('r-2');
    h.runAll();
    expect(openPhase(h.store.getState(), null)).toBe('r-1');
  });

  it('else the round of the first on-course Attempt, before any Standing', () => {
    const h = createHarness(twoDay);
    h.next();
    h.next();
    expect(openPhase(h.store.getState(), null)).toBe('p-c90');
    h.runAll();
    expect(openPhase(h.store.getState(), null)).toBe('p-f55');
  });

  it('falls back to the default when the address names a Phase that does not exist', () => {
    const s = createHarness(twoDay).store.getState();
    expect(openPhase(s, 'p-gone')).toBe('p-a21');
  });

  it('falls back to the default when the open Phase is deleted', () => {
    const h = createHarness(
      fixture(
        reads({
          phases: [phase('q-1', { programmeOrder: known(1) }), phase('q-2', { programmeOrder: known(2) })],
          attempts: [attempt('q-1', '1'), attempt('q-2', '1')],
          standings: [{ ...standing('s-2', 'q-2', ['e1']), asOf: AT }],
        }),
        [{ seq: 101, type: 'phase.deleted', phaseId: 'q-1' }],
      ),
    );
    expect(openPhase(h.store.getState(), 'q-1')).toBe('q-1');
    h.runAll();
    expect(openPhase(h.store.getState(), 'q-1')).toBe('q-2');
  });

  it('else the first round in programme order, and nothing without rounds', () => {
    const s = createHarness(
      fixture(reads({ phases: [phase('z-2', { programmeOrder: known(2) }), phase('z-1', { programmeOrder: known(1) })] })),
    ).store.getState();
    expect(openPhase(s, null)).toBe('z-1');
    expect(openPhase(createHarness(fixture(reads())).store.getState(), null)).toBeNull();
  });
});
