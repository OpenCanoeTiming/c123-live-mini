import { memo, useContext, useRef } from 'react';
import {
  Button,
  Card,
  EmptyState,
  SkeletonCard,
  type SegmentedControlItem,
  type StatusBadgeState,
  type TabItem,
} from '@czechcanoe/rvp-design-system';
import type {
  CategoryOptionView,
  ConnectionStateView,
  EventHeaderView,
  OnCourseRiderView,
  ResultsView,
  ScheduleDayView,
  StartlistView,
} from '../view/types';
import { useI18n } from '../i18n';
import { isPerRaceView, type DataView } from '../utils/dataView';
import { AppShell } from '../components/AppShell';
import { FrameAgeContext, FrameAgeSourceContext } from '../components/FrameAge';
import { EventHeader } from '../components/EventHeader';
import { EventNav } from '../components/EventNav';
import { ViewBottomBar } from '../components/ViewBottomBar';
import { ResultList, type ViewMode } from '../components/ResultList';
import { StartlistPanel } from '../components/StartlistPanel';
import { OnCoursePanel } from '../components/OnCoursePanel';
import { ScheduleView } from '../components/ScheduleView';
import { useCondensedOnScroll } from '../hooks/useCondensedOnScroll';
import styles from './EventDetailView.module.css';

/** Loading state of the selected race (results and start list). */
export type RaceLoadState = 'idle' | 'loading' | 'success' | 'error';

/** What the results view shows once the race has loaded. */
export type ResultsPanelView =
  | {
      kind: 'list';
      view: ResultsView;
      state?: StatusBadgeState;
      progress: string;
      /** Rows of the standing before search, favourites and club filter. */
      total?: number;
      /** Data age of the status line; `undefined` = not a live event. */
      receivedAt?: number | null;
    }
  /** A category is selected and has nobody in this race. */
  | { kind: 'emptyCategory' }
  /** No results yet. */
  | { kind: 'empty' };

/** Everything the event page draws. */
export interface EventDetailViewModel {
  page: 'loading' | 'error' | 'ready';
  error: { title: string; description: string } | null;
  header: EventHeaderView | null;
  live: boolean;
  connectionState: ConnectionStateView;
  hasConnected: boolean;
  /** `clock.now()` at the last data receipt. */
  receivedAt: number | null;
  /** Items of the navigation band; an empty list hides that control. */
  nav: {
    days: SegmentedControlItem[];
    classes: TabItem[];
    classesStandalone: boolean;
    rounds: SegmentedControlItem[];
  };
  selection: {
    day: string | null;
    classId: string | null;
    raceId: string | null;
    catId: string | null;
    /** Class of the selected race (favourites key). */
    raceClassId: string | null;
  };
  dataView: DataView;
  onCourse: {
    riders: OnCourseRiderView[];
    phaseLabel?: string;
    isOpen: boolean;
    receivedAt: number | null;
    stale: boolean;
    /** The on-course set's `asOf` as delivered; `null` before any push. */
    asOf?: string | null;
    /** Riders who have started. */
    started: number;
  };
  race: RaceLoadState;
  results: ResultsPanelView;
  viewMode: ViewMode;
  expandedRows: Set<string>;
  detailedLoading: Set<string>;
  categories: CategoryOptionView[];
  /** The start list of the selected race; `null` = none published. */
  startlist: { view: StartlistView; total: number; filtered: boolean; clubs: string[] } | null;
  /** Clubs of the shown results, sorted. */
  resultClubs: string[];
  /** The chosen club; `null` = all. */
  club: string | null;
  programme: ScheduleDayView[];
  favorites: { showOnly: boolean; count: number };
  /** The event has no races at all. */
  noRaces: boolean;
}

export interface EventDetailViewProps {
  view: EventDetailViewModel;
  onBack: () => void;
  onDayChange: (day: string) => void;
  onClassChange: (classId: string) => void;
  onRoundChange: (raceId: string) => void;
  onViewChange: (view: DataView) => void;
  onCategoryChange: (catId: string | null) => void;
  onClubChange: (club: string | null) => void;
  onSearchChange: (query: string) => void;
  onToggleFavorite: (bib: number, classId: string) => void;
  onShowOnlyFavoritesChange: (showOnly: boolean) => void;
  onToggleExpand: (key: string) => void;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleOnCourse: () => void;
  onProgrammeRaceClick: (raceId: string) => void;
}

