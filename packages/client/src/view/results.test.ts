/**
 * @vitest-environment node
 *
 * Tier 3: the results table of the open race from the store (CO L41, L50,
 * L54, L57, L58, L68-L71, L74, L81, L84-L89, L114, L116, L117; #277 choices
 * 4, 5, 8), on synthetic fixtures (RULINGS R-27).
 */
import { describe, expect, it } from 'vitest';
import type { Observed } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import final from '../fixture/fixtures/slalom-final-categories-retraction.json';
import twoRuns from '../fixture/fixtures/slalom-two-runs-marks.json';
import { attempt, entry, fixture, known, notYet, phase, reads, standing } from '../test/builders';
import type { ResultRowView } from './types';
import { roundProgress, selectResults as selectResultsIn, type TableChoices } from './results';
import { CZECH } from '../i18n';

const selectResults = (...args: [Parameters<typeof selectResultsIn>[0], string, TableChoices]) => selectResultsIn(...args, CZECH);

const NONE: TableChoices = { catId: null, query: '', showOnlyFavorites: false };

function rows(sel: ReturnType<typeof selectResults>): ResultRowView[] {
  if (sel.results.kind !== 'list') throw new Error(`no list: ${sel.results.kind}`);
  return sel.results.view.rows;
}
const bibs = (sel: ReturnType<typeof selectResults>) => rows(sel).map((r) => String(r.row.bib));
const row = (sel: ReturnType<typeof selectResults>, bib: string) => {
  const found = rows(sel).find((r) => String(r.row.bib) === bib);
  if (!found) throw new Error(`no row of bib ${bib}`);
  return found.row;
};
const value = (o: Observed<number> | undefined) => (o?.state === 'known' ? o.value : null);
const finalState = () => createHarness(final);

