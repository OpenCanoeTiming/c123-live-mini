/**
 * @vitest-environment jsdom
 *
 * The real calendar shell from typed responses (CO L311, L312; #277 choices 1, 2, 13).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import { createPublicApi, type FetchLike, type ReadResult } from '../transport/api';
import { createFixtureTransport, fixtureCalendar } from '../fixture/fixtureTransport';
import twoDay from '../fixture/fixtures/slalom-two-day-two-classes.json';
import { createTestClock } from '@czechcanoe/rvp-design-system';
import { createEventStore } from '../store/eventStore';
import { LiveEventList } from './LiveEventList';

afterEach(cleanup);

const summary = (eventId: string, name: string, status: PublicEventSummary['status']): PublicEventSummary => ({
  eventId,
  organiserName: 'TJ Test',
  name,
  subtitle: null,
  venue: null,
  dateRange: status === 'upcoming' ? null : { start: '2026-09-19', end: '2026-09-20' },
  status,
  receiving: status === 'live',
  imageUrl: null,
});

describe('the calendar', () => {
  it('renders the groups of the delivered status with their cards', async () => {
    const load = () =>
      Promise.resolve<ReadResult<PublicEventSummary[]>>({
        kind: 'ok',
        body: [summary('a', 'Jarní slalom', 'live'), summary('b', 'Letní slalom', 'upcoming'), summary('c', 'Podzimní slalom', 'finished')],
      });
    render(<LiveEventList load={load} />);
    const link = await screen.findByRole('link', { name: /Jarní slalom/ });
    expect(link).toHaveAttribute('href', '#/events/a');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      expect.stringContaining('Probíhá živě'),
      'Nadcházející',
      'Skončené',
    ]);
    expect(screen.getByText('LIVE • 1')).toBeInTheDocument();
  });

  it("shows a card's image from imageUrl and no picture without one", async () => {
    const withImage = { ...summary('a', 'Jarní slalom', 'live'), imageUrl: '/public/events/a/image?v=2' };
    const load = () => Promise.resolve<ReadResult<PublicEventSummary[]>>({ kind: 'ok', body: [withImage, summary('b', 'Letní slalom', 'upcoming')] });
    render(<LiveEventList load={load} />);
    await screen.findByRole('link', { name: /Jarní slalom/ });
    const imgs = document.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toHaveAttribute('src', '/public/events/a/image?v=2');
    expect(within(screen.getByRole('link', { name: /Letní slalom/ })).queryByRole('img')).toBeNull();
  });

  it('says that there are no events for an empty list', async () => {
    render(<LiveEventList load={() => Promise.resolve({ kind: 'ok', body: [] })} />);
    expect(await screen.findByText('Žádné závody nejsou k dispozici')).toBeInTheDocument();
  });

  it('retries after an error', async () => {
    const load = vi
      .fn<() => Promise<ReadResult<PublicEventSummary[]>>>()
      .mockResolvedValueOnce({ kind: 'network' })
      .mockResolvedValue({ kind: 'ok', body: [summary('a', 'Jarní slalom', 'live')] });
    render(<LiveEventList load={load} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Zkusit znovu' }));
    expect(await screen.findByRole('link', { name: /Jarní slalom/ })).toBeInTheDocument();
  });

  it("holds the fixture's event in fixture mode, live and receiving, with its details and the date range of its Phases", async () => {
    const events = fixtureCalendar([twoDay]);
    expect(events).toEqual([
      {
        eventId: 'evt_twoday',
        organiserName: expect.any(String),
        name: 'Synthetic two-day slalom',
        subtitle: 'Synthetic cup',
        venue: 'Test course',
        dateRange: { start: '2026-09-19', end: '2026-09-20' },
        status: 'live',
        receiving: true,
        imageUrl: null,
      },
    ]);
    render(<LiveEventList load={() => Promise.resolve({ kind: 'ok', body: events })} />);
    expect(await screen.findByRole('link', { name: /Synthetic two-day slalom/ })).toHaveAttribute('href', '#/events/evt_twoday');
  });

  it('the fixture transport reports an event it does not hold as not found', () => {
    const t = createFixtureTransport([twoDay], { clock: createTestClock({ now: 1_000 }), store: createEventStore() });
    t.open('evt_other');
    expect(t.getState()).toEqual({ status: 'event-not-found', eventId: 'evt_other' });
  });
});

describe('a calendar read the client cannot use (#364)', () => {
  it('a 2xx with an HTML body shows the error card with a retry, not the skeleton', async () => {
    const fetch: FetchLike = async () => ({ ok: true, status: 200, json: async () => Promise.reject(new SyntaxError('Unexpected token <')) });
    const api = createPublicApi({ fetch });
    render(<LiveEventList load={() => api.listEvents()} />);
    expect(await screen.findByText('Chyba připojení')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zkusit znovu' })).toBeInTheDocument();
  });

  it('a read that throws shows the error card, and the retry reads again', async () => {
    let calls = 0;
    const load = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new TypeError('boom'))
        : Promise.resolve<ReadResult<PublicEventSummary[]>>({ kind: 'ok', body: [summary('a', 'Jarní slalom', 'live')] });
    };
    render(<LiveEventList load={load} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Zkusit znovu' }));
    expect(await screen.findByRole('link', { name: /Jarní slalom/ })).toBeInTheDocument();
  });
});
