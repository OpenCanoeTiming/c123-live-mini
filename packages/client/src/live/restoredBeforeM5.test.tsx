/**
 * @vitest-environment jsdom
 *
 * Tier 3: what the event page did before the rebuild and does again (a finisher's rank "#N" on the on-course panel, the tab title, the error card when the first load gets no answer, a fresh race opening on "Startovka", a finished or official event with no stream, "Závod nenalezen" for an unknown race), rendered
 * from the store: through the harness and the fixture transport, and where the transport is the
 * subject, through the real transport on a fake `fetch` and a fake stream on the test Clock.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import twoDay from '../fixture/fixtures/slalom-two-day-two-classes.json';
import { createEventStore } from '../store/eventStore';
import { createTransport, type Transport } from '../transport/handshake';
import type { EventSourceLike } from '../transport/stream';
import type { FetchLike } from '../transport/api';
import { AT, attempt, entry, fixture, known, phase, reads, standing } from '../test/builders';
import { LiveEventDetail } from './LiveEventDetail';
import type { CalendarEntry } from '../view/selectEventView';
import type { EventStore } from '../store/eventStore';
import type { Clock } from '@czechcanoe/rvp-design-system';

afterEach(cleanup);

const LIVE: CalendarEntry = { status: 'live', receiving: true, imageUrl: null };

function page(store: EventStore, transport: Transport, clock: Clock, path: string, calendarEntry: CalendarEntry | null = LIVE) {
  const location = memoryLocation({ path, record: true });
  render(
    <ClockProvider clock={clock}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/events/:eventId/race/:raceId">
            {(p) => <LiveEventDetail eventId={p.eventId} raceId={p.raceId} store={store} transport={transport} calendarEntry={calendarEntry} />}
          </Route>
          <Route path="/events/:eventId">
            {(p) => <LiveEventDetail eventId={p.eventId} store={store} transport={transport} calendarEntry={calendarEntry} />}
          </Route>
          <Route path="/">
            <p>the calendar</p>
          </Route>
        </Switch>
      </Router>
    </ClockProvider>,
  );
  return location;
}

/** The page on the fixture transport. */
function fromFixture(raw: unknown, path: string, calendarEntry: CalendarEntry | null = LIVE) {
  const h = createHarness(raw, { offsetMs: 3_600_000 });
  const transport = createFixtureTransport([raw], { clock: h.clock, store: h.store });
  const location = page(h.store, transport, h.clock, path, calendarEntry);
  return { h, location };
}

const viewChoice = (name: string) =>
  within(screen.getByRole('radiogroup', { name: 'Zobrazení dat' })).getByRole('radio', { name });

// ---------------------------------------------------------------- the network transport, faked

class FakeStream implements EventSourceLike {
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  closed = false;
  close() {
    this.closed = true;
  }
}

/** The real transport on a service that serves `bodies` (by path), or does not answer at all. */
function onNetwork(bodies: Record<string, unknown> | null, path: string, calendarEntry: CalendarEntry | null = LIVE) {
  const clock = createTestClock({ now: Date.parse(AT) + 250 });
  const store = createEventStore();
  const streams: FakeStream[] = [];
  const fetch: FetchLike = (url) => {
    if (bodies === null) return Promise.reject(new TypeError('network down'));
    const body = bodies[url];
    return Promise.resolve({ ok: body !== undefined, status: body !== undefined ? 200 : 500, json: async () => body ?? null });
  };
  const transport = createTransport({
    fetch,
    openStream: () => {
      const s = new FakeStream();
      streams.push(s);
      return s;
    },
    clock,
    store,
    random: () => 0,
  });
  const location = page(store, transport, clock, path, calendarEntry);
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 50; i += 1) await Promise.resolve();
    });
  return { clock, streams, location, settle };
}

/** The reads of one event with one race; `status` is the event's own. */
function served(status: 'live' | 'finished' | 'official' | 'upcoming') {
  const bodies = reads({ phases: [phase('p-1')], entries: [entry('e1')], attempts: [attempt('p-1', '1')] });
  const eventPath = Object.keys(bodies).find((p) => /^\/public\/events\/[^/]+$/.test(p))!;
  (bodies[eventPath] as { status: string }).status = status;
  return bodies;
}