describe('a single-run race: rows as the Standing delivers them', () => {
  it('keeps the delivered order, not the time order, unplaced entries last', () => {
    const sel = selectResults(finalState().store.getState(), 'f-31', NONE);
    // 18 is delivered after 17 on a tied rank although its run time is lower; 21 (non-ranked) has the
    // fastest total and 19 none: a client sorting by time moves them.
    expect(bibs(sel)).toEqual(['11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23']);
    expect(sel.results.kind === 'list' && sel.results.view.columns).toBe('single');
  });

  it('keeps the delivered order where a rank disagrees with it, never sorting the rows by rank (CO L41, L87)', () => {
    // An order-disagreement (CONTRACTS §5 step 7) never reorders the Standing: the client shows
    // the entries as delivered, each with its delivered rank.
    const delivered = standing('s', 'x-1', ['e1', 'e2', 'e3']);
    delivered.entries[1]!.rank = 3;
    delivered.entries[2]!.rank = 2;
    const h = createHarness(
      fixture(
        reads({
          phases: [phase('x-1')],
          entries: [entry('e1'), entry('e2'), entry('e3')],
          attempts: [attempt('x-1', '1'), attempt('x-1', '2'), attempt('x-1', '3')],
          standings: [delivered],
        }),
      ),
    );
    const sel = selectResults(h.store.getState(), 'x-1', NONE);
    expect(bibs(sel)).toEqual(['1', '2', '3']);
    expect(rows(sel).map((r) => value(r.row.rank))).toEqual([1, 3, 2]);
  });

  it('shows the rank as delivered and none for an entry delivered with rank null', () => {
    const sel = selectResults(finalState().store.getState(), 'f-31', NONE);
    expect(['11', '17', '18', '19', '20'].map((b) => value(row(sel, b).rank))).toEqual([1, 7, 7, 9, 10]);
    for (const b of ['21', '22', '23']) expect(row(sel, b).rank.state).not.toBe('known');
  });

  it('shows time, penalty, total and behind of a timed row; the competitor from the Entry', () => {
    const r = row(selectResults(finalState().store.getState(), 'f-31', NONE), '13');
    expect(r).toMatchObject({ name: 'GAMA Cyril', club: 'Club Gama', categoryTag: 'SEN' });
    expect(r.runs).toEqual([expect.objectContaining({ time: 90, penalty: 2 })]);
    expect(value(r.result)).toBe(92);
    expect(value(r.diff)).toBe(2);
  });

  it('shows the mark of a no-result row and no time', () => {
    const r = row(selectResults(finalState().store.getState(), 'f-31', NONE), '22');
    expect(r.mark).toBe('DNF');
    expect(r.runs.every((c) => c.time === null || c.time === undefined)).toBe(true);
    expect(r.result.state).not.toBe('known');
  });

  it('shows non-ranked as timed without a rank, and RAL where its placement puts it', () => {
    const sel = selectResults(finalState().store.getState(), 'f-31', NONE);
    expect(row(sel, '21')).toMatchObject({ mark: 'NR', runs: [expect.objectContaining({ time: 87 })] });
    expect(row(sel, '21').rank.state).not.toBe('known');
    expect(row(sel, '20').mark).toBe('RAL');
    expect(value(row(sel, '20').rank)).toBe(10);
  });

  it('shows a placed untimed row with its rank and no time, never 0.00 or 100.00', () => {
    const r = row(selectResults(finalState().store.getState(), 'f-31', NONE), '19');
    expect(value(r.rank)).toBe(9);
    expect(r.result.state).not.toBe('known');
    expect(r.runs.map((c) => c.time ?? null)).toEqual([null]);
    expect(r.diff).toBeUndefined();
  });

  it('shows a mark at once, whatever time the row carried, while a half-correction stands as delivered', () => {
    const h = finalState();
    h.next(); // bib 13: dsq on the Attempt; the standing still ranks it 3rd with its time
    const sel = selectResults(h.store.getState(), 'f-31', NONE);
    const r = row(sel, '13');
    expect(r.mark).toBe('DSQ');
    expect(r.runs.some((c) => c.time === 90 || c.time === 92)).toBe(false);
    expect(r.result.state).not.toBe('known');
    expect(value(r.rank)).toBe(3);
    // As today's results table: a marked row keeps its rank and gets no podium look.
    expect(r.podium).toBeUndefined();
    h.next(); // the standing without it
    const after = selectResults(h.store.getState(), 'f-31', NONE);
    expect(bibs(after).slice(-4)).toEqual(['13', '21', '22', '23']);
    expect(row(after, '13').rank.state).not.toBe('known');
  });

  it('shows a retraction at once: the time gone, then the entry out of the placed standing', () => {
    const h = finalState();
    h.next();
    h.next();
    h.next(); // bib 12: finish retracted on the Attempt
    const r = row(selectResults(h.store.getState(), 'f-31', NONE), '12');
    expect(r.runs.map((c) => c.time ?? null)).toEqual([null]);
    expect(r.result.state).not.toBe('known');
    h.next(); // the standing without it
    const after = selectResults(h.store.getState(), 'f-31', NONE);
    expect(row(after, '12').rank.state).not.toBe('known');
    expect(bibs(after).indexOf('12')).toBeGreaterThan(bibs(after).indexOf('20'));
  });

  it('shows an athlete as running when the server states it (contradicted finish), without a rank', () => {
    const h = createHarness(
      fixture(
        reads({
          phases: [phase('x-1')],
          entries: [entry('e1')],
          attempts: [attempt('x-1', '1', { status: known('finished'), outcome: known({ kind: 'duration', runSeconds: 90, penaltySeconds: 0, totalSeconds: 90 }), placement: known({ rank: 1, order: 1 }) })],
          standings: [
            {
              standingKey: 's', classId: 'K1M', scope: { kind: 'phase', phaseId: 'x-1' }, ageCategoryId: null, asOf: '2026-09-19T09:00:00.000Z',
              entries: [{ entryId: 'e1', bib: '1', rank: 1, order: 1, result: { kind: 'duration', runSeconds: 90, penaltySeconds: 0, totalSeconds: 90 }, behindSeconds: 0, provisional: false, underReview: false }],
            },
          ],
        }),
        [{ seq: 101, type: 'attempt.updated', attemptId: 'x-1:1', fields: { status: known('on-course'), outcome: known({ kind: 'running', elapsedSeconds: 91, penaltySeconds: 0 }), placement: notYet } }],
      ),
    );
    h.runAll();
    const r = row(selectResults(h.store.getState(), 'x-1', NONE), '1');
    expect(r.running).toBe(true);
    expect(r.result.state).not.toBe('known');
  });
});

