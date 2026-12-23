/**
 * @vitest-environment jsdom
 *
 * Tier 3: what a stream frame costs the open event page. The page of a busy event (ten classes of
 * eighty boats, two runs each, three riders on course) is fed the frames of a stretch of the race,
 * each frame as the transport delivers it: the store changes and the data age restarts. A frame
 * that changes one thing must change one thing on the page: the rows it did not touch are the
 * objects they were, so the table does not draw them again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider, createTestClock, type ResultRow } from '@czechcanoe/rvp-design-system';
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { createEventStore } from '../store/eventStore';
import type { ConnectionState, Transport } from '../transport/handshake';
import { known } from '../test/builders';
import { BUSY_EVENT_ID, OPEN_PHASE, busyHydration, runningFrames } from '../test/busyEvent';
import { LiveEventDetail } from './LiveEventDetail';

/** The rows the results table was given at each of its renders. */
const tableRows = vi.hoisted(() => ({ renders: [] as ResultRow[][] }));

vi.mock('@czechcanoe/rvp-design-system', async (original) => {
  const actual = await original<typeof import('@czechcanoe/rvp-design-system')>();
  return {
    ...actual,
    ResultsTable: (props: Parameters<typeof actual.ResultsTable>[0]) => {
      tableRows.renders.push(props.rows);
      return <actual.ResultsTable {...props} />;
    },
  };
});

afterEach(() => {
  cleanup();
  tableRows.renders = [];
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
  let storeListeners = 0;
  const subscribe = store.subscribe;
  store.subscribe = (l) => {
    storeListeners += 1;
    const off = subscribe(l);
    return () => {
      storeListeners -= 1;
      off();
    };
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
  return { clock, deliver, listeners: () => ({ store: storeListeners, transport: listeners.size }) };
}

function rowsChangedBetweenRenders(): number {
  let changed = 0;
  for (let i = 1; i < tableRows.renders.length; i += 1) {
    const before = new Map(tableRows.renders[i - 1]!.map((r) => [r.id, r]));
    changed += tableRows.renders[i]!.filter((r) => before.get(r.id) !== r).length;
  }
  return changed;
}

describe('a stream frame on a busy event page', () => {
  it('leaves every row of the results table as it was when the frame is a rider on course running on', () => {
    const page = mountBusyEvent();
    expect(tableRows.renders.at(-1)).toHaveLength(80);
    tableRows.renders = [tableRows.renders.at(-1)!];
    for (const frame of runningFrames(30)) page.deliver(frame);
    expect(rowsChangedBetweenRenders()).toBe(0);
  }, 60_000);

  it('changes only the row of the boat whose result the frame carries', () => {
    const page = mountBusyEvent();
    tableRows.renders = [tableRows.renders.at(-1)!];
    page.deliver({
      type: 'attempt.updated',
      seq: 101,
      attemptId: `${OPEN_PHASE}:10`,
      fields: { outcome: known({ kind: 'duration', runSeconds: 95, penaltySeconds: 2, totalSeconds: 97 }) },
    } as unknown as PublicStreamMessage);
    expect(rowsChangedBetweenRenders()).toBe(1);
  });

  it('holds no more listeners and timers after three hundred frames than after ten', () => {
    const page = mountBusyEvent();
    const frames = runningFrames(300);
    for (const frame of frames.slice(0, 10)) page.deliver(frame);
    const early = { ...page.listeners(), timers: page.clock.pendingTimers() };
    for (const frame of frames.slice(10)) page.deliver(frame);
    const late = { ...page.listeners(), timers: page.clock.pendingTimers() };
    expect(late).toEqual(early);
  }, 120_000);
});
