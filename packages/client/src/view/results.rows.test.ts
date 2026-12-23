/**
 * What a row of the results is made of: a row whose boat, entry and standing did not change is the
 * object it was, so a page that selects the results again for a frame that touched one boat gets
 * every other row back by identity, without comparing the rows.
 */
import { describe, expect, it } from 'vitest';
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { createEventStore } from '../store/eventStore';
import { createI18n } from '../i18n/createI18n';
import { cs } from '../i18n/cs';
import { known } from '../test/builders';
import { BUSY_EVENT_ID, OPEN_PHASE, busyHydration } from '../test/busyEvent';
import { selectResults } from './results';

const choices = { catId: null, club: null, query: '', showOnlyFavorites: false } as const;
const i18n = createI18n('cs', cs);

function rowsOf(state: ReturnType<ReturnType<typeof createEventStore>['getState']>, isFavorite?: (entryId: string) => boolean) {
  const selected = selectResults(state, OPEN_PHASE, { ...choices, isFavorite }, i18n).results;
  if (selected.kind !== 'list') throw new Error('no list');
  return selected.view.rows;
}

function busyStore() {
  const store = createEventStore();
  store.reset(BUSY_EVENT_ID);
  store.hydrate(BUSY_EVENT_ID, busyHydration());
  return store;
}

const finish = (bib: string, seq: number) =>
  ({
    type: 'attempt.updated',
    seq,
    attemptId: `${OPEN_PHASE}:${bib}`,
    fields: { outcome: known({ kind: 'duration', runSeconds: 95, penaltySeconds: 2, totalSeconds: 97 }) },
  }) as unknown as PublicStreamMessage;

describe('the rows of the results selected again', () => {
  it('are the same objects for every boat the frame did not touch', () => {
    const store = busyStore();
    const before = rowsOf(store.getState());
    store.apply(BUSY_EVENT_ID, finish('10', 101));
    const after = rowsOf(store.getState());
    expect(after).toHaveLength(80);
    const changed = after.filter((row, i) => row !== before[i]);
    expect(changed.map((r) => r.bib)).toEqual([10]);
  });

  it('are the same objects when nothing at all changed', () => {
    const store = busyStore();
    const before = rowsOf(store.getState());
    expect(rowsOf(store.getState()).every((row, i) => row === before[i])).toBe(true);
  });

  it('change for the boats whose star changed, and for those only', () => {
    const store = busyStore();
    const before = rowsOf(store.getState(), () => false);
    const after = rowsOf(store.getState(), (id) => id === 'e12');
    expect(after.filter((row, i) => row !== before[i]).map((r) => r.bib)).toEqual([12]);
  });

  it.each([
    ['a phase', { type: 'phase.updated', seq: 102, phaseId: 'C03_R2', fields: { status: known('paused') } }],
    ['an entry', { type: 'entry.updated', seq: 103, entryId: 'e3007', fields: { club: known('Another club') } }],
    ['a class', { type: 'class.updated', seq: 104, classId: 'C03', fields: { name: known('Another name') } }],
  ])('are the same objects after a message about %s of another class', (_what, message) => {
    const store = busyStore();
    const before = rowsOf(store.getState());
    store.apply(BUSY_EVENT_ID, message as unknown as PublicStreamMessage);
    expect(rowsOf(store.getState()).every((row, i) => row === before[i])).toBe(true);
  });

  it('are the same objects after a standing of another class changed', () => {
    const store = busyStore();
    const before = rowsOf(store.getState());
    const standing = JSON.parse(JSON.stringify(store.getState().standings.get('C03_R2:phase'))) as { entries: { behindSeconds: number }[] };
    standing.entries[3]!.behindSeconds = 77;
    store.apply(BUSY_EVENT_ID, { type: 'standing.updated', seq: 105, standing } as unknown as PublicStreamMessage);
    expect(rowsOf(store.getState()).every((row, i) => row === before[i])).toBe(true);
  });

  it('change, after a standing of this phase changed, for exactly the boats whose rank or gap changed', () => {
    const store = busyStore();
    const before = rowsOf(store.getState());
    // The service sends the whole standing again, parsed afresh: every entry of it is a new object.
    const standing = JSON.parse(JSON.stringify(store.getState().standings.get(`${OPEN_PHASE}:phase`))) as {
      entries: { entryId: string; rank: number; behindSeconds: number }[];
    };
    standing.entries.find((e) => e.entryId === 'e12')!.behindSeconds = 55;
    standing.entries.find((e) => e.entryId === 'e13')!.rank = 40;
    store.apply(BUSY_EVENT_ID, { type: 'standing.updated', seq: 106, standing } as unknown as PublicStreamMessage);
    const after = rowsOf(store.getState());
    expect(after).toHaveLength(80);
    expect(after.filter((row, i) => row !== before[i]).map((r) => r.bib)).toEqual([12, 13]);
  });
});
