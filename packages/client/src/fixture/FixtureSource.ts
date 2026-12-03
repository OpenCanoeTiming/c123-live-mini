/**
 * Plays a fixture into a store through a Clock, for the pages (#293): the
 * hydration at `start()`, then each step after its gap from the one before.
 */
import type { Clock, ClockHandle } from '@czechcanoe/rvp-design-system';
import type { EventStore } from '../store/eventStore';
import { overTheWire, parseFixture } from './fixture';

export type FixtureSource = { start(): void; stop(): void };

export function createFixtureSource(raw: unknown, deps: { clock: Clock; store: EventStore }): FixtureSource {
  const fixture = parseFixture(raw);
  const { clock, store } = deps;
  let handle: ClockHandle | null = null;

  function schedule(index: number, previousAt: number) {
    const step = fixture.steps[index];
    if (!step) {
      handle = null;
      return;
    }
    const at = Date.parse(step.observedAt);
    handle = clock.setTimeout(() => {
      store.apply(fixture.eventId, overTheWire(step.message));
      schedule(index + 1, at);
    }, at - previousAt);
  }

  return {
    start() {
      store.reset(fixture.eventId);
      store.hydrate(fixture.eventId, overTheWire(fixture.hydration));
      schedule(0, Date.parse(fixture.hydrationStep.observedAt));
    },
    stop() {
      if (handle !== null) clock.clearTimeout(handle);
      handle = null;
    },
  };
}
