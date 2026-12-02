/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SHARED_VERSION } from '@c123-live-mini/shared';
import App from './App';
import type { EventListItem } from './services/api';

// Assertions use roles and visible text only, never DS-internal class names.

const runningEvent: EventListItem = {
  eventId: 'demo-2026',
  mainTitle: 'Demo Event',
  subTitle: 'Český pohár',
  location: 'Prague',
  startDate: '2026-02-05',
  endDate: '2026-02-06',
  discipline: null,
  status: 'running',
  imageUrl: null,
};

const upcomingEvent: EventListItem = {
  eventId: 'demo-upcoming',
  mainTitle: 'Upcoming Event',
  subTitle: null,
  location: 'Brno',
  startDate: '2026-05-01',
  endDate: '2026-05-03',
  discipline: null,
  status: 'startlist',
  imageUrl: null,
};

const finishedEvent: EventListItem = {
  eventId: 'demo-finished',
  mainTitle: 'Finished Event',
  subTitle: null,
  location: null,
  startDate: '2026-01-10',
  endDate: null,
  discipline: null,
  status: 'official',
  imageUrl: null,
};

type FetchReply = { events: EventListItem[] } | 'network-error' | { status: number };

let replies: FetchReply[];

function mockEvents(...next: FetchReply[]) {
  replies = next;
}

beforeEach(() => {
  window.location.hash = '#/';
  mockEvents({ events: [runningEvent, upcomingEvent] });

  global.fetch = vi.fn((url: string | URL | Request) => {
    const urlString = typeof url === 'string' ? url : url.toString();
    if (!(urlString.includes('/events') && !urlString.includes('/events/'))) {
      return Promise.reject(new Error('Unknown URL'));
    }
    const reply = replies.length > 1 ? replies.shift()! : replies[0];
    if (reply === 'network-error') return Promise.reject(new TypeError('Failed to fetch'));
    if ('status' in reply) {
      return Promise.resolve({
        ok: false,
        status: reply.status,
        statusText: 'Error',
        json: () => Promise.resolve({}),
      } as Response);
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve(reply) } as Response);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('App shell', () => {
  it('shows the app name once, in the satellite header', () => {
    render(<App />);
    expect(screen.getAllByText('ČSK Live')).toHaveLength(1);
  });

  it('links the satellite header back to the parent site', () => {
    render(<App />);
    expect(screen.getByRole('link', { name: 'Zpět na kanoe.cz' })).toHaveAttribute(
      'href',
      'https://kanoe.cz'
    );
  });

  it('shows the shared package version in the footer', () => {
    render(<App />);
    expect(
      screen.getByRole('contentinfo')
    ).toHaveTextContent(`Powered by c123-live-mini (shared v${SHARED_VERSION})`);
  });
});

describe('Event list page', () => {
  it('uses the branding subtitle as the page heading', () => {
    render(<App />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Živé výsledky kanoistického slalomu' })
    ).toBeInTheDocument();
  });

  it('announces loading while the list is fetched', () => {
    render(<App />);
    expect(screen.getByRole('status', { name: 'Načítám závody' })).toBeInTheDocument();
  });

  it('renders every event card as a real link to its detail route', async () => {
    render(<App />);
    const link = await screen.findByRole('link', { name: /Demo Event/ });
    expect(link).toHaveAttribute('href', '#/events/demo-2026');
    expect(screen.getByRole('link', { name: /Upcoming Event/ })).toHaveAttribute(
      'href',
      '#/events/demo-upcoming'
    );
  });

  it('shows title, subtitle, place and date on the card', async () => {
    render(<App />);
    const link = await screen.findByRole('link', { name: /Demo Event/ });
    const card = within(link);
    expect(card.getByText('Český pohár')).toBeInTheDocument();
    expect(card.getByText('Prague')).toBeInTheDocument();
    expect(card.getByText('5. února – 6. února 2026')).toBeInTheDocument();
  });

  it('labels each card with its Czech event state', async () => {
    mockEvents({ events: [runningEvent, upcomingEvent, finishedEvent] });
    render(<App />);
    expect(within(await screen.findByRole('link', { name: /Demo Event/ })).getByText('probíhá')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Upcoming Event/ })).getByText('startovní listina')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Finished Event/ })).getByText('dokončeno')).toBeInTheDocument();
  });

  it('counts running events in the page title as LIVE • N', async () => {
    render(<App />);
    expect(await screen.findByText('LIVE • 1')).toBeInTheDocument();
  });

  it('shows no live count when nothing is running', async () => {
    mockEvents({ events: [upcomingEvent] });
    render(<App />);
    await screen.findByRole('link', { name: /Upcoming Event/ });
    expect(screen.queryByText(/LIVE •/)).not.toBeInTheDocument();
  });

  it('groups events under section headings with a Czech count line', async () => {
    mockEvents({ events: [runningEvent, upcomingEvent, finishedEvent] });
    render(<App />);
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual([
      expect.stringContaining('Probíhá živě'),
      'Nadcházející',
      'Skončené',
    ]);
    expect(screen.getByText('1 závod běží právě teď')).toBeInTheDocument();
    expect(screen.getByText('1 závod v nejbližší době')).toBeInTheDocument();
    expect(screen.getByText('1 závod už máme za sebou')).toBeInTheDocument();
  });

  it('omits section headings when only one group has events', async () => {
    mockEvents({ events: [upcomingEvent, { ...upcomingEvent, eventId: 'second', mainTitle: 'Second' }] });
    render(<App />);
    await screen.findByRole('link', { name: /Second/ });
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
  });

  it('shows an empty state when no event is published', async () => {
    mockEvents({ events: [] });
    render(<App />);
    expect(await screen.findByText('Žádné závody nejsou k dispozici')).toBeInTheDocument();
    expect(screen.getByText('Momentálně nejsou vypsány žádné závody.')).toBeInTheDocument();
  });

  it('shows the server status on an HTTP error', async () => {
    mockEvents({ status: 503 });
    render(<App />);
    expect(await screen.findByText('Chyba serveru (503)')).toBeInTheDocument();
  });

  it('retries after a network error', async () => {
    mockEvents('network-error', { events: [runningEvent] });
    render(<App />);
    // Title and description both read 'Chyba připojení' for a network error
    expect((await screen.findAllByText('Chyba připojení')).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Zkusit znovu' }));
    expect(await screen.findByRole('link', { name: /Demo Event/ })).toBeInTheDocument();
  });
});
