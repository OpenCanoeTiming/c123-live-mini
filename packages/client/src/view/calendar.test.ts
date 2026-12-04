/**
 * @vitest-environment node
 *
 * The calendar from typed responses of `GET /public/events` (CO L311, L312;
 * CONTRACTS §8.4; #277 choices 1, 2, 13).
 */
import { describe, expect, it } from 'vitest';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import { selectCalendar } from './calendar';

const summary = (eventId: string, status: PublicEventSummary['status'], dateRange: PublicEventSummary['dateRange'] = null): PublicEventSummary => ({
  eventId,
  organiserName: 'TJ Test',
  name: `Event ${eventId}`,
  dateRange,
  status,
});

const ok = (events: PublicEventSummary[]) => selectCalendar({ kind: 'ok', body: events });

describe('calendar', () => {
  it('groups by the delivered status, live, upcoming, past, keeping the delivered order', () => {
    const view = ok([
      summary('a', 'live'),
      summary('b', 'upcoming'),
      summary('c', 'past'),
      summary('d', 'live'),
      summary('e', 'past'),
    ]);
    expect(view.page).toBe('ready');
    expect(view.sections.map((s) => [s.key, s.events.map((e) => e.id)])).toEqual([
      ['live', ['a', 'd']],
      ['upcoming', ['b']],
      ['past', ['c', 'e']],
    ]);
    expect(view.liveCount).toBe(2);
    expect(view.showHeadings).toBe(true);
  });

  it('puts a past event under past, whatever its Phases do', () => {
    const view = ok([summary('p', 'past', { start: '2026-09-19', end: '2026-09-19' })]);
    expect(view.sections.map((s) => s.key)).toEqual(['past']);
    expect(view.liveCount).toBe(0);
    expect(view.sections[0]!.events[0]!.state).toMatchObject({ live: false });
  });

  it("shows a card's name and its date range, no date without one", () => {
    const [card] = ok([summary('x', 'live', { start: '2026-09-19', end: '2026-09-20' })]).sections[0]!.events;
    expect(card).toMatchObject({ title: 'Event x', href: '#/events/x', dateLabel: '19. září – 20. září 2026' });
    const [single] = ok([summary('y', 'past', { start: '2026-09-19', end: '2026-09-19' })]).sections[0]!.events;
    expect(single!.dateLabel).toBe('19. září 2026');
    const [none] = ok([summary('z', 'upcoming')]).sections[0]!.events;
    expect(none!.dateLabel).toBeNull();
  });

  it('says there are no events for an empty list', () => {
    expect(ok([])).toMatchObject({ page: 'ready', sections: [], liveCount: 0 });
  });

  it('shows loading and errors', () => {
    expect(selectCalendar(null).page).toBe('loading');
    expect(selectCalendar({ kind: 'network' })).toMatchObject({ page: 'error', error: 'Chyba připojení' });
    expect(selectCalendar({ kind: 'failed', status: 503, code: null })).toMatchObject({
      page: 'error',
      error: 'Chyba serveru (503)',
    });
  });
});
