/**
 * @vitest-environment jsdom
 *
 * Tier 3: a Clock tick re-renders what shows a ticking value, and nothing else (#365; CO L121).
 * The renders are counted on two design-system components the shell draws: the on-course panel
 * (ticks) and the bottom bar (shows no ticking value).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import splitHold from '../fixture/fixtures/slalom-on-course-split-hold.json';
import { TICK_MS } from '../view/livePolicy';
import { LiveEventDetail } from './LiveEventDetail';

const renders = vi.hoisted(() => ({ bottomBar: 0, onCoursePanel: 0 }));

vi.mock('@czechcanoe/rvp-design-system', async (original) => {
  const actual = await original<typeof import('@czechcanoe/rvp-design-system')>();
  return {
    ...actual,
    BottomBar: (props: Parameters<typeof actual.BottomBar>[0]) => {
      renders.bottomBar += 1;
      return <actual.BottomBar {...props} />;
    },
    OnCoursePanel: (props: Parameters<typeof actual.OnCoursePanel>[0]) => {
      renders.onCoursePanel += 1;
      return <actual.OnCoursePanel {...props} />;
    },
  };
});

beforeEach(() => {
  localStorage.clear();
  renders.bottomBar = 0;
  renders.onCoursePanel = 0;
});
afterEach(cleanup);

describe('the tick of the on-course list', () => {
  it('re-renders the on-course panel and leaves a component that shows no ticking value as it was', () => {
    const h = createHarness(splitHold, { offsetMs: 3_600_000 });
    const transport = createFixtureTransport([splitHold], { clock: h.clock, store: h.store });
    const location = memoryLocation({ path: '/events/evt_oncourse/race/K1M_BR1' });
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
    const barBefore = renders.bottomBar;
    const panelBefore = renders.onCoursePanel;
    expect(barBefore).toBeGreaterThan(0);
    act(() => h.clock.advance(TICK_MS * 3));
    expect(renders.onCoursePanel).toBeGreaterThan(panelBefore);
    expect(renders.bottomBar).toBe(barBefore);
  });
});
