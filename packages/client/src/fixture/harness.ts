/**
 * The tier-3 harness (TEST-ARCHITECTURE §3.3, §4, §5): initialises the store
 * from the fixture's hydration step as the handshake would, with the test
 * Clock at a stated non-zero offset from its `observedAt`; then, per step,
 * advances the Clock by the gap and applies the message as the transport
 * would, as JSON text parsed afresh.
 */
import { createTestClock, type TestClock } from '@czechcanoe/rvp-design-system';
import { createEventStore, type EventStore, type HydrationBodies } from '../store/eventStore';
import { FixtureError, overTheWire, parseFixture, type Fixture } from './fixture';

/** The Clock's offset from the hydration step's `observedAt`, unless a test states its own. */
export const DEFAULT_OFFSET_MS = 250;

export type Harness = {
  fixture: Fixture;
  clock: TestClock;
  store: EventStore;
  /** The hydration bodies, as the handshake read them. */
  hydration: HydrationBodies;
  /** Plays the next step; false when none is left. */
  next(): boolean;
  /** Plays every remaining step. */
  runAll(): void;
};

export function createHarness(raw: unknown, options: { offsetMs?: number } = {}): Harness {
  const offsetMs = options.offsetMs ?? DEFAULT_OFFSET_MS;
  if (offsetMs === 0) throw new FixtureError('the Clock offset from the hydration observedAt must be non-zero');
  const fixture = parseFixture(raw);
  let at = Date.parse(fixture.hydrationStep.observedAt);
  const clock = createTestClock({ now: at + offsetMs });
  const store = createEventStore();
  const hydration = overTheWire(fixture.hydration);
  store.reset(fixture.eventId);
  store.hydrate(fixture.eventId, hydration);

  let index = 0;
  function next(): boolean {
    const step = fixture.steps[index];
    if (!step) return false;
    index += 1;
    const t = Date.parse(step.observedAt);
    clock.advance(t - at);
    at = t;
    store.apply(fixture.eventId, overTheWire(step.message));
    return true;
  }

  return {
    fixture,
    clock,
    store,
    hydration,
    next,
    runAll() {
      while (next());
    },
  };
}
