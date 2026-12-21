import { Avatar, Badge, Card, Icon, StatusBadge } from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import type { EventCardView } from '../view/types';
import styles from './EventList.module.css';

interface EventListProps {
  events: EventCardView[];
  /** Cards of the live section: brand-tinted frame and a larger title. */
  emphasised?: boolean;
}

/** Event cards; each one is a real link to the event's detail route. */
export function EventList({ events, emphasised = false }: EventListProps) {
  const { t } = useI18n();
  return (
    <div className={styles.list}>
      {events.map((event) => {
        const { dateLabel, state } = event;
        return (
          <Card
            key={event.id}
            href={event.href}
            variant="surface"
            tone={emphasised ? 'highlight' : 'default'}
            padding="md"
          >
            <div className={styles.row}>
              {event.imageUrl && (
                // The logo stands next to the event's name: decorative.
                <Avatar
                  src={event.imageUrl}
                  alt=""
                  shape="square"
                  size="xl"
                  loading="lazy"
                  decoding="async"
                  className={styles.fixed}
                />
              )}
              <div className={styles.main}>
                <div className={emphasised ? styles.titleEmphasised : styles.title}>
                  {event.title}
                </div>
                {event.subtitle && <div className={styles.subtitle}>{event.subtitle}</div>}
                {(event.location || dateLabel) && (
                  <div className={styles.meta}>
                    {event.location && (
                      <span className={styles.metaItem}>
                        <Icon name="map-pin" size="sm" aria-label={t('card.place')} className={styles.fixed} />
                        {event.location}
                      </span>
                    )}
                    {dateLabel && (
                      <span className={styles.metaItem}>
                        <Icon name="calendar" size="sm" aria-label={t('card.date')} className={styles.fixed} />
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
                <Icon name="chevron-right" size="md" aria-hidden className={styles.chevron} />
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
