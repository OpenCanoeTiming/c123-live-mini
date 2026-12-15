import { memo, useCallback, useMemo, type ReactNode } from 'react';
import {
  DataAge,
  EmptyState,
  FavoritesToggle,
  ResultsPanel,
  ResultsTable,
  RunDetail,
  SearchInput,
  Switch,
  type ResultRow,
  type ResultRowId,
  type StatusBadgeState,
} from '@czechcanoe/rvp-design-system';
import type { CategoryOptionView, ResultRowView, ResultsView } from '../view/types';
import { CategoryFilter } from './CategoryFilter';

/** "Detailní" off: rows expand one by one; on: every row is expanded. */
export type ViewMode = 'simple' | 'detailed';

const NO_ROWS = <EmptyState size="sm" title="Žádné výsledky" description="Zkuste upravit hledání nebo filtry." />;
const NO_ROWS_IN_CATEGORY = (
  <EmptyState
    size="sm"
    title="V této kategorii nejsou žádní závodníci v tomto závodě"
    description="Zkuste vybrat jinou kategorii nebo zrušte filtr."
  />
);

interface ResultListProps {
  /** Rows (with their details) and columns of the shown results. */
  view: ResultsView;
  selectedCatId?: string | null;
  expandedRows?: Set<string>;
  onToggleExpand?: (key: string) => void;
  detailedLoading?: Set<string>;
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
  // Search (uncontrolled — no value prop, just onChange callback)
  onSearchChange?: (q: string) => void;
  /** Forces SearchInput to remount, resetting its uncontrolled internal value. Change this
   *  when the filter context changes (e.g. class/category switch) so a stale query can't
   *  stay in the DOM input while the parent state has moved on. See #149. */
  searchResetKey?: string;
  // Category
  categories?: CategoryOptionView[];
  onCategoryChange?: (catId: string | null) => void;
  // Favorites
  onToggleFavorite?: (bib: number, classId: string) => void;
  raceClassId?: string | null;
  showOnlyFavorites?: boolean;
  onShowOnlyFavoritesChange?: (showOnly: boolean) => void;
  favoritesCount?: number;
  // Status line (MIGRATION note d)
  /** State of the shown results (`raceState`). */
  state?: StatusBadgeState;
  /** Progress note, e.g. „po 2. jízdě · 8 z 24 v cíli“ (`resultsProgress`). */
  progress?: string;
  /** Data age in the status line; `undefined` = the page does not follow the event live. */
  receivedAt?: number | null;
}

const EMPTY_SET = new Set<string>();

/**
 * Results of a race: DS ResultsPanel (toolbar · status line) around a
 * ResultsTable whose expanded rows show a RunDetail. Presentational: rows and
 * details come as view types (view/types.ts), all state from the page.
 */
function ResultListImpl({
  view,
  selectedCatId = null,
  expandedRows = EMPTY_SET,
  onToggleExpand,
  detailedLoading = EMPTY_SET,
  viewMode = 'simple',
  onViewModeChange,
  onSearchChange,
  searchResetKey,
  categories = [],
  onCategoryChange,
  onToggleFavorite,
  raceClassId = null,
  showOnlyFavorites = false,
  onShowOnlyFavoritesChange,
  favoritesCount = 0,
  state,
  progress,
  receivedAt,
}: ResultListProps) {
  const rows = useMemo(() => view.rows.map((m) => m.row), [view.rows]);
  const viewById = useMemo(() => {
    const map = new Map<ResultRowId, ResultRowView>();
    for (const m of view.rows) map.set(m.row.id, m);
    return map;
  }, [view.rows]);

  const expandedId = useMemo(
    () => (viewMode === 'detailed' ? rows.map((r) => r.id) : [...expandedRows]),
    [viewMode, rows, expandedRows]
  );

  const handleFavoriteChange = useCallback(
    (row: ResultRow) => {
      const bib = viewById.get(row.id)?.bib;
      // A row without a bib has no star (canFavorite: false); the guard keeps the type narrow.
      if (bib != null && raceClassId) onToggleFavorite?.(bib, raceClassId);
    },
    [viewById, raceClassId, onToggleFavorite]
  );

  const renderDetail = useCallback(
    (row: ResultRow) => {
      const rowView = viewById.get(row.id);
      if (!rowView) return null;
      return <RunDetail {...rowView.detail} loading={detailedLoading.has(String(row.id))} />;
    },
    [viewById, detailedLoading]
  );

  const showCategories = Boolean(onCategoryChange) && categories.length > 0;
  const showFavorites = Boolean(onShowOnlyFavoritesChange) && (favoritesCount > 0 || showOnlyFavorites);
  const hasToolbar = Boolean(onViewModeChange || onSearchChange || showCategories || showFavorites);

  if (rows.length === 0 && !hasToolbar) {
    return (
      <EmptyState
        variant="card"
        title="Zatím žádné výsledky"
        description="Výsledky se zobrazí po zahájení závodu."
      />
    );
  }

  const status =
    progress || receivedAt !== undefined ? (
      <>
        {receivedAt !== undefined && <DataAge receivedAt={receivedAt} />}
        {receivedAt !== undefined && progress && ' · '}
        {progress}
      </>
    ) : undefined;

  return (
    <ResultsPanel
      state={state}
      status={status}
      search={
        onSearchChange && (
          <SearchInput
            key={searchResetKey}
            size="sm"
            fullWidth
            aria-label="Hledat závodníka"
            placeholder="Hledat závodníka..."
            onChange={onSearchChange}
            debounceMs={200}
          />
        )
      }
      filters={
        showCategories && onCategoryChange ? (
          <CategoryFilter
            categories={categories}
            selectedCatId={selectedCatId}
            onCategoryChange={onCategoryChange}
          />
        ) : undefined
      }
      favorites={
        showFavorites ? (
          <FavoritesToggle
            pressed={showOnlyFavorites}
            count={favoritesCount}
            label="Jen oblíbení"
            onPressedChange={onShowOnlyFavoritesChange}
          />
        ) : undefined
      }
      detail={
        onViewModeChange && (
          <Switch
            size="sm"
            label="Detailní"
            labelPosition="left"
            checked={viewMode === 'detailed'}
            onChange={(e) => onViewModeChange(e.target.checked ? 'detailed' : 'simple')}
          />
        )
      }
    >
      <ResultsTable
        rows={rows}
        columns={view.columns}
        caption="Výsledky"
        expandedId={expandedId}
        onToggle={onToggleExpand ? (id) => onToggleExpand(String(id)) : undefined}
        renderDetail={renderDetail}
        onFavoriteChange={onToggleFavorite && raceClassId ? handleFavoriteChange : undefined}
        emptyState={selectedCatId ? NO_ROWS_IN_CATEGORY : NO_ROWS}
      />
    </ResultsPanel>
  );
}

/** Re-rendered only when a prop changes, so that a Clock tick leaves it alone (#365). */
export const ResultList = memo(ResultListImpl);
