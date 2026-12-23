/**
 * The receipt of a running value is the instant its message arrived, wherever and whenever the page
 * applies it: after a step, in a hidden tab, or with the answer of a read that was out.
 */
import { describe, expect, it } from 'vitest';
import { createTestClock } from '@czechcanoe/rvp-design-system';
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { createEventStore } from '../store/eventStore';
import { noteArrival } from '../store/arrival';
import { attempt, known } from '../test/builders';
import { BUSY_EVENT_ID, OPEN_PHASE, busyHydration } from '../test/busyEvent';
import { createReceiptBook } from './runningTime';

const frame = (seq: number, elapsedSeconds: number) =>
  ({
    type: 'attempt.updated',
    seq,
    attemptId: `${OPEN_PHASE}:3`,
    fields: { outcome: known({ kind: 'running', elapsedSeconds, penaltySeconds: 0 }) },
  }) as unknown as PublicStreamMessage;

function pageHolding() {
  const clock = createTestClock({ now: 1_000 });
  const store = createEventStore();
  store.reset(BUSY_EVENT_ID);
  store.hydrate(BUSY_EVENT_ID, busyHydration());
  const book = createReceiptBook(clock);
  book.observe(store.getState());
  return { clock, store, book };
}

describe('the receipt of a running value', () => {
  it.each([100, 500, 4_000])('is the instant the frame arrived when the page applies it %i ms later', (held) => {
    const { clock, store, book } = pageHolding();
    const message = frame(101, 7);
    noteArrival(message, clock.now());
    const arrived = clock.now();
    clock.advance(held);
    store.apply(BUSY_EVENT_ID, message);
    expect(book.observe(store.getState()).get(`${OPEN_PHASE}:3`)?.receivedAt).toBe(arrived);
  });

  it('is the instant the page sees a value that was not noted, as a value from a test or a fixture', () => {
    const { clock, store, book } = pageHolding();
    clock.advance(250);
    store.apply(BUSY_EVENT_ID, frame(101, 7));
    expect(book.observe(store.getState()).get(`${OPEN_PHASE}:3`)?.receivedAt).toBe(clock.now());
  });

  it('is nothing for a value from a read, whatever arrival was noted', () => {
    const { store, book } = pageHolding();
    expect(book.observe(store.getState()).get(`${OPEN_PHASE}:3`)?.receivedAt).toBeNull();
  });

  it('is the instant the message arrived when the running Attempt came with a replaced scope, not as an update', () => {
    const { clock, store, book } = pageHolding();
    const message = {
      type: 'scope.replaced',
      seq: 101,
      scope: { phaseId: OPEN_PHASE },
      attempts: [
        attempt(OPEN_PHASE, '3', {
          status: known('on-course'),
          outcome: known({ kind: 'running', elapsedSeconds: 9, penaltySeconds: 0 }),
        }),
      ],
      standings: [],
    } as unknown as PublicStreamMessage;
    noteArrival(message, clock.now());
    const arrived = clock.now();
    clock.advance(100);
    store.apply(BUSY_EVENT_ID, message);
    expect(book.observe(store.getState()).get(`${OPEN_PHASE}:3`)?.receivedAt).toBe(arrived);
  });
});
