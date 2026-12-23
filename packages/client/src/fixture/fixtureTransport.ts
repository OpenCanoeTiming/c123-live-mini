/**
 * Fixture mode (an opt-in for development and tests, behind a query in the address): a `Transport` that
 * plays bundled fixtures into the store through `FixtureSource` on the Clock,
 * and the calendar entry of each fixture's event.
 *
 * An event no fixture holds is `event-not-found`, as the transport reports it
 * for a `404 event-not-found`.
 */
import type { Clock } from '@czechcanoe/rvp-design-system';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import type { EventStore } from '../store/eventStore';
import type { ConnectionState, Transport } from '../transport/handshake';
import { createFixtureSource, type FixtureSource } from './FixtureSource';
import { parseFixture } from './fixture';

export function createFixtureTransport(raws: unknown[], deps: { clock: Clock; store: EventStore }): Transport {
  const { clock, store } = deps;
  const byEvent = new Map(raws.map((raw) => [parseFixture(raw).eventId, raw]));
  const listeners = new Set<() => void>();
  let state: ConnectionState = { status: 'idle' };
  let source: FixtureSource | null = null;
  let unsubscribe: (() => void) | null = null;

  function set(next: ConnectionState) {
    state = next;
    for (const l of listeners) l();
  }

  function leave() {
    source?.stop();
    source = null;
    unsubscribe?.();
    unsubscribe = null;
  }

  return {
    open(eventId) {
      leave();
      store.reset(eventId);
      const raw = byEvent.get(eventId);
      if (raw === undefined) return set({ status: 'event-not-found', eventId });
      source = createFixtureSource(raw, { clock, store });
      source.start();
      // Every applied step is a frame: the data age restarts with it.
      unsubscribe = store.subscribe(() => {
        if (state.status === 'live' && state.eventId === eventId) set({ ...state, lastFrameAt: clock.now() });
      });
      set({ status: 'live', eventId, lastFrameAt: clock.now() });
    },

    close() {
      const eventId = state.status === 'idle' ? null : state.eventId;
      leave();
      if (eventId !== null) store.reset(eventId);
      set({ status: 'idle' });
    },

    // A fixture is played whole: every class and Phase is in the store from the start.
    want() {},

    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * The calendar of the fixtures: each one's event, live and receiving, its
 * subtitle and place from the details, its date range spanning its Phases'
 * dates, else the details' dates.
 */
export function fixtureCalendar(raws: unknown[]): PublicEventSummary[] {
  return raws.map((raw) => {
    const { hydration } = parseFixture(raw);
    const { event } = hydration.event;
    const details = event.details.state === 'known' ? event.details.value : null;
    const dates = hydration.event.phases.map((p) => p.date).sort();
    return {
      eventId: event.eventId,
      organiserName: 'Fixture',
      name: event.name,
      subtitle: details?.subtitle ?? null,
      venue: details?.venue ?? null,
      dateRange:
        dates.length > 0
          ? { start: dates[0]!, end: dates[dates.length - 1]! }
          : details
            ? { start: details.startDate, end: details.endDate }
            : null,
      status: 'live',
      receiving: true,
      imageUrl: null,
    };
  });
}
