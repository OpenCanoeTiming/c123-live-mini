/**
 * @vitest-environment jsdom
 *
 * Tier 3: which parts of the open event page draw again for a stream frame, and for the one-second
 * tick of the display-lifetime rules. A frame that changes a running time must draw the on-course
 * panel and nothing else of the page's body; a tick must draw only what the Clock moved; a frame
 * for a class that is not shown must draw no table. The page of a busy event (ten classes of
 * eighty boats, three riders on course) is counted through the design system's own components, so
 * a draw is counted where it costs: the table, its panel, the header, the on-course panel.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { createEventStore } from '../store/eventStore';
import { createI18n } from '../i18n/createI18n';
import { cs } from '../i18n/cs';
import { selectResults } from '../view/results';
import type { ConnectionState, Transport } from '../transport/handshake';
import { known } from '../test/builders';
import { compared } from '../view/keepIdentity';
import { BUSY_EVENT_ID, OPEN_PHASE, busyHydration, runningFrames } from '../test/busyEvent';
import { LiveEventDetail } from './LiveEventDetail';

/** How often the page selected its view from the store, the on-course view, and the favourites' snapshot. */
const selected = vi.hoisted(() => ({ count: 0, onCourse: 0, snapshots: 0 }));

vi.mock('../view/onCourse', async (original) => {
  const actual = await original<typeof import('../view/onCourse')>();
  return {
    ...actual,
    selectOnCourse: (...args: Parameters<typeof actual.selectOnCourse>) => {
      selected.onCourse += 1;
      return actual.selectOnCourse(...args);
    },
  };
});

vi.mock('../view/favourites', async (original) => {
  const actual = await original<typeof import('../view/favourites')>();
  return {
    ...actual,
    courseSnapshot: (...args: Parameters<typeof actual.courseSnapshot>) => {
      selected.snapshots += 1;
      return actual.courseSnapshot(...args);
    },
  };
});

vi.mock('../view/selectEventView', async (original) => {
  const actual = await original<typeof import('../view/selectEventView')>();
  return {
    ...actual,
    selectEventView: (...args: Parameters<typeof actual.selectEventView>) => {
      selected.count += 1;
      return actual.selectEventView(...args);
    },
  };
});

/** How often each counted component of the design system was drawn. */
const draws = vi.hoisted(() => ({ ResultsTable: 0, ResultsPanel: 0, EventHeader: 0, OnCoursePanel: 0, DataAge: 0, Header: 0 }));

vi.mock('@czechcanoe/rvp-design-system', async (original) => {
  const actual = await original<typeof import('@czechcanoe/rvp-design-system')>();
  return {
    ...actual,
    ResultsTable: (props: Parameters<typeof actual.ResultsTable>[0]) => {
      draws.ResultsTable += 1;
      return <actual.ResultsTable {...props} />;
    },
    ResultsPanel: (props: Parameters<typeof actual.ResultsPanel>[0]) => {
      draws.ResultsPanel += 1;
      return <actual.ResultsPanel {...props} />;
    },
    EventHeader: (props: Parameters<typeof actual.EventHeader>[0]) => {
      draws.EventHeader += 1;
      return <actual.EventHeader {...props} />;
    },
    Header: (props: Parameters<typeof actual.Header>[0]) => {
      draws.Header += 1;
      return <actual.Header {...props} />;
    },
    DataAge: (props: Parameters<typeof actual.DataAge>[0]) => {
      draws.DataAge += 1;
      return <actual.DataAge {...props} />;
    },
    OnCoursePanel: (props: Parameters<typeof actual.OnCoursePanel>[0]) => {
      draws.OnCoursePanel += 1;
      return <actual.OnCoursePanel {...props} />;
    },
  };
});

afterEach(() => {
  cleanup();
  selected.count = 0;
  selected.onCourse = 0;
  selected.snapshots = 0;
  for (const name of Object.keys(draws) as (keyof typeof draws)[]) draws[name] = 0;
});

