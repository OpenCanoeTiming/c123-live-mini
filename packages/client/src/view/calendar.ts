/**
 * The calendar (CO L311, L312; CONTRACTS §8.4): the
 * groups from the delivered `status`, in the delivered order, `finished` and
 * `official` together; a card shows the event's name, subtitle, place and
 * `dateRange`; an event nobody has pushed to yet is listed under `upcoming`. An empty list is "no events match".
 */
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import type { ReadResult } from '../transport/api';
import type { EventListViewModel } from '../shell/EventListView';
import type { I18n, MessageKey } from '../i18n';
import type { EventCardStateView, EventCardView } from './types';
import { dateRangeLabel } from './labels';
import { sameOriginPath } from './imagePath';

type Status = PublicEventSummary['status'];

const GROUPS: { key: string; statuses: Status[]; title: MessageKey; describe: MessageKey }[] = [
  { key: 'live', statuses: ['live'], title: 'calendar.live.title', describe: 'calendar.live.describe' },
  { key: 'upcoming', statuses: ['upcoming'], title: 'calendar.upcoming.title', describe: 'calendar.upcoming.describe' },
  { key: 'finished', statuses: ['finished', 'official'], title: 'calendar.finished.title', describe: 'calendar.finished.describe' },
];

const CARD_STATE: Record<Status, { live: true; label: MessageKey } | { live: false; label: MessageKey; variant: 'default' | 'info' }> = {
  live: { live: true, label: 'calendar.state.live' },
  upcoming: { live: false, label: 'calendar.state.upcoming', variant: 'default' },
  finished: { live: false, label: 'calendar.state.finished', variant: 'info' },
  official: { live: false, label: 'calendar.state.finished', variant: 'info' },
};

function cardState(status: Status, { t }: I18n): EventCardStateView {
  const state = CARD_STATE[status];
  return { ...state, label: t(state.label) } as EventCardStateView;
}

function card(e: PublicEventSummary, i18n: I18n): EventCardView {
  return {
    id: e.eventId,
    href: `#/events/${encodeURIComponent(e.eventId)}`,
    title: e.name,
    subtitle: e.subtitle,
    location: e.venue,
    dateLabel: e.dateRange ? dateRangeLabel(e.dateRange.start, e.dateRange.end, i18n) : null,
    imageUrl: sameOriginPath(e.imageUrl),
    state: cardState(e.status, i18n),
  };
}

/** `null` while the calendar is being read. */
export function selectCalendar(result: ReadResult<PublicEventSummary[]> | null, i18n: I18n): EventListViewModel {
  const { t } = i18n;
  if (result === null) return { page: 'loading', error: null, liveCount: 0, showHeadings: false, sections: [] };
  if (result.kind !== 'ok') {
    const error =
      result.kind === 'network' ? t('calendar.error.network') : t('calendar.error.server', { status: result.kind === 'failed' ? result.status : 404 });
    return { page: 'error', error, liveCount: 0, showHeadings: false, sections: [] };
  }
  const sections = GROUPS.map((g) => ({ g, events: result.body.filter((e) => g.statuses.includes(e.status)) }))
    .filter(({ events }) => events.length > 0)
    .map(({ g, events }) => ({
      key: g.key,
      title: t(g.title),
      isLive: g.key === 'live',
      description: t(g.describe, { races: t('calendar.races', { count: events.length }) }),
      events: events.map((e) => card(e, i18n)),
    }));
  return {
    page: 'ready',
    error: null,
    liveCount: result.body.filter((e) => e.status === 'live').length,
    showHeadings: sections.length > 1,
    sections,
  };
}
