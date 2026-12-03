import { EventDetailView } from '../shell/EventDetailView';
import { useEventView, type EventViewDeps } from './useEventView';

type LiveEventDetailProps = EventViewDeps & { eventId: string; raceId?: string };

const ignore = () => {};

/**
 * The event page on the new path: the store and the transport mapped to the
 * shell (shell/EventDetailView). On course and favourites are #296; their
 * callbacks do nothing yet.
 */
export function LiveEventDetail({ eventId, raceId, store, transport }: LiveEventDetailProps) {
  const { view, handlers } = useEventView(eventId, raceId, { store, transport });
  return (
    <EventDetailView
      view={view}
      {...handlers}
      onToggleFavorite={ignore}
      onShowOnlyFavoritesChange={ignore}
    />
  );
}
