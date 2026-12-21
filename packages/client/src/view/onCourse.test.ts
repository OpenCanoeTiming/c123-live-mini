/**
 * @vitest-environment node
 *
 * Tier 3: the on-course view and its running time on the test Clock
 * (TEST-ARCHITECTURE §3.3, §5; CO L40, L62-L65, L67, L96, L121, L129,
 * L308, L313-L317; RULINGS R-27, R-29, R-31; #277 choice 6). Every fixture's
 * `observedAt` is an hour off the test Clock, so an age computed from it
 * cannot pass; time-based rules are asserted after advancing the Clock with
 * no step, at the deadline plus the stated tick period.
 */
import { describe, expect, it } from 'vitest';
import { createHarness } from '../fixture/harness';
import splitHold from '../fixture/fixtures/slalom-on-course-split-hold.json';
import leave from '../fixture/fixtures/slalom-on-course-left-without-finish.json';
import stalled from '../fixture/fixtures/slalom-on-course-stalled.json';
import { fixture, phase, reads } from '../test/builders';
import { RUNNING_STALE_AFTER_MS, TICK_MS } from './livePolicy';
import { createReceiptBook } from './runningTime';
import { selectOnCourse } from './onCourse';
import { selectResults as selectResultsIn } from './results';
import type { OnCourseRiderView } from './types';
import { CZECH } from '../i18n';

const selectResults = (...args: [Parameters<typeof selectResultsIn>[0], string, Parameters<typeof selectResultsIn>[2]]) => selectResultsIn(...args, CZECH);

const HOUR = 3_600_000;

function play(raw: unknown) {
  const h = createHarness(raw, { offsetMs: HOUR });
  const book = createReceiptBook(h.clock);
  book.observe(h.store.getState());
  h.store.subscribe(() => book.observe(h.store.getState()));
  const view = () => selectOnCourse({ state: h.store.getState(), receipts: book.receipts(), now: h.clock.now(), i18n: CZECH });
  const rider = (bib: number): OnCourseRiderView | undefined => view().riders.find((r) => r.bib === bib);
  const shown = (bib: number) => {
    const r = rider(bib);
    if (!r?.shown) throw new Error(`bib ${bib} shows no running time`);
    return r.shown;
  };
  return { h, view, rider, shown };
}

