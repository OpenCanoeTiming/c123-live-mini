import { memo } from 'react';
import { EmptyState, FavoritesToggle, ResultsPanel, SearchInput } from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import type { StartlistView } from '../view/types';
import { StartlistTable } from './StartlistTable';

interface StartlistPanelProps {
  /** Rows left after search and favourites-only. */
  view: StartlistView;
  /** Entries of the whole start list. */
  total: number;
  /** A search or favourites-only is on: the footer counts the shown entries. */
  filtered: boolean;
  /** Search (uncontrolled: only the callback). */
  onSearchChange: (q: string) => void;
  /** Remounts the search so its value resets with the page state (#149). */
  searchResetKey?: string;
  onToggleFavorite?: (bib: number, classId: string) => void;
  raceClassId?: string | null;
  showOnlyFavorites?: boolean;
  onShowOnlyFavoritesChange?: (showOnly: boolean) => void;
  favoritesCount?: number;
}

/**
 * Start list in the same DS ResultsPanel as the results: toolbar (search,
 * favourites), the table, and "shown N of M" while a filter is on. A filter
 * that matches nobody keeps the toolbar, so it can be cleared in place.
 */
function StartlistPanelImpl({
  view,
  total,
  filtered,
  onSearchChange,
  searchResetKey,
  onToggleFavorite,
  raceClassId = null,
  showOnlyFavorites = false,
  onShowOnlyFavoritesChange,
  favoritesCount = 0,
}: StartlistPanelProps) {
  const { t } = useI18n();
  const showFavorites = Boolean(onShowOnlyFavoritesChange) && (favoritesCount > 0 || showOnlyFavorites);

  return (
    <ResultsPanel
      toolbarLabel={t('startlist.toolbar')}
      search={
        <SearchInput
          key={searchResetKey}
          size="sm"
          fullWidth
          aria-label={t('search.label')}
          placeholder={t('search.placeholder')}
          onChange={onSearchChange}
          debounceMs={200}
        />
      }
      favorites={
        showFavorites ? (
          <FavoritesToggle
            pressed={showOnlyFavorites}
            count={favoritesCount}
            label={t('favourites.only')}
            onPressedChange={onShowOnlyFavoritesChange}
          />
        ) : undefined
      }
      footer={filtered ? t('startlist.shown', { shown: view.rows.length, total }) : undefined}
    >
      {view.rows.length > 0 ? (
        <StartlistTable
          view={view}
          onToggleFavorite={onToggleFavorite}
          raceClassId={raceClassId}
        />
      ) : (
        <EmptyState
          size="sm"
          title={showOnlyFavorites ? t('startlist.noFavourites.title') : t('startlist.noMatch.title')}
          description={t('startlist.adjust')}
        />
      )}
    </ResultsPanel>
  );
}

/** Re-rendered only when a prop changes, so that a Clock tick leaves it alone (#365). */
export const StartlistPanel = memo(StartlistPanelImpl);
