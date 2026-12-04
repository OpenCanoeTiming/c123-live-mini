import { EventDetailView } from '../shell/EventDetailView';
import { useEventView, type EventViewDeps } from './useEventView';

type LiveEventDetailProps = EventViewDeps & { eventId: string; raceId?: string };

/**
 * The event page on the new path: the store and the transport mapped to the
 * shell (shell/EventDetailView).
 */
export function LiveEventDetail({ eventId, raceId, store, transport, calendarStatus }: LiveEventDetailProps) {
  const { view, handlers } = useEventView(eventId, raceId, { store, transport, calendarStatus });
  return <EventDetailView view={view} {...handlers} />;
}