describe('a bib that is not a number (#365)', () => {
  it('is shown as it is, never as NaN, and a numeric one stays a number', () => {
    const raw = JSON.parse(JSON.stringify(splitHold).replace(/"bib":\s*"1"/g, '"bib": "T1"').replace(/K1M_BR1:1"/g, 'K1M_BR1:T1"'));
    const { view } = play(raw);
    expect(view().riders.map((r) => r.bib)).toEqual([2, 3, 'T1']);
  });
});

describe('who is listed', () => {
  it('lists the set in the pushed order, never by courseOrder or bib, and features the first', () => {
    const { view } = play(splitHold);
    const v = view();
    expect(v.riders.map((r) => r.bib)).toEqual([2, 3, 1]);
    expect(v.riders.map((r) => r.featured ?? false)).toEqual([true, false, false]);
    expect(v.phaseLabel).toBe('K1 muži · 1. jízda');
    expect(v.riders[0]).toMatchObject({ name: 'BETA Bruno', club: 'Club B', running: true });
  });

  it("takes the set's age from asOf of the read and of oncourse.updated", () => {
    const { h, view } = play(splitHold);
    expect(view().asOf).toBe('2026-09-19T09:59:58.000Z');
    for (let i = 0; i < 5; i++) h.next();
    expect(view().asOf).toBe('2026-09-19T10:00:05.000Z');
  });

  it('is empty and says nothing is on course before any push (asOf null)', () => {
    const { view } = play(fixture(reads({ phases: [phase('x-1')] })));
    expect(view()).toMatchObject({ riders: [], asOf: null, started: 0 });
  });
});

describe('what a rider shows', () => {
  it('shows the running value and penalty as delivered, their sum as the total, and the gates as judged', () => {
    const { rider } = play(splitHold);
    expect(rider(2)).toMatchObject({ time: 80, penalty: 2, total: 82, running: true });
    expect(rider(2)!.gates?.map((g) => g.penalty)).toEqual([0, 2, null, null]);
  });

  it('shows a judged gate as it arrives', () => {
    const { h, rider } = play(splitHold);
    h.next();
    h.next();
    h.next();
    expect(rider(2)!.gates?.map((g) => g.penalty)).toEqual([0, 2, 50, null]);
  });

  it('keeps a split hold running: whole seconds turning into decimals is not a finish', () => {
    const { h, rider } = play(splitHold);
    h.next();
    h.next(); // 82.37 while status stays on-course
    expect(rider(2)).toMatchObject({ running: true, time: 82.37, total: 84.37 });
    expect(rider(2)!.mark).toBeUndefined();
  });
});

describe('the tick', () => {
  // RULINGS R-31; CONTRACTS §2.6 "On live, a read is not a receipt".
  it('shows a running value from the hydration frozen and stale at once, without an age, and still at its value one tick later', () => {
    const { h, rider, shown } = play(splitHold);
    expect(rider(2)).toMatchObject({ running: true, time: 80, receivedAt: null });
    expect(shown(2)).toEqual({ seconds: 80, ticking: false, stale: true, ageMs: null });
    h.clock.advance(TICK_MS);
    expect(shown(2)).toEqual({ seconds: 80, ticking: false, stale: true, ageMs: null });
  });

  it('ticks a running value from a stream message after the hydration and stops 3 s past its receipt', () => {
    const { h, shown } = play(splitHold);
    h.next(); // 81 in attempt.updated, received now
    const received = h.clock.now();
    expect(shown(2)).toEqual({ seconds: 81, ticking: true, stale: false, ageMs: 0 });
    h.clock.advance(TICK_MS);
    expect(shown(2).seconds).toBeCloseTo(81 + TICK_MS / 1000, 5);
    h.clock.advance(RUNNING_STALE_AFTER_MS); // deadline + one tick, no step
    expect(h.clock.now() - received).toBe(RUNNING_STALE_AFTER_MS + TICK_MS);
    expect(shown(2)).toEqual({ seconds: 81, ticking: false, stale: true, ageMs: RUNNING_STALE_AFTER_MS + TICK_MS });
  });

  it('advances between two pushes on the Clock and snaps to each new running value', () => {
    const { h, shown } = play(splitHold);
    h.next(); // 81, received now
    h.clock.advance(500);
    expect(shown(2).seconds).toBeCloseTo(81.5, 5);
    h.next(); // 82.37, received now
    expect(shown(2)).toMatchObject({ seconds: 82.37, ageMs: 0 });
    h.clock.advance(TICK_MS);
    expect(shown(2).seconds).toBeCloseTo(82.37 + TICK_MS / 1000, 5);
  });

  it('stops the instant status leaves on-course, before any finish time arrives', () => {
    const { h, rider, shown } = play(splitHold);
    for (let i = 0; i < 6; i++) h.next(); // status finished; the outcome is still the last running value
    expect(rider(2)).toMatchObject({ running: false, time: 84 });
    expect(shown(2)).toMatchObject({ seconds: 84, ticking: false });
    h.clock.advance(TICK_MS);
    expect(shown(2).seconds).toBe(84);
    h.next(); // the duration
    expect(rider(2)).toMatchObject({ running: false, time: 85.12, penalty: 52, total: 137.12 });
  });

  it('freezes at the last value and shows it as stale 3 s plus one tick after its receipt, with its age from receipt', () => {
    const { h, shown } = play(stalled);
    h.next(); // 61, received now; then only heartbeats
    const received = h.clock.now();
    h.clock.advance(RUNNING_STALE_AFTER_MS - TICK_MS);
    expect(shown(5)).toMatchObject({ ticking: true, stale: false });
    h.clock.advance(2 * TICK_MS); // deadline + one tick, no step
    expect(h.clock.now() - received).toBe(RUNNING_STALE_AFTER_MS + TICK_MS);
    expect(shown(5)).toEqual({ seconds: 61, ticking: false, stale: true, ageMs: RUNNING_STALE_AFTER_MS + TICK_MS });
    h.clock.advance(10 * TICK_MS);
    expect(shown(5)).toMatchObject({ seconds: 61, stale: true, ageMs: RUNNING_STALE_AFTER_MS + 11 * TICK_MS });
  });

  it('ages a running value from its own receipt: a judged gate after it stamps nothing (CO L65)', () => {
    const { h, shown } = play(splitHold);
    h.next();
    h.next(); // 82.37, received now
    const received = h.clock.now();
    h.next(); // a judged gate on the same Attempt, 1 s later: no new running value
    h.clock.advance(RUNNING_STALE_AFTER_MS); // no step
    expect(h.clock.now() - received).toBe(RUNNING_STALE_AFTER_MS + TICK_MS);
    expect(shown(2)).toEqual({ seconds: 82.37, ticking: false, stale: true, ageMs: RUNNING_STALE_AFTER_MS + TICK_MS });
  });

  it('stays frozen through heartbeats that carry no running value', () => {
    const { h, shown } = play(stalled);
    h.next();
    h.next(); // a heartbeat, 15 s later
    expect(shown(5)).toMatchObject({ seconds: 61, ticking: false, stale: true, ageMs: 15_000 });
  });
});

describe('finishers and leaves', () => {
  it('keeps a finisher with its result exactly as long as the set lists it', () => {
    const { h, rider } = play(splitHold);
    expect(rider(1)).toMatchObject({ running: false, time: 95.5, penalty: 2, total: 97.5 });
    h.clock.advance(60_000);
    expect(rider(1)).toBeDefined();
    for (let i = 0; i < 5; i++) h.next(); // the set drops bib 1
    expect(rider(1)).toBeUndefined();
    h.clock.advance(60_000);
    expect(rider(1)).toBeUndefined();
  });

  it('keeps the next finisher until the set drops it, then lists the rest', () => {
    const { h, rider, view } = play(splitHold);
    for (let i = 0; i < 7; i++) h.next();
    expect(rider(2)).toMatchObject({ running: false });
    h.next(); // 20 s later the set drops bib 2
    expect(view().riders.map((r) => r.bib)).toEqual([3]);
  });

  it('shows left-without-finish as gone from the course with no mark, and a mark only once status carries it', () => {
    const { h, rider, view } = play(leave);
    const row = () => {
      const sel = selectResults(h.store.getState(), 'K1M_1', { catId: null, query: '', showOnlyFavorites: false });
      if (sel.results.kind !== 'list') throw new Error('no list');
      return sel.results.view.rows.find((r) => r.row.bib === '7')!.row;
    };
    h.next();
    h.next(); // left-without-finish, still in the set
    expect(rider(7)).toBeUndefined();
    expect(view().riders.some((r) => r.mark !== undefined)).toBe(false);
    expect(row().mark).toBeUndefined();
    h.next(); // the set without it
    expect(view().riders).toEqual([]);
    expect(row().mark).toBeUndefined();
    h.next(); // DNF as status
    expect(row().mark).toBe('DNF');
  });
});
