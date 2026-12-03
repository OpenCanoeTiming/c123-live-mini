import {
  Button,
  EmptyState,
  PageTitle,
  SkeletonCard,
  StatusBadge,
} from '@czechcanoe/rvp-design-system';
import type { EventCardView } from '../view/types';
import { AppShell } from '../components/AppShell';
import { EventList } from '../components/EventList';
import { branding } from '../config/branding';
import styles from './EventListView.module.css';

/** One state group of the list (running, upcoming, finished) that has events. */
export interface EventListSectionView {
  key: string;
  title: string;
  isLive: boolean;
  /** Count line under the heading. */
  description: string;
  events: EventCardView[];
}

/** Everything the event list draws. */
export interface EventListViewModel {
  page: 'loading' | 'error' | 'ready';
  error: string | null;
  /** Running events, counted in the title. */
  liveCount: number;
  /** Section headings only when more than one group has events. */
  showHeadings: boolean;
  /** Non-empty groups in display order; none = no event is published. */
  sections: EventListSectionView[];
}

export interface EventListViewProps {
  view: EventListViewModel;
  onRetry: () => void;
}

/** The event list: presentational, props only. */
export function EventListView({ view, onRetry }: EventListViewProps) {
  return (
    <AppShell maxWidth="md">
      <div className={styles.page}>
        <PageTitle
          title={branding.appSubtitle}
          badges={
            view.liveCount > 0 ? (
              <StatusBadge state="live" label={`LIVE • ${view.liveCount}`} />
            ) : undefined
          }
        />

        {view.page === 'loading' && (
          <SkeletonCard hasImage={false} lines={2} aria-label="Načítám závody" />
        )}

        {view.page === 'error' && (
          <EmptyState
            variant="card"
            title="Chyba připojení"
            description={view.error ?? 'Nepodařilo se připojit k serveru'}
            action={<Button onClick={onRetry}>Zkusit znovu</Button>}
          />
        )}

        {view.page === 'ready' && view.sections.length === 0 && (
          <EmptyState
            variant="card"
            title="Žádné závody nejsou k dispozici"
            description="Momentálně nejsou vypsány žádné závody."
          />
        )}

        {view.page === 'ready' &&
          view.sections.map(({ key, title, isLive, description, events }) => (
            <section key={key} className={styles.section} aria-label={title}>
              {view.showHeadings && (
                <PageTitle
                  as="h2"
                  size="md"
                  title={title}
                  titleAfter={isLive ? <StatusBadge state="live" /> : undefined}
                  meta={description}
                />
              )}
              <EventList events={events} emphasised={isLive} />
            </section>
          ))}
      </div>
    </AppShell>
  );
}
