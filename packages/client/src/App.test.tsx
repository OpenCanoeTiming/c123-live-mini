/**
 * @vitest-environment jsdom
 *
 * The site on the new API (CO L24, L59, L66, L309): `App` mounted as
 * the browser runs it, with a fake `fetch` serving the public reads of
 * CONTRACTS §8.4 and a fake `EventSource` for the stream. Any request under
 * `/api/v1` and any `WebSocket` fails the test. The event is the synthetic
 * two-day fixture (RULINGS R-27).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import App from './App';
import pkg from '../package.json';
import { parseFixture } from './fixture/fixture';
import twoDay from './fixture/fixtures/slalom-two-day-two-classes.json';
import { TICK_MS } from './view/livePolicy';

// Assertions use roles and visible text only, never DS-internal class names.

const fixture = parseFixture(twoDay);
const EVENT_ID = fixture.eventId; // evt_twoday
const EVENT_NAME = 'Synthetic two-day slalom';

function summary(status: PublicEventSummary['status'], over: Partial<PublicEventSummary> = {}): PublicEventSummary {
  return {
    eventId: EVENT_ID,
    organiserName: 'TJ Synthetic',
    name: EVENT_NAME,
    subtitle: null,
    venue: null,
    dateRange: { start: '2026-09-19', end: '2026-09-20' },
    status,
    receiving: status === 'live',
    imageUrl: null,
    ...over,
  };
}

class FakeEventSource {
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    streams.push(this);
  }
  open() {
    this.onopen?.(new Event('open'));
  }
  close() {
    this.closed = true;
  }
  heartbeat(serverTime: number) {
    const data = JSON.stringify({ type: 'heartbeat', asOfSeq: 0, serverTime: new Date(serverTime).toISOString() });
    this.onmessage?.(new MessageEvent('message', { data }));
  }
}

let calendar: PublicEventSummary[] | 'network-error' | { status: number };
let requests: string[];
let violations: string[];
let streams: FakeEventSource[];

function respond(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response);
}

beforeEach(() => {
  // The assertions below read Czech; jsdom's own browser language is English.
  localStorage.setItem('c123-live-lang', 'cs');
  window.history.replaceState({}, '', '/');
  window.location.hash = '#/';
  calendar = [summary('live')];
  requests = [];
  violations = [];
  streams = [];

  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requests.push(url);
      if (url.includes('/api/v1')) {
        violations.push(`fetch ${url}`);
        return Promise.reject(new TypeError('legacy API'));
      }
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      if (path === '/public/events' || path.startsWith('/public/events?')) {
        if (calendar === 'network-error') return Promise.reject(new TypeError('Failed to fetch'));
        if ('status' in calendar) return respond(calendar.status, {});
        return respond(200, { events: calendar, nextCursor: null });
      }
      const body = fixture.hydrationStep.responses[path];
      return body === undefined ? respond(404, { error: { code: 'event-not-found', message: '' } }) : respond(200, body);
    }),
  );
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor(url: string) {
        violations.push(`WebSocket ${url}`);
      }
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  expect(violations).toEqual([]);
});

const calendarReads = () => requests.filter((u) => u.replace(/^https?:\/\/[^/]+/, '').startsWith('/public/events?') || u.endsWith('/public/events')).length;

/** Opens the event page's stream and waits for the hydrated page. */
async function openStream() {
  await waitFor(() => expect(streams).toHaveLength(1));
  expect(streams[0]!.url).toBe(`/public/events/${EVENT_ID}/stream`);
  act(() => streams[0]!.open());
  return screen.findByRole('heading', { level: 1, name: EVENT_NAME });
}

describe('App shell', () => {
  it('shows the app name once, in the satellite header', () => {
    render(<App />);
    expect(screen.getAllByText('ČSK Live')).toHaveLength(1);
  });

  it('links the satellite header back to the parent site', () => {
    render(<App />);
    expect(screen.getByRole('link', { name: 'Zpět na kanoe.cz' })).toHaveAttribute('href', 'https://kanoe.cz');
  });

  it('shows the version from the build in the footer', () => {
    render(<App />);
    expect(screen.getByRole('contentinfo')).toHaveTextContent(`Powered by c123-live-mini v${pkg.version}`);
  });

  it('uses the branding subtitle as the page heading', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'Živé výsledky kanoistického slalomu' })).toBeInTheDocument();
  });
});

describe('the calendar from GET /public/events', () => {
  it('renders every event as a link to its page', async () => {
    render(<App />);
    expect(await screen.findByRole('link', { name: new RegExp(EVENT_NAME) })).toHaveAttribute('href', `#/events/${EVENT_ID}`);
    expect(requests.every((u) => u.startsWith('/public/'))).toBe(true);
  });

  it('groups events by the delivered status', async () => {
    calendar = [summary('live'), summary('finished', { eventId: 'evt_past', name: 'Old slalom' })];
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Probíhá živě' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Skončené' })).toBeInTheDocument();
  });

  it('puts a finished and an official event both under "Skončené"', async () => {
    calendar = [
      summary('finished', { eventId: 'evt_finished', name: 'Finished slalom' }),
      summary('official', { eventId: 'evt_official', name: 'Official slalom' }),
    ];
    render(<App />);
    const section = await screen.findByRole('region', { name: 'Skončené' });
    expect(within(section).getByRole('link', { name: /Finished slalom/ })).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: /Official slalom/ })).toBeInTheDocument();
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Skončené']);
  });

  it('shows the server status on an HTTP error', async () => {
    calendar = { status: 500 };
    render(<App />);
    expect(await screen.findByText(/Chyba serveru \(500\)/)).toBeInTheDocument();
  });
});

