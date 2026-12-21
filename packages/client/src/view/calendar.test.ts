/**
 * @vitest-environment node
 *
 * The calendar from typed responses of `GET /public/events` (CO L311, L312;
 * CONTRACTS §8.4; #277 choices 1, 2, 13).
 */
import { describe, expect, it } from 'vitest';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import { CZECH } from '../i18n';
import { selectCalendar } from './calendar';

const summary = (
  eventId: string,
  status: PublicEventSummary['status'],
  dateRange: PublicEventSummary['dateRange'] = null,
  over: Partial<PublicEventSummary> = {},
): PublicEventSummary => ({
  eventId,
  organiserName: 'TJ Test',
  name: `Event ${eventId}`,
  subtitle: null,
  venue: null,
  dateRange,
  status,
  receiving: status === 'live',
  imageUrl: null,
  ...over,
});

const ok = (events: PublicEventSummary[]) => selectCalendar({ kind: 'ok', body: events }, CZECH);

describe('calendar', () => {
  it('groups by the delivered status, live, upcoming, then finished and official together, keeping the delivered order', () => {
    const view = ok([
      summary('a', 'live'),
      summary('b', 'upcoming'),
      summary('c', 'finished'),
      summary('d', 'live'),
      summary('e', 'official'),
      summary('f', 'finished'),
    ]);
    expect(view.page).toBe('ready');
    expect(view.sections.map((s) => [s.title, s.events.map((e) => e.id)])).toEqual([
      ['Probíhá živě', ['a', 'd']],
      ['Nadcházející', ['b']],
      ['Skončené', ['c', 'e', 'f']],
    ]);
    expect(view.liveCount).toBe(2);
    expect(view.showHeadings).toBe(true);
  });

  it("gives a card the entry's image, a same-origin path only, and none without one", () => {
    const cards = ok([
      summary('a', 'live', null, { imageUrl: '/public/events/a/image?v=1' }),
      summary('b', 'live'),
      summary('c', 'live', null, { imageUrl: 'https://example.org/c.png' }),
      summary('d', 'live', null, { imageUrl: '//example.org/d.png' }),
    ]).sections.flatMap((s) => s.events);
    expect(cards.map((c) => [c.id, c.imageUrl])).toEqual([
      ['a', '/public/events/a/image?v=1'],
      ['b', null],
      ['c', null],
      ['d', null],
    ]);
  });

  it('gives each state the badge of its card: the live mark, nadcházející, dokončeno', () => {
    const states = ok([summary('a', 'live'), summary('b', 'upcoming'), summary('c', 'finished'), summary('d', 'official')])
      .sections.flatMap((s) => s.events)
      .map((e) => [e.id, e.state.live, e.state.label]);
    expect(states).toEqual([
      ['a', true, 'probíhá'],
      ['b', false, 'nadcházející'],
      ['c', false, 'dokončeno'],
      ['d', false, 'dokončeno'],
    ]);
  });

  it('puts a live event under live while nothing arrives, the state alone deciding', () => {
    const view = ok([summary('l', 'live', null, { receiving: false })]);
    expect(view.sections.map((s) => s.title)).toEqual(['Probíhá živě']);
    expect(view.liveCount).toBe(1);
  });

  it("shows a card's subtitle and place as delivered, none without them", () => {
    const [card] = ok([summary('s', 'upcoming', null, { subtitle: 'Český pohár', venue: 'Praha Troja' })]).sections[0]!.events;
    expect(card).toMatchObject({ subtitle: 'Český pohár', location: 'Praha Troja' });
    const [bare] = ok([summary('t', 'upcoming')]).sections[0]!.events;
    expect(bare).toMatchObject({ subtitle: null, location: null });
  });

  it("shows a card's name and its date range, no date without one", () => {
    const [card] = ok([summary('x', 'live', { start: '2026-09-19', end: '2026-09-20' })]).sections[0]!.events;
    expect(card).toMatchObject({ title: 'Event x', href: '#/events/x', dateLabel: '19. září – 20. září 2026' });
    const [single] = ok([summary('y', 'finished', { start: '2026-09-19', end: '2026-09-19' })]).sections[0]!.events;
    expect(single!.dateLabel).toBe('19. září 2026');
    const [none] = ok([summary('z', 'upcoming')]).sections[0]!.events;
    expect(none!.dateLabel).toBeNull();
  });

  it('says there are no events for an empty list', () => {
    expect(ok([])).toMatchObject({ page: 'ready', sections: [], liveCount: 0 });
  });

  it('shows loading and errors', () => {
    expect(selectCalendar(null, CZECH).page).toBe('loading');
    expect(selectCalendar({ kind: 'network' }, CZECH)).toMatchObject({ page: 'error', error: 'Chyba připojení' });
    expect(selectCalendar({ kind: 'failed', status: 503, code: null }, CZECH)).toMatchObject({
      page: 'error',
      error: 'Chyba serveru (503)',
    });
  });
});
