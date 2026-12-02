import { Avatar, Badge, Card, Icon, StatusBadge } from '@czechcanoe/rvp-design-system';
import type { EventListItem } from '../services/api';
import { eventCardState, formatEventDate } from '../utils/eventList';
import styles from './EventList.module.css';

interface EventListProps {
  events: EventListItem[];
  /** Cards of the live section: brand-tinted frame and a larger title. */
  emphasised?: boolean;
}

/**
 * Event cards; each one is a real link to the event's detail route.
 *
 * `fill="none"` on every Icon: interim until the DS Icon stops passing `fill={undefined}`
 * over Lucide's default (unfilled glyphs render solid black otherwise, see #270).
 */
export function EventList({ events, emphasised = false }: EventListProps) {
  return (
    <div className={styles.list}>
      {events.map((event) => {
        const dateLabel = formatEventDate(event.startDate, event.endDate);
        const state = eventCardState(event.status);
        return (
          <Card
            key={event.eventId}
            href={`#/events/${event.eventId}`}
            variant="surface"
            tone={emphasised ? 'highlight' : 'default'}
            padding="md"
          >
            <div className={styles.row}>
              {event.imageUrl && (
                // Avatar falls back to alt "Avatar" for an empty alt, so the logo gets a short name.
                <Avatar
                  src={event.imageUrl}
                  alt="Logo závodu"
                  shape="square"
                  size="xl"
                  loading="lazy"
                  decoding="async"
                  className={styles.fixed}
                />
              )}
              <div className={styles.main}>
                <div className={emphasised ? styles.titleEmphasised : styles.title}>
                  {event.mainTitle}
                </div>
                {event.subTitle && <div className={styles.subtitle}>{event.subTitle}</div>}
                {(event.location || dateLabel) && (
                  <div className={styles.meta}>
                    {event.location && (
                      <span className={styles.metaItem}>
                        <Icon name="map-pin" size="sm" aria-label="Místo" fill="none" className={styles.fixed} />
                        {event.location}
                      </span>
                    )}
                    {dateLabel && (
                      <span className={styles.metaItem}>
                        <Icon name="calendar" size="sm" aria-label="Datum" fill="none" className={styles.fixed} />
                        {dateLabel}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className={styles.side}>
                {state.live ? (
                  <StatusBadge state="live" label={state.label} />
                ) : (
                  <Badge variant={state.variant} size="md">
                    {state.label}
                  </Badge>
                )}
                <Icon name="chevron-right" size="md" aria-hidden className={styles.chevron} fill="none" />
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
