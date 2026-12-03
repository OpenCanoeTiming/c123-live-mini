import { EmptyState, FavoritesToggle, ResultsPanel, SearchInput } from '@czechcanoe/rvp-design-system';
import type { StartlistView } from '../view/types';
import { shownCount } from '../utils/startlist';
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
 * favourites), the table, and "Zobrazeno N z M" while a filter is on. A filter
 * that matches nobody keeps the toolbar, so it can be cleared in place.
 */
export function StartlistPanel({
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
  const showFavorites = Boolean(onShowOnlyFavoritesChange) && (favoritesCount > 0 || showOnlyFavorites);

  return (
    <ResultsPanel
      toolbarLabel="Filtry startovní listiny"
      search={
        <SearchInput
          key={searchResetKey}
          size="sm"
          fullWidth
          aria-label="Hledat závodníka"
          placeholder="Hledat závodníka..."
          onChange={onSearchChange}
          debounceMs={200}
        />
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
      footer={filtered ? shownCount(view.rows.length, total) : undefined}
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
          title={showOnlyFavorites ? 'Žádní oblíbení v této startovce' : 'Žádný závodník neodpovídá hledání'}
          description="Zkuste upravit filtry nebo hledání."
        />
      )}
    </ResultsPanel>
  );
}