describe('the category filter', () => {
  it("offers the class's age categories present in the race", () => {
    const sel = selectResults(finalState().store.getState(), 'f-31', NONE);
    expect(sel.categories).toEqual([
      { id: 'U23', label: 'Do 23 let' },
      { id: 'SEN', label: 'Senioři' },
    ]);
  });

  it('offers a category the class does not list once its Standing arrives, labelled by its id, after the listed ones', () => {
    const state = finalState().store.getState();
    const [classId, cls] = [...state.classes].find(([, c]) => c.ageCategories.state === 'known')!;
    const listed = cls.ageCategories.state === 'known' ? cls.ageCategories.value : [];
    // The class lists only SEN; the entries carry U23 too, whose Standing is published.
    const unlisted = { ...cls, ageCategories: { ...cls.ageCategories, value: listed.filter((c) => c.ageCategoryId === 'SEN') } };
    const sel = selectResults({ ...state, classes: new Map([...state.classes, [classId, unlisted]]) }, 'f-31', { ...NONE, catId: 'U23' });
    expect(sel.categories).toEqual([
      { id: 'SEN', label: 'Senioři' },
      { id: 'U23', label: 'U23' },
    ]);
    expect(sel.catId).toBe('U23');
  });

  it("shows the category's Standing as delivered: its own ranks, its unplaced entries after the placed", () => {
    const sel = selectResults(finalState().store.getState(), 'f-31', { ...NONE, catId: 'U23' });
    expect(sel.catId).toBe('U23');
    expect(bibs(sel)).toEqual(['12', '14', '15', '16', '17', '18', '21']);
    // 17 and 18 are tied on class rank 7; the category standing numbers them 5 and 6.
    expect(rows(sel).map((r) => value(r.row.rank))).toEqual([1, 2, 3, 4, 5, 6, null]);
    expect(value(row(sel, '14').diff)).toBe(1.5);
  });

  it('keeps the class standing as the "all" of the filter', () => {
    const sel = selectResults(finalState().store.getState(), 'f-31', { ...NONE, catId: null });
    expect(rows(sel)).toHaveLength(13);
  });

  it('ignores a category the race does not have', () => {
    const sel = selectResults(finalState().store.getState(), 'f-31', { ...NONE, catId: 'U15' });
    expect(sel.catId).toBeNull();
    expect(rows(sel)).toHaveLength(13);
  });
});

/** Four boats of three clubs in one Phase; the club names sort differently in Czech and in code-point order. */
function clubRace() {
  const clubs: Record<string, string> = { e1: 'Zlín', e2: 'Česká', e3: 'Zlín', e4: 'Břeh' };
  return createHarness(
    fixture(
      reads({
        phases: [phase('x-1')],
        entries: Object.entries(clubs).map(([id, c]) => entry(id, { club: known(c) })),
        attempts: ['1', '2', '3', '4'].map((bib) => attempt('x-1', bib)),
        standings: [standing('s', 'x-1', ['e1', 'e2', 'e3', 'e4'])],
      }),
    ),
  ).store.getState();
}

describe('the club filter', () => {
  it('offers the clubs of the shown standing once each, in Czech order', () => {
    expect(selectResults(clubRace(), 'x-1', NONE).clubs).toEqual(['Břeh', 'Česká', 'Zlín']);
  });

  it("offers the clubs of the chosen category's standing, not of the whole class", () => {
    const sel = selectResults(finalState().store.getState(), 'f-31', { ...NONE, catId: 'U23' });
    const whole = selectResults(finalState().store.getState(), 'f-31', NONE);
    expect(sel.clubs).toHaveLength(7);
    expect(whole.clubs).toHaveLength(13);
    expect(whole.clubs).toEqual(expect.arrayContaining(sel.clubs));
  });

  it('shows only the boats of the club and keeps the rank the race delivered', () => {
    const state = clubRace();
    const sel = selectResults(state, 'x-1', { ...NONE, club: 'Zlín' });
    expect(bibs(sel)).toEqual(['1', '3']);
    expect(rows(sel).map((r) => value(r.row.rank))).toEqual([1, 3]);
  });

  it('counts the rows of the standing before the filter, so the footer can say how many are shown', () => {
    const sel = selectResults(clubRace(), 'x-1', { ...NONE, club: 'Břeh' });
    expect(sel.results.kind === 'list' && sel.results.total).toBe(4);
    expect(rows(sel)).toHaveLength(1);
  });

  it('applies together with the search and with favourites only', () => {
    const state = clubRace();
    expect(bibs(selectResults(state, 'x-1', { ...NONE, club: 'Zlín', query: '3' }))).toEqual(['3']);
    const isFavorite = (entryId: string) => entryId === 'e2' || entryId === 'e3';
    expect(bibs(selectResults(state, 'x-1', { ...NONE, club: 'Zlín', showOnlyFavorites: true, isFavorite }))).toEqual(['3']);
  });

  it('shows no rows for a club the class has nobody of, and still lists the clubs there are', () => {
    const sel = selectResults(clubRace(), 'x-1', { ...NONE, club: 'Jinde' });
    expect(rows(sel)).toEqual([]);
    expect(sel.clubs).toEqual(['Břeh', 'Česká', 'Zlín']);
  });
});