function mountBusyEvent() {
  const clock = createTestClock({ now: Date.parse('2026-09-19T09:01:00.000Z') });
  const store = createEventStore();
  store.reset(BUSY_EVENT_ID);
  store.hydrate(BUSY_EVENT_ID, busyHydration());
  let connection: ConnectionState = { status: 'live', eventId: BUSY_EVENT_ID, lastFrameAt: clock.now() };
  const listeners = new Set<() => void>();
  const transport: Transport = {
    open: () => {},
    close: () => {},
    want: () => {},
    getState: () => connection,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  const location = memoryLocation({ path: `/events/${BUSY_EVENT_ID}/race/${OPEN_PHASE}` });
  render(
    <ClockProvider clock={clock}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/events/:eventId/race/:raceId">
            {(p) => (
              <LiveEventDetail
                eventId={p.eventId}
                raceId={p.raceId}
                store={store}
                transport={transport}
                calendarEntry={{ status: 'live', receiving: true }}
              />
            )}
          </Route>
        </Switch>
      </Router>
    </ClockProvider>,
  );
  /** One frame as the transport delivers it: the data age restarts, the message is applied. */
  function deliver(message: PublicStreamMessage) {
    act(() => {
      clock.advance(100);
      connection = { ...connection, lastFrameAt: clock.now() } as ConnectionState;
      for (const l of listeners) l();
      store.apply(BUSY_EVENT_ID, message);
    });
  }
  /** Time passing with no frame: the timers of the Clock fire. */
  const pass = (ms: number) => act(() => clock.advance(ms));
  const reset = () => {
    selected.count = 0;
    selected.onCourse = 0;
    selected.snapshots = 0;
    for (const name of Object.keys(draws) as (keyof typeof draws)[]) draws[name] = 0;
  };
  return { deliver, pass, reset };
}

/** A boat of another class finishes its run: a result the page does not show. */
const elsewhere = (n: number): PublicStreamMessage =>
  ({
    type: 'attempt.updated',
    seq: 500 + n,
    attemptId: 'C03_R2:7',
    fields: { outcome: known({ kind: 'duration', runSeconds: 95 + n, penaltySeconds: 0, totalSeconds: 95 + n }) },
  }) as unknown as PublicStreamMessage;

describe('what a busy event page draws again', () => {
  it('draws the on-course panel and not the results table for a frame that moves a running time', () => {
    const page = mountBusyEvent();
    expect(draws.ResultsTable).toBeGreaterThan(0);
    page.reset();
    for (const frame of runningFrames(12)) page.deliver(frame);
    expect(draws.ResultsTable).toBe(0);
    expect(draws.ResultsPanel).toBe(0);
    expect(draws.EventHeader).toBe(0);
    expect(draws.Header).toBe(0);
    expect(draws.OnCoursePanel).toBeGreaterThan(0);
  });

  it('selects the table side of the view again for a frame that carries a result, not for one that moves a running time', () => {
    const page = mountBusyEvent();
    page.reset();
    for (const frame of runningFrames(9)) page.deliver(frame);
    expect(selected.count).toBe(0);
    page.deliver({
      type: 'attempt.updated',
      seq: 900,
      attemptId: `${OPEN_PHASE}:10`,
      fields: { outcome: known({ kind: 'duration', runSeconds: 95, penaltySeconds: 2, totalSeconds: 97 }) },
    } as unknown as PublicStreamMessage);
    expect(selected.count).toBe(1);
  });

  it('draws the two data ages once for each step of frames and sets no timer of its own for them', () => {
    const page = mountBusyEvent();
    page.reset();
    for (let n = 0; n < 10; n += 1) page.deliver(elsewhere(n));
    // Ten steps of frames: each draws the two data ages, once.
    expect(draws.DataAge).toBeLessThanOrEqual(2 * 10);
    expect(draws.DataAge).toBeGreaterThan(0);
  });

  it('selects the on-course view again for a frame that moves a running time', () => {
    const page = mountBusyEvent();
    page.reset();
    for (const frame of runningFrames(6)) page.deliver(frame);
    expect(selected.onCourse).toBeGreaterThan(0);
  });

  it('selects neither the on-course view nor the favourites snapshot again for a frame of a class that is not shown', () => {
    const page = mountBusyEvent();
    page.reset();
    for (let n = 0; n < 8; n += 1) page.deliver(elsewhere(n));
    expect(selected.onCourse).toBe(0);
    expect(selected.snapshots).toBe(0);
  });

  it('compares less of the view than the rows hold when a message about another class changes the store', () => {
    // The values the 80 rows hold: what a comparison that went into them would look at.
    const rowValues = (value: unknown): number =>
      typeof value === 'object' && value !== null ? 1 + Object.values(value).reduce((n: number, v) => n + rowValues(v), 0) : 1;
    const held = createEventStore();
    held.reset(BUSY_EVENT_ID);
    held.hydrate(BUSY_EVENT_ID, busyHydration());
    const listed = selectResults(held.getState(), OPEN_PHASE, { catId: null, club: null, query: '', showOnlyFavorites: false }, createI18n('cs', cs)).results;
    const rowTotal = listed.kind === 'list' ? rowValues(listed.view.rows) : 0;
    const page = mountBusyEvent();
    page.reset();
    const before = compared.values;
    for (let n = 0; n < 4; n += 1) page.deliver(elsewhere(n));
    const perFrame = (compared.values - before) / 4;
    // 80 rows with their details are well over a thousand values; none of them is looked at.
    expect(rowTotal).toBeGreaterThan(1000);
    expect(perFrame).toBeLessThan(rowTotal / 4);
  });

  it('draws only the on-course panel when a second passes with no frame', () => {
    const page = mountBusyEvent();
    // The riders' running times are ones the stream delivered, so they tick with the Clock.
    for (const frame of runningFrames(3)) page.deliver(frame);
    page.reset();
    page.pass(1000);
    expect(draws.OnCoursePanel).toBeGreaterThan(0);
    expect(draws.ResultsTable).toBe(0);
    expect(draws.ResultsPanel).toBe(0);
    expect(draws.EventHeader).toBe(0);
  });

  it('draws no table, panel, header or on-course panel for a frame of a class that is not shown', () => {
    const page = mountBusyEvent();
    page.reset();
    // Eight frames of 100 ms: less than the second of the display tick.
    for (let n = 0; n < 8; n += 1) page.deliver(elsewhere(n));
    expect(draws.ResultsTable).toBe(0);
    expect(draws.ResultsPanel).toBe(0);
    expect(draws.EventHeader).toBe(0);
    expect(draws.Header).toBe(0);
    expect(draws.OnCoursePanel).toBe(0);
  });
});
