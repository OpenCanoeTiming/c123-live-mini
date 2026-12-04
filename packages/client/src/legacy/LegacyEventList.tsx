import { useState, useEffect, useCallback, useMemo } from 'react';
import { getEvents, ApiError, type EventListItem } from '../services/api';
import { toEventCards } from './toView';
import { STATUS_SECTIONS, groupEventsByStatus, sectionDescription } from '../utils/eventList';
import { EventListView, type EventListViewModel } from '../shell/EventListView';

type LoadingState = 'idle' | 'loading' | 'success' | 'error';

/**
 * The event list on the legacy path: loads the events, groups them by state and
 * renders the shell (shell/EventListView).
 */
export function LegacyEventList() {
  const [events, setEvents] = useState<EventListItem[]>([]);
  const [state, setState] = useState<LoadingState>('idle');
  const [error, setError] = useState<string | null>(null);

  const fetchEvents = useCallback(async () => {
    setState('loading');
    setError(null);
    try {
      const data = await getEvents();
      setEvents(data);
      setState('success');
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `Chyba serveru (${err.status})`
          : 'Chyba připojení';
      setError(message);
      setState('error');
    }
  }, []);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const groups = useMemo(() => groupEventsByStatus(events), [events]);
  const liveCount = groups.running.length;
  const visibleSectionCount = STATUS_SECTIONS.filter(
    (s) => groups[s.key].length > 0
  ).length;
  // When only a single status group is non-empty, the section heading is
  // redundant — the title's live count + the cards' own status badges already
  // tell the user what they're looking at. Skip headings in that case.
  const showHeadings = visibleSectionCount > 1;

  const view: EventListViewModel = {
    page: state === 'idle' || state === 'loading' ? 'loading' : state === 'error' ? 'error' : 'ready',
    error,
    liveCount,
    showHeadings,
    sections: STATUS_SECTIONS.filter(({ key }) => groups[key].length > 0).map(({ key, title, isLive }) => ({
      key,
      title,
      isLive: Boolean(isLive),
      description: sectionDescription(key, groups[key].length),
      events: toEventCards(groups[key]),
    })),
  };

  return <EventListView view={view} onRetry={fetchEvents} />;
}
