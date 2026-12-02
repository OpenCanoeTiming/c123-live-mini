import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Button,
  EmptyState,
  PageTitle,
  SkeletonCard,
  StatusBadge,
} from '@czechcanoe/rvp-design-system';
import { getEvents, ApiError, type EventListItem } from '../services/api';
import { AppShell } from '../components/AppShell';
import { EventList } from '../components/EventList';
import { branding } from '../config/branding';
import { STATUS_SECTIONS, groupEventsByStatus, sectionDescription } from '../utils/eventList';
import styles from './EventListPage.module.css';

type LoadingState = 'idle' | 'loading' | 'success' | 'error';

export function EventListPage() {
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
  const hasAnyEvents = events.length > 0;
  const liveCount = groups.running.length;
  const visibleSectionCount = STATUS_SECTIONS.filter(
    (s) => groups[s.key].length > 0
  ).length;
  // When only a single status group is non-empty, the section heading is
  // redundant — the title's live count + the cards' own status badges already
  // tell the user what they're looking at. Skip headings in that case.
  const showHeadings = visibleSectionCount > 1;
  const isLoading = state === 'idle' || state === 'loading';

  return (
    <AppShell maxWidth="md">
      <div className={styles.page}>
        <PageTitle
          title={branding.appSubtitle}
          badges={
            liveCount > 0 ? (
              <StatusBadge state="live" label={`LIVE • ${liveCount}`} />
            ) : undefined
          }
        />

        {isLoading && (
          // SkeletonCard has no busy semantics of its own; the wrapper announces the load.
          <div role="status" aria-label="Načítám závody">
            <SkeletonCard hasImage={false} lines={2} />
          </div>
        )}

        {state === 'error' && (
          <EmptyState
            variant="card"
            title="Chyba připojení"
            description={error ?? 'Nepodařilo se připojit k serveru'}
            action={<Button onClick={fetchEvents}>Zkusit znovu</Button>}
          />
        )}

        {state === 'success' && !hasAnyEvents && (
          <EmptyState
            variant="card"
            title="Žádné závody nejsou k dispozici"
            description="Momentálně nejsou vypsány žádné závody."
          />
        )}

        {state === 'success' &&
          hasAnyEvents &&
          STATUS_SECTIONS.map(({ key, title, isLive }) =>
            groups[key].length > 0 ? (
              <section key={key} className={styles.section} aria-label={title}>
                {showHeadings && (
                  <PageTitle
                    as="h2"
                    size="md"
                    title={title}
                    titleAfter={isLive ? <StatusBadge state="live" /> : undefined}
                    meta={sectionDescription(key, groups[key].length)}
                  />
                )}
                <EventList events={groups[key]} emphasised={isLive} />
              </section>
            ) : null
          )}
      </div>
    </AppShell>
  );
}
