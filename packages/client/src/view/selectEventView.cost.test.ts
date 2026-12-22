/**
 * What a rebuild of the event view costs on a busy event: the Attempts of the store are passed over
 * a few times, not once for each row of a list (the start list looked up the start of every boat
 * by passing over every Attempt of the event).
 */
import { describe, expect, it } from 'vitest';
import type { Attempt } from '@opencanoetiming/c123-contract';
import { createEventStore, type EventState } from '../store/eventStore';
import { createI18n } from '../i18n/createI18n';
import { cs } from '../i18n/cs';
import { BUSY_EVENT_ID, OPEN_PHASE, busyHydration } from '../test/busyEvent';
import { selectEventView } from './selectEventView';

/** A Map that counts how often it is passed over. */
class CountingMap<V> extends Map<string, V> {
  passes = 0;
  override values() {
    this.passes += 1;
    return super.values();
  }
  override [Symbol.iterator]() {
    this.passes += 1;
    return super[Symbol.iterator]();
  }
  override forEach(...args: Parameters<Map<string, V>['forEach']>) {
    this.passes += 1;
    super.forEach(...args);
  }
}

describe('selectEventView on a busy event', () => {
  it('passes over the Attempts of the event a few times, not once for each boat of the open race', () => {
    const store = createEventStore();
    store.reset(BUSY_EVENT_ID);
    store.hydrate(BUSY_EVENT_ID, busyHydration());
    const held = store.getState();
    const attempts = new CountingMap<Attempt>(held.attempts);
    const state: EventState = { ...held, attempts };
    selectEventView({
      eventId: BUSY_EVENT_ID,
      addressPhaseId: OPEN_PHASE,
      state,
      connection: { status: 'live', eventId: BUSY_EVENT_ID, lastFrameAt: 1 },
      dataView: 'results',
      onCourseOpen: true,
      i18n: createI18n('cs', cs),
    });
    expect(attempts.passes).toBeLessThanOrEqual(3);
  });
});
