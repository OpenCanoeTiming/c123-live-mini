/**
 * What of the store the tables of the event page read, and what they do not: a running time moves
 * every few hundred milliseconds on the water, and no row, start list or programme line shows it
 * (the on-course panel does, and reads the store itself). A state in which only that changed is
 * the table's state of a moment ago.
 */
import { describe, expect, it } from 'vitest';
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { createEventStore } from '../store/eventStore';
import { known } from '../test/builders';
import { BUSY_EVENT_ID, OPEN_PHASE, busyHydration, runningFrames } from '../test/busyEvent';
import { stateForTables } from './tableState';

function busyStore() {
  const store = createEventStore();
  store.reset(BUSY_EVENT_ID);
  store.hydrate(BUSY_EVENT_ID, busyHydration());
  return store;
}

const update = (seq: number, bib: string, fields: Record<string, unknown>) =>
  ({ type: 'attempt.updated', seq, attemptId: `${OPEN_PHASE}:${bib}`, fields }) as unknown as PublicStreamMessage;

describe('the state the tables of the event page read', () => {
  it('is the one of a moment ago when only the running times of the riders on course moved', () => {
    const store = busyStore();
    const before = store.getState();
    for (const frame of runningFrames(9)) store.apply(BUSY_EVENT_ID, frame);
    const after = store.getState();
    expect(after).not.toBe(before);
    expect(stateForTables(before, after)).toBe(before);
  });

  it('is the new state when a rider finishes', () => {
    const store = busyStore();
    const before = store.getState();
    store.apply(BUSY_EVENT_ID, update(101, '3', { outcome: known({ kind: 'duration', runSeconds: 95, penaltySeconds: 2, totalSeconds: 97 }) }));
    const after = store.getState();
    expect(stateForTables(before, after)).toBe(after);
  });

  it('is the new state when a rider leaves the water or a gate is judged', () => {
    const store = busyStore();
    const before = store.getState();
    store.apply(BUSY_EVENT_ID, update(101, '4', { status: known('finished') }));
    const left = store.getState();
    expect(stateForTables(before, left)).toBe(left);
    store.apply(BUSY_EVENT_ID, update(102, '5', { gates: known([{ number: 1, penalty: 2 }]) }));
    const judged = store.getState();
    expect(stateForTables(left, judged)).toBe(judged);
  });
});
