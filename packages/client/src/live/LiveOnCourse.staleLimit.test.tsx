/**
 * @vitest-environment jsdom
 *
 * Tier 3: the rendered on-course panel of the real event shell freezes a
 * running value at the policy's `RUNNING_STALE_AFTER_MS`, so that a later
 * choice is a change of one number (CO L64, L65, L126; #277 choice 6). The
 * policy's value is replaced for this file only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import stalled from '../fixture/fixtures/slalom-on-course-stalled.json';
import { TICK_MS } from '../view/livePolicy';
import { LiveEventDetail } from './LiveEventDetail';

const policy = vi.hoisted(() => ({ runningStaleAfterMs: 3_000 }));

vi.mock('../view/livePolicy', async (original) => {
  const actual = await original<typeof import('../view/livePolicy')>();
  return {
    ...actual,
    get RUNNING_STALE_AFTER_MS() {
      return policy.runningStaleAfterMs;
    },
  };
});

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function mount() {
  const h = createHarness(stalled, { offsetMs: 3_600_000 });
  const transport = createFixtureTransport([stalled], { clock: h.clock, store: h.store });
  const location = memoryLocation({ path: '/events/evt_stall/race/K1M_1' });
  render(
    <ClockProvider clock={h.clock}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/events/:eventId/race/:raceId">
            {(p) => (
              <LiveEventDetail
                eventId={p.eventId}
                raceId={p.raceId}
                store={h.store}
                transport={transport}
                calendarEntry={{ status: 'live', receiving: true }}
              />
            )}
          </Route>
        </Switch>
      </Router>
    </ClockProvider>,
  );
  return h;
}

const timer = () => within(screen.getByRole('region', { name: 'Na trati' })).getByRole('timer');

describe('the stale limit of the rendered on-course panel', () => {
  it.each([2_000, 5_000])('freezes a value from the stream %i ms after its receipt when the policy says so', (limit) => {
    policy.runningStaleAfterMs = limit;
    const h = mount();
    act(() => h.clock.advance(1_000)); // 61 in attempt.updated, received now
    expect(timer()).not.toHaveAttribute('data-stale');
    act(() => {
      h.clock.advance(limit - TICK_MS);
      h.clock.flushFrames();
    });
    expect(timer()).not.toHaveAttribute('data-stale');
    act(() => {
      h.clock.advance(2 * TICK_MS); // the limit plus one tick, no step
      h.clock.flushFrames();
    });
    expect(timer()).toHaveAttribute('data-stale');
  });
});
