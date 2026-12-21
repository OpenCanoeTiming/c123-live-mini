/**
 * @vitest-environment node
 *
 * Tier 3: favourites per event, by competitor, and the highlight of a
 * favourite on course or newly finished with its cooldown on the test Clock
 * (CO L53, L121, L129; #277 choice 9), on synthetic fixtures (RULINGS R-27).
 */
import { describe, expect, it } from 'vitest';
import { createTestClock } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import splitHold from '../fixture/fixtures/slalom-on-course-split-hold.json';
import leave from '../fixture/fixtures/slalom-on-course-left-without-finish.json';
import { attempt, entry, fixture, known, phase, reads, standing } from '../test/builders';
import { FAVOURITE_COOLDOWN_MS, TICK_MS } from './livePolicy';
import {
  courseSnapshot,
  createCooldown,
  favouriteAlerts,
  favouriteEntry,
  loadFavourites,
  saveFavourites,
  toggleFavourite,
} from './favourites';
import { selectResults as selectResultsIn, type TableChoices } from './results';
import { selectStartlist } from './startlist';
import { CZECH } from '../i18n';

const selectResults = (...args: [Parameters<typeof selectResultsIn>[0], string, TableChoices]) => selectResultsIn(...args, CZECH);

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  };
}

const choices = (isFavorite: (entryId: string) => boolean, showOnlyFavorites = false): TableChoices => ({
  catId: null,
  query: '',
  showOnlyFavorites,
  isFavorite,
});

/** One competitor (e2) as bib 2 in run 1 and bib 12 in run 2. */
function twoBibs() {
  return createHarness(
    fixture(
      reads({
        phases: [
          phase('r-1', { status: known('unofficial') }),
          phase('r-2', { status: known('running'), programmeOrder: known(2) }),
        ],
        entries: [entry('e2'), entry('e3')],
        attempts: [attempt('r-1', '2'), attempt('r-1', '3'), attempt('r-2', '12', { entry: known({ entryId: 'e2' }) }), attempt('r-2', '13', { entry: known({ entryId: 'e3' }) })],
        standings: [standing('st-1', 'r-1', ['e2', 'e3'])],
      }),
    ),
  ).store.getState();
}

describe('favourites', () => {
  it('keeps a competitor starred in run 1 a favourite under another bib in run 2', () => {
    const state = twoBibs();
    const entryId = favouriteEntry(state, 'r-1', 2);
    expect(entryId).toBe('e2');
    const fav = toggleFavourite(loadFavourites(memoryStorage(), 'evt_test'), entryId!);
    const list = selectStartlist(state, 'r-2', choices((id) => fav.entryIds.has(id)));
    expect(list!.view.rows.map((r) => [r.bib, r.favorite])).toEqual([
      [12, true],
      [13, false],
    ]);
  });

  it('marks a starred row in the results and keeps it alone under "favourites only"', () => {
    const state = twoBibs();
    const isFav = (id: string) => id === 'e2';
    const sel = selectResults(state, 'r-1', choices(isFav));
    if (sel.results.kind !== 'list') throw new Error('no list');
    expect(sel.results.view.rows.map((r) => [r.row.bib, r.row.favorite, r.row.canFavorite])).toEqual([
      ['2', true, true],
      ['3', false, true],
    ]);
    const only = selectResults(state, 'r-1', choices(isFav, true));
    if (only.results.kind !== 'list') throw new Error('no list');
    expect(only.results.view.rows.map((r) => r.row.bib)).toEqual(['2']);
  });

  it('keeps favourites per event: an entryId reused by another event is not a favourite there', () => {
    const storage = memoryStorage();
    const a = createHarness(splitHold).store.getState();
    const id = favouriteEntry(a, 'K1M_BR1', 2)!;
    expect(id).toBe('e-beta');
    saveFavourites(storage, 'evt_oncourse', toggleFavourite(loadFavourites(storage, 'evt_oncourse'), id));
    expect(loadFavourites(storage, 'evt_oncourse').entryIds.has('e-beta')).toBe(true);
    const b = createHarness(leave).store.getState();
    expect(favouriteEntry(b, 'K1M_1', 7)).toBe('e-beta');
    expect(loadFavourites(storage, 'evt_leave').entryIds.has('e-beta')).toBe(false);
  });

  it('keeps "favourites only" with the event and starts empty without carrying the old site\'s favourites over', () => {
    const storage = memoryStorage();
    storage.setItem('favorites-evt_oncourse', JSON.stringify({ favorites: [{ bib: 2, classId: 'K1M' }], showOnlyFavorites: true }));
    expect(loadFavourites(storage, 'evt_oncourse')).toEqual({ entryIds: new Set(), showOnly: false });
    saveFavourites(storage, 'evt_oncourse', { entryIds: new Set(['e-alfa']), showOnly: true });
    expect(loadFavourites(storage, 'evt_oncourse')).toEqual({ entryIds: new Set(['e-alfa']), showOnly: true });
    expect(loadFavourites(storage, 'evt_leave').showOnly).toBe(false);
  });
});

describe('the highlight of a favourite', () => {
  it('highlights a favourite going on course and finishing, the finish taken from status', () => {
    const h = createHarness(splitHold);
    const isFav = (id: string) => id === 'e-beta';
    let prev = courseSnapshot(h.store.getState());
    const seen: string[] = [];
    h.store.subscribe(() => {
      const next = courseSnapshot(h.store.getState());
      seen.push(...favouriteAlerts(prev, next, isFav, CZECH).map((a) => a.kind));
      prev = next;
    });
    h.next();
    h.next(); // the split hold: no finish
    h.next();
    h.next();
    h.next();
    expect(seen).toEqual([]);
    h.next(); // status finished
    expect(seen).toEqual(['finish']);
  });

  it('highlights a favourite who goes on course', () => {
    const state = createHarness(splitHold).store.getState();
    const before = courseSnapshot(state);
    const after = new Map(before);
    const beta = before.get('K1M_BR1:2')!;
    before.set('K1M_BR1:2', { ...beta, status: 'at-start' });
    const alerts = favouriteAlerts(before, after, (id) => id === 'e-beta', CZECH);
    expect(alerts).toEqual([expect.objectContaining({ kind: 'start', tag: 'start-K1M_BR1:2', title: 'BETA Bruno startuje' })]);
  });

  it('lets one highlight through per tag within the 30 s cooldown, on the Clock', () => {
    const clock = createTestClock({ now: Date.parse('2026-09-19T11:00:00.000Z') });
    const gate = createCooldown(clock);
    expect(gate.allow('finish-x')).toBe(true);
    expect(gate.allow('start-x')).toBe(true);
    clock.advance(FAVOURITE_COOLDOWN_MS - TICK_MS);
    expect(gate.allow('finish-x')).toBe(false);
    clock.advance(2 * TICK_MS);
    expect(gate.allow('finish-x')).toBe(true);
  });
});
