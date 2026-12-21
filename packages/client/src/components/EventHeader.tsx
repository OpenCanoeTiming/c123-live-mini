import { memo, type ComponentProps } from 'react';
import {
  Avatar,
  DataAge,
  EventHeader as DsEventHeader,
  StatusBadge,
} from '@czechcanoe/rvp-design-system';
import type { ConnectionStateView, EventHeaderView } from '../view/types';
import { useI18n } from '../i18n';
import { eventStatusBadge, liveConnection } from '../utils/eventHeader';

interface EventHeaderProps {
  event: EventHeaderView;
  /** The event is followed live (socket open or opening); omitted for static events. */
  live?: boolean;
  connectionState?: ConnectionStateView;
  /** The socket has opened at least once on this page. */
  hasConnected?: boolean;
  /** `clock.now()` at the last data receipt (see EventDetailPage). */
  receivedAt?: number | null;
  /** One-row variant once the page is scrolled. */
  condensed?: boolean;
  /** The DS EventHeader element (measured by useCondensedOnScroll). */
  headerRef?: ComponentProps<typeof DsEventHeader>['ref'];
}

/** Sticky navy band of the event page: back link, name, status, data age, logo. */
function EventHeaderImpl({
  event,
  live = false,
  connectionState = 'disconnected',
  hasConnected = false,
  receivedAt = null,
  condensed = false,
  headerRef,
}: EventHeaderProps) {
  const i18n = useI18n();
  const { connection, stale } = live
    ? liveConnection(connectionState, hasConnected)
    : { connection: undefined, stale: false };
  const badge = eventStatusBadge(event.status, stale, i18n);
  const initials = event.initials;

  return (
    <DsEventHeader
      ref={headerRef}
      title={event.title}
      titleAs="h1"
      subtitle={event.subtitle}
      backHref="#/"
      status={badge ? <StatusBadge state={badge.state} label={badge.label} /> : undefined}
      dataAge={live ? <DataAge receivedAt={receivedAt} connection={connection} /> : undefined}
      logo={
        event.imageUrl ? (
          // Event posters are upright (5 : 7); the initials stay as the fallback of a broken image.
          // Decorative: the poster stands next to the event's name.
          <Avatar src={event.imageUrl} alt="" shape="portrait" size="md" initials={initials} />
        ) : (
          <Avatar initials={initials} shape="square" size="md" color="primary" />
        )
      }
      condensed={condensed}
    />
  );
}

/** Re-rendered only when a prop changes, so that a Clock tick leaves it alone (#365). */
export const EventHeader = memo(EventHeaderImpl);