/** The event page: presentational, props only. */
function EventDetailViewImpl({
  view,
  onBack,
  onDayChange,
  onClassChange,
  onRoundChange,
  onViewChange,
  onCategoryChange,
  onClubChange,
  onSearchChange,
  onToggleFavorite,
  onShowOnlyFavoritesChange,
  onToggleExpand,
  onViewModeChange,
  onToggleOnCourse,
  onProgrammeRaceClick,
}: EventDetailViewProps) {
  const { t } = useI18n();
  const hasSource = useContext(FrameAgeSourceContext) !== null;
  const headerRef = useRef<HTMLElement>(null);
  const headerCondensed = useCondensedOnScroll(headerRef);

  if (view.page === 'error') {
    return (
      <AppShell>
        <section>
          <Card>
            <EmptyState
              title={view.error?.title ?? t('detail.error.title')}
              description={view.error?.description ?? t('detail.error.unknown')}
              action={<Button onClick={onBack}>{t('detail.back')}</Button>}
            />
          </Card>
        </section>
      </AppShell>
    );
  }

  if (view.page === 'loading') {
    return (
      <AppShell>
        <section>
          <SkeletonCard />
        </section>
      </AppShell>
    );
  }

  const { selection, dataView, results, startlist } = view;
  const perRaceView = isPerRaceView(dataView);
  const raceLoaded = view.race === 'success';

  const page = (
    <AppShell
      stickyHeader={
        view.header && (
          <EventHeader
            event={view.header}
            live={view.live}
            connectionState={view.connectionState}
            hasConnected={view.hasConnected}
            condensed={headerCondensed}
            headerRef={headerRef}
          />
        )
      }
      banner={
        <EventNav
          days={view.nav.days}
          selectedDay={selection.day}
          onDayChange={onDayChange}
          classes={view.nav.classes}
          selectedClassId={selection.classId}
          onClassChange={onClassChange}
          classesStandalone={view.nav.classesStandalone}
          rounds={view.nav.rounds}
          selectedRaceId={selection.raceId}
          onRoundChange={onRoundChange}
          view={dataView}
          onViewChange={onViewChange}
        />
      }
      bottomBar={<ViewBottomBar view={dataView} onViewChange={onViewChange} />}
    >
      <section className={styles.pageWrapper}>
        <OnCoursePanel
          riders={view.onCourse.riders}
          phaseLabel={view.onCourse.phaseLabel}
          isOpen={view.onCourse.isOpen}
          onToggle={onToggleOnCourse}
          receivedAt={view.onCourse.receivedAt}
          stale={view.onCourse.stale}
        />

        {dataView === 'oncourse' && view.onCourse.started === 0 && (
          <Card>
            <EmptyState
              title={t('oncourse.empty.title')}
              description={t('oncourse.empty.description')}
            />
          </Card>
        )}

        {perRaceView && view.race === 'loading' && <SkeletonCard />}

        {perRaceView && view.race === 'error' && (
          <Card>
            <EmptyState
              title={t('detail.loadError.title')}
              description={t('detail.loadError.description')}
            />
          </Card>
        )}

        {raceLoaded && dataView === 'results' && results.kind === 'list' && (
          <ResultList
            view={results.view}
            selectedCatId={selection.catId}
            expandedRows={view.expandedRows}
            onToggleExpand={onToggleExpand}
            detailedLoading={view.detailedLoading}
            viewMode={view.viewMode}
            onViewModeChange={onViewModeChange}
            onSearchChange={onSearchChange}
            searchResetKey={`${selection.classId ?? ''}|${selection.catId ?? ''}`}
            categories={view.categories}
            onCategoryChange={onCategoryChange}
            clubs={view.resultClubs}
            club={view.club}
            onClubChange={onClubChange}
            total={results.total}
            onToggleFavorite={onToggleFavorite}
            raceClassId={selection.raceClassId}
            showOnlyFavorites={view.favorites.showOnly}
            onShowOnlyFavoritesChange={onShowOnlyFavoritesChange}
            favoritesCount={view.favorites.count}
            state={results.state}
            progress={results.progress}
            showDataAge={results.receivedAt !== undefined}
          />
        )}

        {raceLoaded && dataView === 'results' && results.kind === 'emptyCategory' && (
          <Card>
            <EmptyState
              title={t('results.emptyCategory.title')}
              description={t('results.emptyCategory.description')}
            />
          </Card>
        )}

        {raceLoaded && dataView === 'results' && results.kind === 'empty' && (
          <Card>
            <EmptyState
              title={t('results.none.title')}
              description={t('results.none.description')}
            />
          </Card>
        )}

        {raceLoaded && dataView === 'startlist' && startlist && (
          <StartlistPanel
            view={startlist.view}
            total={startlist.total}
            filtered={startlist.filtered}
            clubs={startlist.clubs}
            club={view.club}
            onClubChange={onClubChange}
            onSearchChange={onSearchChange}
            searchResetKey={`startlist|${selection.classId ?? ''}|${selection.catId ?? ''}`}
            onToggleFavorite={onToggleFavorite}
            raceClassId={selection.raceClassId}
            showOnlyFavorites={view.favorites.showOnly}
            onShowOnlyFavoritesChange={onShowOnlyFavoritesChange}
            favoritesCount={view.favorites.count}
          />
        )}

        {raceLoaded && dataView === 'startlist' && !startlist && (
          <Card>
            <EmptyState
              title={t('startlist.unavailable.title')}
              description={t('startlist.unavailable.description')}
            />
          </Card>
        )}

        {dataView === 'schedule' && <ScheduleView days={view.programme} onRaceClick={onProgrammeRaceClick} />}

        {view.noRaces && view.race !== 'loading' && (
          <Card>
            <EmptyState
              title={t('detail.noRaces.title')}
              description={t('detail.noRaces.description')}
            />
          </Card>
        )}
      </section>
    </AppShell>
  );

  // The data age reads the page's source when there is one; the frame time of the view is only for a page without.
  return <FrameAgeContext.Provider value={hasSource ? null : view.receivedAt}>{page}</FrameAgeContext.Provider>;
}

/** Drawn again only when the view or a handler changes: a frame that changes nothing the page shows leaves it alone. */
export const EventDetailView = memo(EventDetailViewImpl);
