/**
 * @vitest-environment node
 *
 * Tier 3: the start list of the open race from the store (CO L50, L52, L57,
 * L322), on synthetic fixtures (RULINGS R-27).
 */
import { describe, expect, it } from 'vitest';
import { createHarness } from '../fixture/harness';
import final from '../fixture/fixtures/slalom-final-categories-retraction.json';
import twoRuns from '../fixture/fixtures/slalom-two-runs-marks.json';
import removed from '../fixture/fixtures/slalom-competitor-and-race-removed.json';
import { attempt, entry, fixture, known, notYet, phase, reads } from '../test/builders';
import { selectStartlist } from './startlist';
import type { TableChoices } from './results';

const NONE: TableChoices = { catId: null, query: '', showOnlyFavorites: false };

/** Local HH:MM of an instant, as the table formats it. */
function hhmm(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

describe('start list', () => {
  it("lists the Phase's Attempts in start order with bib, competitor, club, category tag and scheduled start", () => {
    const list = selectStartlist(createHarness(final).store.getState(), 'f-31', NONE);
    expect(list).not.toBeNull();
    expect(list!.total).toBe(13);
    expect(list!.filtered).toBe(false);
    expect(list!.view.start).toBe('single');
    expect(list!.view.rows.map((r) => r.bib)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);
    expect(list!.view.rows[0]).toMatchObject({
      order: 1,
      name: 'ALFA Adam',
      club: 'Club Alfa',
      categoryTag: 'SEN',
      starts: [hhmm('2026-10-10T10:00:00+02:00')],
    });
  });

  it('orders by startOrder, not by bib or by delivery', () => {
    const s = createHarness(
      fixture(
        reads({
          phases: [phase('x-1')],
          entries: [entry('e1'), entry('e2'), entry('e3')],
          attempts: [
            attempt('x-1', '1', { startOrder: known(3) }),
            attempt('x-1', '2', { startOrder: known(1) }),
            attempt('x-1', '3', { startOrder: known(2) }),
          ],
        }),
      ),
    ).store.getState();
    expect(selectStartlist(s, 'x-1', NONE)!.view.rows.map((r) => [r.order, r.bib])).toEqual([
      [1, 2],
      [2, 3],
      [3, 1],
    ]);
  });

  it('carries no birth data: no screen shows it (CO L336)', () => {
    const s = createHarness(
      fixture(
        reads({
          phases: [phase('x-1')],
          entries: [
            entry('e1', { members: known([{ givenName: 'A', familyName: 'One', birthYear: 2004, externalId: null }]) }),
            entry('e2', { members: known([{ givenName: 'B', familyName: 'Two', birthDate: '2003-05-17', externalId: null }]) }),
          ],
          attempts: [attempt('x-1', '1'), attempt('x-1', '2')],
        }),
      ),
    ).store.getState();
    const rows = selectStartlist(s, 'x-1', NONE)!.view.rows;
    for (const r of rows) expect(r).not.toHaveProperty('birth');
  });

  it('drops a removed Attempt', () => {
    const h = createHarness(removed);
    const phaseId = 'K1M_BR1';
    const before = selectStartlist(h.store.getState(), phaseId, NONE)!.view.rows.map((r) => r.bib);
    expect(before).toContain(2);
    h.runAll();
    const after = selectStartlist(h.store.getState(), phaseId, NONE);
    expect(after?.view.rows.map((r) => r.bib) ?? []).not.toContain(2);
  });

  it('follows the Attempt to the entry it points at now', () => {
    const h = createHarness(
      fixture(
        reads({
          phases: [phase('x-1')],
          entries: [entry('e1', { displayName: known('FIRST Name') }), entry('e9', { displayName: known('OTHER Name') })],
          attempts: [attempt('x-1', '1')],
        }),
        [{ seq: 101, type: 'attempt.updated', attemptId: 'x-1:1', fields: { entry: known({ entryId: 'e9' }) } }],
      ),
    );
    expect(selectStartlist(h.store.getState(), 'x-1', NONE)!.view.rows[0]!.name).toBe('FIRST Name');
    h.runAll();
    expect(selectStartlist(h.store.getState(), 'x-1', NONE)!.view.rows[0]!.name).toBe('OTHER Name');
  });

  it('is the list of the run that is open or next for a pair', () => {
    // b-1 is unofficial, b-2 running: the second run's list.
    const s = createHarness(twoRuns).store.getState();
    expect(selectStartlist(s, 'b-2', NONE)!.view.rows[0]!.starts).toHaveLength(2);

    const pair = (firstStatus: 'running' | 'official', secondStatus: 'scheduled' | 'running') =>
      createHarness(
        fixture(
          reads({
            phases: [
              phase('r-1', { pair: { role: 'first', siblingPhaseId: 'r-2', combination: 'best' }, status: known(firstStatus) }),
              phase('r-2', { pair: { role: 'second', siblingPhaseId: 'r-1', combination: 'best' }, status: known(secondStatus) }),
            ],
            entries: [entry('e1'), entry('e2')],
            attempts: [attempt('r-1', '1'), attempt('r-1', '2'), attempt('r-2', '2', { scheduledStart: notYet })],
          }),
        ),
      ).store.getState();
    expect(selectStartlist(pair('running', 'scheduled'), 'r-2', NONE)!.view.rows.map((r) => r.bib)).toEqual([1, 2]);
    expect(selectStartlist(pair('official', 'scheduled'), 'r-2', NONE)!.view.rows.map((r) => r.bib)).toEqual([2]);
    expect(selectStartlist(pair('official', 'running'), 'r-2', NONE)!.view.start).toBe('pair');
  });

  it('carries both start times of a two-run round on every row, as the site showed them before', () => {
    const run1 = '2026-09-19T08:30:00+02:00';
    const run2 = '2026-09-19T10:27:20+02:00';
    const s = createHarness(
      fixture(
        reads({
          phases: [
            phase('r-1', { pair: { role: 'first', siblingPhaseId: 'r-2', combination: 'best' }, scheduledStart: known(run1) }),
            phase('r-2', { pair: { role: 'second', siblingPhaseId: 'r-1', combination: 'best' }, scheduledStart: known(run2) }),
          ],
          entries: [entry('e1'), entry('e2')],
          attempts: [
            attempt('r-1', '1', { scheduledStart: known(run1) }),
            attempt('r-1', '2', { scheduledStart: known(run1) }),
            attempt('r-2', '1', { scheduledStart: known(run2) }),
            attempt('r-2', '2', { scheduledStart: known(run2) }),
          ],
        }),
      ),
    ).store.getState();
    for (const open of ['r-2', 'r-1']) {
      const list = selectStartlist(s, open, NONE)!;
      expect(list.view.start).toBe('pair');
      expect(list.view.rows.map((r) => r.starts)).toEqual([
        [hhmm(run1), hhmm(run2)],
        [hhmm(run1), hhmm(run2)],
      ]);
    }
  });

  it('filters by search and favourites as today; null when the race has no Attempts', () => {
    const s = createHarness(final).store.getState();
    const searched = selectStartlist(s, 'f-31', { ...NONE, query: 'gama' })!;
    expect(searched.view.rows.map((r) => r.bib)).toEqual([13]);
    expect(searched).toMatchObject({ total: 13, filtered: true });
    const favs = selectStartlist(s, 'f-31', { ...NONE, showOnlyFavorites: true, isFavorite: (id) => id === 'e-20' })!;
    expect(favs.view.rows.map((r) => r.bib)).toEqual([20]);
    const empty = createHarness(fixture(reads({ phases: [phase('x-1')] }))).store.getState();
    expect(selectStartlist(empty, 'x-1', NONE)).toBeNull();
  });
});

describe('start list club filter', () => {
  const state = () => {
    const clubs: Record<string, string> = { e1: 'Zlín', e2: 'Česká', e3: 'Zlín' };
    return createHarness(
      fixture(
        reads({
          phases: [phase('x-1')],
          entries: Object.entries(clubs).map(([id, c]) => entry(id, { club: known(c) })),
          attempts: [attempt('x-1', '1'), attempt('x-1', '2'), attempt('x-1', '3')],
        }),
      ),
    ).store.getState();
  };

  it('lists the clubs of the whole list in Czech order, whatever is filtered', () => {
    expect(selectStartlist(state(), 'x-1', { ...NONE, club: 'Česká' })!.clubs).toEqual(['Česká', 'Zlín']);
  });

  it('shows only the boats of the club, counts the whole list and says it is filtered', () => {
    const list = selectStartlist(state(), 'x-1', { ...NONE, club: 'Zlín' })!;
    expect(list.view.rows.map((r) => r.bib)).toEqual([1, 3]);
    expect(list.total).toBe(3);
    expect(list.filtered).toBe(true);
  });
});