/** The event header: the start list's own heading is on the page too. */
async function headerOf(): Promise<HTMLElement> {
  const h1 = await screen.findByRole('heading', { level: 1, name: EVENT_NAME });
  return (h1.closest('header') ?? document.body) as HTMLElement;
}

describe('the event page on the public reads and the stream', () => {
  it('hydrates from the reads once the stream is open, same origin, with no legacy request', async () => {
    window.location.hash = `#/events/${EVENT_ID}`;
    render(<App />);
    expect(await openStream()).toBeInTheDocument();
    expect(requests).toContain(`/public/events/${EVENT_ID}`);
    expect(requests.every((u) => u.startsWith('/public/'))).toBe(true);
  });

  it.each([
    { status: 'live', badge: 'Live' },
    { status: 'finished', badge: 'Dokončeno' },
    { status: 'official', badge: 'Oficiální výsledky' },
  ] as const)('gives an event $status the header badge "$badge"', async ({ status, badge }) => {
    calendar = [summary(status)];
    window.location.hash = `#/events/${EVENT_ID}`;
    render(<App />);
    await openStream();
    const banner = screen.getByRole('heading', { level: 1, name: EVENT_NAME }).closest('header') ?? document.body;
    await waitFor(() => expect(within(banner as HTMLElement).getByText(badge)).toBeInTheDocument());
  });

  it("takes the header's badge from the calendar entry when the page is opened directly", async () => {
    calendar = [summary('finished')];
    window.location.hash = `#/events/${EVENT_ID}`;
    render(<App />);
    await openStream();
    const banner = screen.getByRole('heading', { level: 1, name: EVENT_NAME }).closest('header') ?? document.body;
    await waitFor(() => expect(within(banner as HTMLElement).getByText('Dokončeno')).toBeInTheDocument());
    expect(within(banner as HTMLElement).queryByText('Live')).not.toBeInTheDocument();
    expect(calendarReads()).toBe(1);
  });

  it('takes the badge from the list the spectator came from, without reading the calendar again', async () => {
    calendar = [summary('upcoming')];
    render(<App />);
    await userEvent.click(await screen.findByRole('link', { name: new RegExp(EVENT_NAME) }));
    await openStream();
    expect(await within(await headerOf()).findByText('Startovní listina')).toBeInTheDocument();
    expect(screen.queryByText('Live')).not.toBeInTheDocument();
    expect(calendarReads()).toBe(1);
  });

  it('keeps the stream and the store across a round change', async () => {
    window.location.hash = `#/events/${EVENT_ID}`;
    render(<App />);
    await openStream();
    const eventReads = requests.filter((u) => u === `/public/events/${EVENT_ID}`).length;
    await userEvent.click(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C1 ženy' }));
    await waitFor(() => expect(window.location.hash).toMatch(new RegExp(`^#/events/${EVENT_ID}/race/`)));
    expect(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C1 ženy' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { level: 1, name: EVENT_NAME })).toBeInTheDocument();
    expect(streams).toHaveLength(1);
    expect(streams[0]!.closed).toBe(false);
    expect(requests.filter((u) => u === `/public/events/${EVENT_ID}`)).toHaveLength(eventReads);
  });
});

/** The period of the calendar re-read, as ruled: the server's status windows are 5 min, so one minute shows a change at most one window late. */
const CALENDAR_PERIOD_MS = 60_000;
const PAST = summary('finished', { eventId: 'evt_past', name: 'Old slalom' });

describe('the calendar status, re-read on the Clock while mounted', () => {
  it('moves an upcoming event of an open calendar under "live" one period after the server does', async () => {
    const clock = createTestClock({ now: Date.parse('2026-09-19T08:00:00.000Z') });
    calendar = [summary('upcoming'), PAST];
    render(
      <ClockProvider clock={clock}>
        <App />
      </ClockProvider>,
    );
    // With a second, past event the groups carry headings.
    expect(await screen.findByRole('heading', { name: 'Nadcházející' })).toBeInTheDocument();
    expect(screen.queryByText('LIVE • 1')).not.toBeInTheDocument();
    calendar = [summary('live'), PAST];
    act(() => clock.advance(CALENDAR_PERIOD_MS + TICK_MS));
    expect(await screen.findByRole('heading', { name: 'Probíhá živě' })).toBeInTheDocument();
    expect(screen.getByText('LIVE • 1')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Nadcházející' })).not.toBeInTheDocument();
  });

  it("turns an open event page's badge to live one period after the server does", async () => {
    const clock = createTestClock({ now: Date.parse('2026-09-19T08:00:00.000Z') });
    calendar = [summary('upcoming')];
    window.location.hash = `#/events/${EVENT_ID}`;
    render(
      <ClockProvider clock={clock}>
        <App />
      </ClockProvider>,
    );
    await openStream();
    expect(await within(await headerOf()).findByText('Startovní listina')).toBeInTheDocument();
    calendar = [summary('live')];
    // The stream stays live meanwhile: a heartbeat every 10 s.
    for (let t = 0; t < CALENDAR_PERIOD_MS + TICK_MS; t += 10_000) {
      act(() => {
        clock.advance(10_000);
        streams[0]!.heartbeat(clock.now());
      });
    }
    expect(await screen.findByText('Live')).toBeInTheDocument();
    expect(within(await headerOf()).queryByText('Startovní listina')).not.toBeInTheDocument();
    expect(streams).toHaveLength(1);
  });
});
