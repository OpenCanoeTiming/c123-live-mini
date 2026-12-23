import { FrameAgeSourceContext } from '../components/FrameAge';
import { EventDetailView } from '../shell/EventDetailView';
import { useEventView, type EventViewDeps } from './useEventView';

type LiveEventDetailProps = EventViewDeps & { eventId: string; raceId?: string };

/**
 * The event page on the new path: the store and the transport mapped to the
 * shell (shell/EventDetailView).
 */
export function LiveEventDetail({ eventId, raceId, store, transport, calendarEntry }: LiveEventDetailProps) {
  const { view, handlers, frameAge } = useEventView(eventId, raceId, { store, transport, calendarEntry });
  return (
    <FrameAgeSourceContext.Provider value={frameAge}>
      <EventDetailView view={view} {...handlers} />
    </FrameAgeSourceContext.Provider>
  );
}