describe('a two-run race', () => {
  const pair = () => selectResults(createHarness(twoRuns).store.getState(), 'b-2', NONE);

  it('shows the pair standing in delivered order with both runs side by side', () => {
    const sel = pair();
    expect(sel.results.kind === 'list' && sel.results.view.columns).toBe('pair');
    expect(bibs(sel)).toEqual(['1', '2', '3', '4', '5']);
    expect(rows(sel).map((r) => value(r.row.rank))).toEqual([1, 2, 3, 4, null]);
  });

  it('takes the counting run from countingRun, not from comparing the totals', () => {
    const r = row(pair(), '3'); // run 1 85.00, run 2 84.00, countingRun 1
    expect(r.runs[0]).toMatchObject({ time: 85, best: true });
    expect(r.runs[1]).toMatchObject({ time: 84, penalty: 4 });
    expect(r.runs[1]?.best).toBeFalsy();
    expect(value(r.result)).toBe(85);
  });

  it('marks run 2 as counting when countingRun says 2, run 1 not (CO L85)', () => {
    const r = row(pair(), '1'); // run 1 82.00, run 2 79.00, countingRun 2
    expect(r.runs[1]).toMatchObject({ time: 79, best: true });
    expect(r.runs[0]).toMatchObject({ time: 82 });
    expect(r.runs[0]?.best).toBeFalsy();
  });

  it('reads a second-run mark as run 2 only; the combined result stays from pairTotal', () => {
    const r = row(pair(), '2');
    expect(r.runs[1]).toMatchObject({ mark: 'DSQ' });
    expect(r.runs[0]).toMatchObject({ time: 81, best: true });
    expect(r.mark).toBeUndefined();
    expect(value(r.result)).toBe(81);
    expect(value(r.rank)).toBe(2);
    expect(row(pair(), '4').runs[0]).toMatchObject({ mark: 'DNS' });
    expect(value(row(pair(), '4').result)).toBe(90);
  });

  it("shows the second Phase's phase standing while its siblingPhaseId is null; no pair standing is expected", () => {
    const sel = selectResults(createHarness(twoRuns).store.getState(), 'c-2', NONE);
    expect(sel.results.kind === 'list' && sel.results.view.columns).toBe('pair');
    expect(bibs(sel)).toEqual(['21', '22']);
    expect(rows(sel).map((r) => value(r.row.result))).toEqual([98, 101]);
    expect(row(sel, '21').runs[1]).toMatchObject({ time: 100, best: false });
  });
});

