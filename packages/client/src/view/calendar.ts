/**
 * The calendar (CO L311, L312; CONTRACTS §8.4; #277 choices 1, 2, 13): the
 * groups from the delivered `status`, in the delivered order, `finished` and
 * `official` together; a card shows the event's name, subtitle, place and
 * `dateRange`. An empty list is "no events match".
 */
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import type { ReadResult } from '../transport/api';
import type { EventListViewModel } from '../shell/EventListView';
import type { EventCardStateView, EventCardView } from './types';
import { dateRangeLabel } from './labels';
import { sameOriginPath } from './imagePath';

type Status = PublicEventSummary['status'];

const GROUPS: { key: string; statuses: Status[]; title: string; describe: (n: string) => string }[] = [
  { key: 'live', statuses: ['live'], title: 'Probíhá živě', describe: (n) => `${n} běží právě teď` },
  { key: 'upcoming', statuses: ['upcoming'], title: 'Nadcházející', describe: (n) => `${n} v nejbližší době` },
  { key: 'finished', statuses: ['finished', 'official'], title: 'Skončené', describe: (n) => `${n} už máme za sebou` },
];

const CARD_STATE: Record<Status, EventCardStateView> = {
  live: { live: true, label: 'probíhá' },
  upcoming: { live: false, label: 'nadcházející', variant: 'default' },
  finished: { live: false, label: 'dokončeno', variant: 'info' },
  official: { live: false, label: 'dokončeno', variant: 'info' },
};

function raceCount(n: number): string {
  if (n === 1) return '1 závod';
  if (n >= 2 && n <= 4) return `${n} závody`;
  return `${n} závodů`;
}

function card(e: PublicEventSummary): EventCardView {
  return {
    id: e.eventId,
    href: `#/events/${encodeURIComponent(e.eventId)}`,
    title: e.name,
    subtitle: e.subtitle,
    location: e.venue,
    dateLabel: e.dateRange ? dateRangeLabel(e.dateRange.start, e.dateRange.end) : null,
    imageUrl: sameOriginPath(e.imageUrl),
    state: CARD_STATE[e.status],
  };
}

/** `null` while the calendar is being read. */
export function selectCalendar(result: ReadResult<PublicEventSummary[]> | null): EventListViewModel {
  if (result === null) return { page: 'loading', error: null, liveCount: 0, showHeadings: false, sections: [] };
  if (result.kind !== 'ok') {
    const error = result.kind === 'network' ? 'Chyba připojení' : `Chyba serveru (${result.kind === 'failed' ? result.status : 404})`;
    return { page: 'error', error, liveCount: 0, showHeadings: false, sections: [] };
  }
  const sections = GROUPS.map((g) => ({ g, events: result.body.filter((e) => g.statuses.includes(e.status)) }))
    .filter(({ events }) => events.length > 0)
    .map(({ g, events }) => ({
      key: g.key,
      title: g.title,
      isLive: g.key === 'live',
      description: g.describe(raceCount(events.length)),
      events: events.map(card),
    }));
  return {
    page: 'ready',
    error: null,
    liveCount: result.body.filter((e) => e.status === 'live').length,
    showHeadings: sections.length > 1,
    sections,
  };
}
