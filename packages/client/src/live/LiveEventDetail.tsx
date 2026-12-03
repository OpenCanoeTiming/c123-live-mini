import { EventDetailView } from '../shell/EventDetailView';
import { useEventView, type EventViewDeps } from './useEventView';

type LiveEventDetailProps = EventViewDeps & { eventId: string; raceId?: string };

const ignore = () => {};

/**
 * The event page on the new path: the store and the transport mapped to the
 * shell (shell/EventDetailView). Results, start list, on course and
 * favourites are #294 and #296; their callbacks do nothing yet.
 */
export function LiveEventDetail({ eventId, raceId, store, transport }: LiveEventDetailProps) {
  const { view, handlers } = useEventView(eventId, raceId, { store, transport });
  return (
    <EventDetailView
      view={view}
      {...handlers}
      onCategoryChange={ignore}
      onSearchChange={ignore}
      onToggleFavorite={ignore}
      onShowOnlyFavoritesChange={ignore}
      onToggleExpand={ignore}
      onViewModeChange={ignore}
    />
  );
}
