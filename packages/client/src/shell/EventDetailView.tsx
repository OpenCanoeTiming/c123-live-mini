import { useRef } from 'react';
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
import { isPerRaceView, type DataView } from '../utils/dataView';
import { AppShell } from '../components/AppShell';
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
    /** The on-course set's `asOf` as delivered; `null` before any push, absent on the legacy path. */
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
  startlist: { view: StartlistView; total: number; filtered: boolean } | null;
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
  onSearchChange: (query: string) => void;
  onToggleFavorite: (bib: number, classId: string) => void;
  onShowOnlyFavoritesChange: (showOnly: boolean) => void;
  onToggleExpand: (key: string) => void;
  onViewModeChange: (mode: ViewMode) => void;
  onToggleOnCourse: () => void;
  onProgrammeRaceClick: (raceId: string) => void;
}

/** The event page: presentational, props only. */
export function EventDetailView({
  view,
  onBack,
  onDayChange,
  onClassChange,
  onRoundChange,
  onViewChange,
  onCategoryChange,
  onSearchChange,
  onToggleFavorite,
  onShowOnlyFavoritesChange,
  onToggleExpand,
  onViewModeChange,
  onToggleOnCourse,
  onProgrammeRaceClick,
}: EventDetailViewProps) {
  const headerRef = useRef<HTMLElement>(null);
  const headerCondensed = useCondensedOnScroll(headerRef);

  if (view.page === 'error') {
    return (
      <AppShell>
        <section>
          <Card>
            <EmptyState
              title={view.error?.title ?? 'Chyba'}
              description={view.error?.description ?? 'Neznámá chyba'}
              action={<Button onClick={onBack}>Zpět na přehled závodů</Button>}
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

  return (
    <AppShell
      stickyHeader={
        view.header && (
          <EventHeader
            event={view.header}
            live={view.live}
            connectionState={view.connectionState}
            hasConnected={view.hasConnected}
            receivedAt={view.receivedAt}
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
              title="Na trati nikdo není"
              description="Jakmile závodník vyjede, objeví se tady."
            />
          </Card>
        )}

        {perRaceView && view.race === 'loading' && <SkeletonCard />}

        {perRaceView && view.race === 'error' && (
          <Card>
            <EmptyState
              title="Chyba načítání"
              description="Nepodařilo se načíst výsledky ani startovní listinu."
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
            onToggleFavorite={onToggleFavorite}
            raceClassId={selection.raceClassId}
            showOnlyFavorites={view.favorites.showOnly}
            onShowOnlyFavoritesChange={onShowOnlyFavoritesChange}
            favoritesCount={view.favorites.count}
            state={results.state}
            progress={results.progress}
            receivedAt={results.receivedAt}
          />
        )}

        {raceLoaded && dataView === 'results' && results.kind === 'emptyCategory' && (
          <Card>
            <EmptyState
              title="V této kategorii nejsou žádní závodníci v tomto závodě"
              description="Zkuste vybrat jinou kategorii nebo zrušte filtr."
            />
          </Card>
        )}

        {raceLoaded && dataView === 'results' && results.kind === 'empty' && (
          <Card>
            <EmptyState
              title="Zatím žádné výsledky"
              description="Výsledky se zobrazí po zahájení závodu."
            />
          </Card>
        )}

        {raceLoaded && dataView === 'startlist' && startlist && (
          <StartlistPanel
            view={startlist.view}
            total={startlist.total}
            filtered={startlist.filtered}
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
              title="Startovní listina není k dispozici"
              description="Startovní listina pro tento závod zatím nebyla zveřejněna."
            />
          </Card>
        )}

        {dataView === 'schedule' && <ScheduleView days={view.programme} onRaceClick={onProgrammeRaceClick} />}

        {view.noRaces && view.race !== 'loading' && (
          <Card>
            <EmptyState
              title="Žádné závody"
              description="Pro tuto akci nebyly naplánovány žádné závody."
            />
          </Card>
        )}
      </section>
    </AppShell>
  );
}