describe('search and the progress count', () => {
  it('filters the rows by name, club or bib, as today', () => {
    const s = finalState().store.getState();
    expect(bibs(selectResults(s, 'f-31', { ...NONE, query: 'beta' }))).toEqual(['12']);
    expect(bibs(selectResults(s, 'f-31', { ...NONE, query: 'club zeta' }))).toEqual(['16']);
    expect(bibs(selectResults(s, 'f-31', { ...NONE, query: '17' }))).toEqual(['17']);
  });

  it('filters favourites only when asked', () => {
    const s = finalState().store.getState();
    const isFavorite = (entryId: string) => entryId === 'e-14';
    expect(bibs(selectResults(s, 'f-31', { ...NONE, showOnlyFavorites: true, isFavorite }))).toEqual(['14']);
    expect(rows(selectResults(s, 'f-31', { ...NONE, isFavorite }))).toHaveLength(13);
  });

  it("derives finished of total from the Attempts' status, with the round as today", () => {
    const h = finalState();
    const progress = (catId: string | null = null) => {
      const sel = selectResults(h.store.getState(), 'f-31', { ...NONE, catId });
      return sel.results.kind === 'list' ? sel.results.progress : null;
    };
    expect(progress()).toBe('Finále · 12 z 13 v cíli');
    expect(progress('U23')).toBe('Finále · 7 z 7 v cíli');
    h.runAll(); // bib 12 retracted
    expect(progress()).toBe('Finále · 11 z 13 v cíli');
  });

  it('counts a two-run round as today: finishers of run 2 of every boat on either run', () => {
    expect(roundProgress(createHarness(twoRuns).store.getState(), 'b-2', null)).toEqual({ done: 4, total: 5 });
    const sel = selectResults(createHarness(twoRuns).store.getState(), 'b-2', NONE);
    expect(sel.results.kind === 'list' && sel.results.progress).toBe('po 2. jízdě · 4 z 5 v cíli');

    const done = { status: known('finished' as const) };
    const s = createHarness(
      fixture(
        reads({
          phases: [
            phase('r-1', { pair: { role: 'first', siblingPhaseId: 'r-2', combination: 'best' } }),
            phase('r-2', { pair: { role: 'second', siblingPhaseId: 'r-1', combination: 'best' } }),
          ],
          entries: [entry('e1'), entry('e2'), entry('e3')],
          attempts: [
            attempt('r-1', '1', done), attempt('r-1', '2', done), attempt('r-1', '3', done),
            attempt('r-2', '1', done), attempt('r-2', '2'),
          ],
        }),
      ),
    ).store.getState();
    expect(roundProgress(s, 'r-2', null)).toEqual({ done: 1, total: 3 });
  });
});

/** One finished run of bib 1 in a one-run race, placed first, with the given Phase status. */
function placedRace(status: 'official' | 'unofficial', messages: Parameters<typeof fixture>[1] = []) {
  const duration = (runSeconds: number) => ({ kind: 'duration' as const, runSeconds, penaltySeconds: 0, totalSeconds: runSeconds });
  return createHarness(
    fixture(
      reads({
        phases: [phase('x-1', { status: known(status) })],
        entries: [entry('e1')],
        attempts: [attempt('x-1', '1', { status: known('finished'), outcome: known(duration(90)), placement: known({ rank: 1, order: 1 }) })],
        standings: [
          {
            standingKey: 's', classId: 'K1M', scope: { kind: 'phase', phaseId: 'x-1' }, ageCategoryId: null, asOf: '2026-09-19T09:00:00.000Z',
            entries: [{ entryId: 'e1', bib: '1', rank: 1, order: 1, result: duration(90), behindSeconds: 0, provisional: false, underReview: false }],
          },
        ],
      }),
      messages,
    ),
  );
}

describe('after the Phase is official (CO L44, L117)', () => {
  it('still applies and shows a field change: no Phase.status is final', () => {
    const h = placedRace('official', [
      {
        seq: 101, type: 'attempt.updated', attemptId: 'x-1:1',
        fields: { outcome: known({ kind: 'duration', runSeconds: 88, penaltySeconds: 0, totalSeconds: 88 }) },
      },
    ]);
    expect(row(selectResults(h.store.getState(), 'x-1', NONE), '1').runs.map((c) => c.time)).toEqual([90]);
    h.runAll();
    expect(h.store.getState().phases.get('x-1')?.status).toEqual(known('official'));
    expect(row(selectResults(h.store.getState(), 'x-1', NONE), '1').runs.map((c) => c.time)).toEqual([88]);
  });

  it('stops showing the old result on a new run generation, as if that run had not happened', () => {
    const h = placedRace('unofficial', [
      {
        seq: 101, type: 'attempt.updated', attemptId: 'x-1:1',
        fields: { run: known(2), status: notYet, outcome: notYet, placement: notYet },
      },
    ]);
    expect(row(selectResults(h.store.getState(), 'x-1', NONE), '1').runs.map((c) => c.time)).toEqual([90]);
    h.runAll();
    expect(h.store.getState().attempts.get('x-1:1')?.run).toEqual(known(2));
    const r = row(selectResults(h.store.getState(), 'x-1', NONE), '1');
    expect(r.runs.map((c) => c.time ?? null)).toEqual([null]);
    expect(r.result.state).not.toBe('known');
    expect(r.running).not.toBe(true);
  });
});
