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
import { useI18n } from '../i18n';
import { brandingOf } from '../config/branding';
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
  const i18n = useI18n();
  const { t } = i18n;
  const branding = brandingOf(i18n);
  return (
    <AppShell maxWidth="md">
      <div className={styles.page}>
        <PageTitle
          title={branding.appSubtitle}
          badges={
            view.liveCount > 0 ? (
              <StatusBadge state="live" label={t('calendar.liveBadge', { count: view.liveCount })} />
            ) : undefined
          }
        />

        {view.page === 'loading' && (
          <SkeletonCard hasImage={false} lines={2} aria-label={t('calendar.loading')} />
        )}

        {view.page === 'error' && (
          <EmptyState
            variant="card"
            title={t('calendar.error.title')}
            description={view.error ?? t('calendar.error.fallback')}
            action={<Button onClick={onRetry}>{t('calendar.retry')}</Button>}
          />
        )}

        {view.page === 'ready' && view.sections.length === 0 && (
          <EmptyState
            variant="card"
            title={t('calendar.empty.title')}
            description={t('calendar.empty.description')}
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