// ---------------------------------------------------------------- 1

describe('a finisher on the on-course panel', () => {
  it('has its rank again ("#N")', () => {
    const finisher = attempt('p-1', '1', {
      status: known('finished'),
      outcome: known({ kind: 'duration', runSeconds: 91, penaltySeconds: 0, totalSeconds: 91 }),
      placement: known({ rank: 2, order: 2 }),
    });
    const raw = fixture(
      reads({
        phases: [phase('p-1')],
        entries: [entry('e1')],
        attempts: [finisher],
        onCourse: { attempts: [finisher], asOf: AT },
      }),
    );
    fromFixture(raw, '/events/evt_test/race/p-1');
    expect(within(screen.getByRole('region', { name: 'Na trati' })).getByText('#2')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- 2

describe('the tab title', () => {
  it('is "<event> — ČSK Live" on an event page, and the application name again when it is left', () => {
    fromFixture(twoDay, '/events/evt_twoday');
    expect(document.title).toBe('Synthetic two-day slalom — ČSK Live');
    cleanup();
    expect(document.title).toBe('ČSK Live');
  });
});

// ---------------------------------------------------------------- 3

describe('the service does not answer on the first load', () => {
  it('shows the error card with the way back to the calendar, not a skeleton', async () => {
    const { streams, settle, location } = onNetwork(null, '/events/evt_test');
    await settle();
    streams[0]!.onerror?.(new Event('error'));
    await settle();
    expect(screen.getByText('Nepodařilo se načíst závod')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Zpět na přehled závodů' }));
    expect(location.history?.at(-1)).toBe('/');
    expect(screen.getByText('the calendar')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- 4

describe('a freshly opened race', () => {
  const startlisted = () =>
    fixture(reads({ phases: [phase('p-1')], entries: [entry('e1'), entry('e2')], attempts: [attempt('p-1', '1'), attempt('p-1', '2')] }));

  it('with a start list and no result opens on "Startovka"', () => {
    fromFixture(startlisted(), '/events/evt_test/race/p-1', { status: 'upcoming', receiving: true, imageUrl: null });
    expect(viewChoice('Startovka')).toHaveAttribute('aria-checked', 'true');
    expect(viewChoice('Výsledky')).toHaveAttribute('aria-checked', 'false');
  });

  it('with results stays on "Výsledky"', () => {
    const raw = fixture(
      reads({
        phases: [phase('p-1')],
        entries: [entry('e1')],
        attempts: [attempt('p-1', '1')],
        standings: [standing('s-1', 'p-1', ['e1'])],
      }),
    );
    fromFixture(raw, '/events/evt_test/race/p-1');
    expect(viewChoice('Výsledky')).toHaveAttribute('aria-checked', 'true');
  });
});

// ---------------------------------------------------------------- 5

describe('a finished or official event', () => {
  it.each(['finished', 'official'] as const)('%s: has no data age, no connection dot and holds no stream', async (status) => {
    const { streams, settle } = onNetwork(served(status), '/events/evt_test', { status, receiving: false, imageUrl: null });
    await settle();
    streams[0]!.onopen?.(new Event('open'));
    await settle();
    expect(screen.getByRole('heading', { level: 1, name: 'Test Event' })).toBeInTheDocument();
    expect(document.querySelector('.csk-data-age')).toBeNull();
    expect(streams.every((s) => s.closed)).toBe(true);
  });

  it.each(['live', 'upcoming'] as const)('%s: keeps its data age and its stream', async (status) => {
    const { streams, settle } = onNetwork(served(status), '/events/evt_test', { status, receiving: true, imageUrl: null });
    await settle();
    streams[0]!.onopen?.(new Event('open'));
    await settle();
    expect(document.querySelector('.csk-data-age')).not.toBeNull();
    expect(streams[0]!.closed).toBe(false);
  });
});

// ---------------------------------------------------------------- 6

describe('a race in the address that does not exist', () => {
  it('says "Závod nenalezen", with the way back', () => {
    fromFixture(twoDay, '/events/evt_twoday/race/p-gone');
    expect(screen.getByText('Závod nenalezen')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zpět na přehled závodů' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
});
