/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import type { ComponentProps } from 'react';
import { ResultList } from './ResultList';
import type { CategoryInfo, ResultEntry, ResultsResponse } from '../services/api';
import type { RunDetailData } from '../hooks/useEventLiveState';
import { toCategoryOptions, toResultsView } from '../legacy/toView';

// Assertions use roles and visible text only, never DS-internal class names.

function result(overrides: Partial<ResultEntry> & { name: string }): ResultEntry {
  return {
    rnk: overrides.rnk ?? 1,
    bib: overrides.bib ?? 1,
    athleteId: overrides.athleteId ?? null,
    name: overrides.name,
    club: overrides.club ?? null,
    noc: overrides.noc ?? null,
    catId: overrides.catId ?? null,
    catRnk: overrides.catRnk ?? null,
    time: overrides.time ?? null,
    pen: overrides.pen ?? null,
    total: overrides.total ?? null,
    totalBehind: overrides.totalBehind ?? null,
    catTotalBehind: overrides.catTotalBehind ?? null,
    status: overrides.status ?? null,
  };
}

function buildData(results?: ResultEntry[]): ResultsResponse {
  return {
    race: {
      raceId: 'R1',
      classId: 'K1M',
      raceType: 'F',
      raceStatus: 2,
    },
    results: results ?? [
      result({ name: 'Alpha A.', bib: 1, rnk: 1, time: 8520, pen: 200, total: 8720 }),
      result({ name: 'Beta B.', bib: 2, rnk: 2, time: 9000, pen: 0, total: 9000, totalBehind: '+2.80' }),
    ],
  };
}

const categories: CategoryInfo[] = [
  { catId: 'U23', name: 'U23', firstYear: null, lastYear: null, classIds: [] },
] as unknown as CategoryInfo[];

type LegacyResultListProps = Omit<ComponentProps<typeof ResultList>, 'view' | 'categories'> & {
  data: ResultsResponse;
  isBestRun?: boolean;
  detailedCache?: Record<string, RunDetailData>;
  isFavorite?: (bib: number, classId: string) => boolean;
  categories?: CategoryInfo[];
};

/** Input shape only: the legacy fixture reaches ResultList as view types through legacy/toView, as on the page. */
function LegacyResultList({ data, isBestRun = false, detailedCache, isFavorite, categories, ...props }: LegacyResultListProps) {
  const view = toResultsView(data, {
    isBestRun,
    selectedCatId: props.selectedCatId ?? null,
    classId: props.raceClassId ?? null,
    isFavorite,
    detailedCache,
  });
  return <ResultList {...props} view={view} categories={categories && toCategoryOptions(categories)} />;
}

describe('ResultList search reset behavior (#149)', () => {
  it('changing searchResetKey remounts the SearchInput so its internal value resets', () => {
    const onSearchChange = vi.fn();
    const { rerender } = render(
      <LegacyResultList data={buildData()} onSearchChange={onSearchChange} searchResetKey="K1M|" />
    );

    // The DS SearchInput debounces onChange; the bug was the DOM value lingering after the state moved on.
    const input = screen.getByPlaceholderText('Hledat závodníka...') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'alp' } });
    expect(input.value).toBe('alp');

    rerender(<LegacyResultList data={buildData()} onSearchChange={onSearchChange} searchResetKey="C1W|" />);

    const inputAfter = screen.getByPlaceholderText('Hledat závodníka...') as HTMLInputElement;
    expect(inputAfter.value).toBe('');
  });

  it('stable searchResetKey preserves user-typed text across rerenders', () => {
    const onSearchChange = vi.fn();
    const { rerender } = render(
      <LegacyResultList data={buildData()} onSearchChange={onSearchChange} searchResetKey="K1M|" />
    );

    const input = screen.getByPlaceholderText('Hledat závodníka...') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'bet' } });
    expect(input.value).toBe('bet');

    rerender(<LegacyResultList data={buildData()} onSearchChange={onSearchChange} searchResetKey="K1M|" />);

    const inputAfter = screen.getByPlaceholderText('Hledat závodníka...') as HTMLInputElement;
    expect(inputAfter.value).toBe('bet');
  });

  it('names the search field for screen readers', () => {
    render(<LegacyResultList data={buildData()} onSearchChange={vi.fn()} />);
    expect(screen.getByRole('searchbox', { name: 'Hledat závodníka' })).toBeInTheDocument();
  });
});

describe('ResultList — table', () => {
  it('shows names, clubs, times, penalties, results and gaps', () => {
    render(
      <LegacyResultList
        data={buildData([
          result({ name: 'Alpha A.', club: 'USK Praha', bib: 1, rnk: 1, time: 8520, pen: 200, total: 8720 }),
          result({ name: 'Beta B.', bib: 2, rnk: 2, time: 9000, pen: 0, total: 9000, totalBehind: '+2.80' }),
        ])}
      />
    );
    const table = screen.getByRole('table');
    expect(within(table).getByRole('rowheader', { name: /Alpha A\./ })).toBeInTheDocument();
    expect(within(table).getAllByText('USK Praha').length).toBeGreaterThan(0);
    expect(within(table).getAllByText('85.20').length).toBeGreaterThan(0);
    expect(within(table).getAllByText('87.20').length).toBeGreaterThan(0);
    expect(within(table).getAllByText('+2.80').length).toBeGreaterThan(0);
  });

  it('shows a status as its mark and lists it last', () => {
    render(
      <LegacyResultList
        data={buildData([
          result({ name: 'Out O.', bib: 3, rnk: null, status: 'DNF' }),
          result({ name: 'Alpha A.', bib: 1, rnk: 1, time: 8520, pen: 0, total: 8520 }),
        ])}
      />
    );
    expect(screen.getAllByText('DNF').length).toBeGreaterThan(0);
    const names = screen.getAllByRole('rowheader').map((th) => th.textContent);
    expect(names[0]).toContain('Alpha A.');
    expect(names[1]).toContain('Out O.');
  });

  it('expands a row through its toggle with the detail cache key', async () => {
    const onToggleExpand = vi.fn();
    render(<LegacyResultList data={buildData()} onToggleExpand={onToggleExpand} />);
    await userEvent.click(screen.getByRole('button', { name: 'Detail: Beta B.' }));
    expect(onToggleExpand).toHaveBeenCalledWith('R1-2');
  });

  it('renders the run detail of an expanded row: loading, then the breakdown, then no data', () => {
    const { rerender } = render(
      <LegacyResultList
        data={buildData()}
        onToggleExpand={vi.fn()}
        expandedRows={new Set(['R1-1'])}
        detailedLoading={new Set(['R1-1'])}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('Načítám detail');

    rerender(
      <LegacyResultList
        data={buildData()}
        onToggleExpand={vi.fn()}
        expandedRows={new Set(['R1-1'])}
        detailedCache={{
          'R1-1': {
            time: 8520, pen: 200, total: 8720, prevTime: null, prevPen: null, prevTotal: null, prevGates: null,
            gates: [{ number: 4, type: 'reverse', penalty: 2 }],
          },
        }}
      />
    );
    expect(screen.getByText('Celkem')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Branka 4: 2 s, proti proudu' })).toBeInTheDocument();

    rerender(
      <LegacyResultList data={buildData()} onToggleExpand={vi.fn()} expandedRows={new Set(['R1-1'])} detailedCache={{}} />
    );
    expect(screen.getByText('Detail není k dispozici')).toBeInTheDocument();
  });

  it('shows the category rank next to the bib in the run detail, the category alone when the rank is not known', () => {
    const detail = {
      time: 8520, pen: 200, total: 8720, prevTime: null, prevPen: null, prevTotal: null, prevGates: null, gates: [],
    };
    const data = buildData([
      result({ name: 'Alpha A.', bib: 1, rnk: 1, catId: 'DM', catRnk: 2, time: 8520, pen: 200, total: 8720 }),
      result({ name: 'Beta B.', bib: 2, rnk: 2, catId: 'DM', catRnk: null, time: 9000, pen: 0, total: 9000 }),
    ]);
    render(
      <LegacyResultList
        data={data}
        onToggleExpand={vi.fn()}
        expandedRows={new Set(['R1-1', 'R1-2'])}
        detailedCache={{ 'R1-1': detail, 'R1-2': detail }}
      />
    );
    // As in #159: a category without a rank is shown without a number (DS RunDetailRank.rank omitted).
    const byText = (text: string) => (_: string, el: Element | null) =>
      el?.firstElementChild?.tagName === 'B' && el.textContent === text;
    expect(screen.getAllByText(byText('2. DM'))).toHaveLength(1);
    expect(screen.queryAllByText((_, el) => /–\s*DM$/.test(el?.textContent ?? '') && el?.children.length === 1)).toHaveLength(0);
  });

  it('expands every row in the detailed view', () => {
    render(<LegacyResultList data={buildData()} onToggleExpand={vi.fn()} viewMode="detailed" />);
    expect(screen.getByRole('button', { name: 'Detail: Alpha A.' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Detail: Beta B.' })).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('ResultList — toolbar', () => {
  it('switches the detailed view with "Detailní"', async () => {
    const onViewModeChange = vi.fn();
    render(<LegacyResultList data={buildData()} viewMode="simple" onViewModeChange={onViewModeChange} />);
    await userEvent.click(screen.getByRole('switch', { name: 'Detailní' }));
    expect(onViewModeChange).toHaveBeenCalledWith('detailed');
  });

  it('offers the category filter in the toolbar', async () => {
    const onCategoryChange = vi.fn();
    render(<LegacyResultList data={buildData()} categories={categories} onCategoryChange={onCategoryChange} />);
    const toolbar = screen.getByRole('group', { name: 'Nástroje tabulky' });
    await userEvent.click(within(toolbar).getByRole('button', { name: /Kategorie/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: /U23/ }));
    expect(onCategoryChange).toHaveBeenCalledWith('U23');
  });

  it('hides the favourites toggle while there are no favourites and the filter is off', () => {
    render(
      <LegacyResultList data={buildData()} favoritesCount={0} showOnlyFavorites={false} onShowOnlyFavoritesChange={vi.fn()} />
    );
    expect(screen.queryByRole('button', { name: /Jen oblíbení/ })).not.toBeInTheDocument();
  });

  it('shows the favourites toggle with the count and switches the filter', async () => {
    const onShowOnlyFavoritesChange = vi.fn();
    render(
      <LegacyResultList
        data={buildData()}
        favoritesCount={3}
        showOnlyFavorites={false}
        onShowOnlyFavoritesChange={onShowOnlyFavoritesChange}
      />
    );
    const toggle = screen.getByRole('button', { name: 'Jen oblíbení (3)' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(toggle);
    expect(onShowOnlyFavoritesChange).toHaveBeenCalledWith(true);
  });

  it('stars an athlete by bib and race class', async () => {
    const onToggleFavorite = vi.fn();
    render(
      <LegacyResultList
        data={buildData()}
        raceClassId="K1M"
        isFavorite={(bib) => bib === 1}
        onToggleFavorite={onToggleFavorite}
      />
    );
    expect(screen.getByRole('button', { name: 'Oblíbený: Alpha A.' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Oblíbený: Beta B.' }));
    expect(onToggleFavorite).toHaveBeenCalledWith(2, 'K1M');
  });

  it('does not expand the row when the star is clicked', async () => {
    const onToggleExpand = vi.fn();
    render(
      <LegacyResultList
        data={buildData()}
        raceClassId="K1M"
        isFavorite={() => false}
        onToggleFavorite={vi.fn()}
        expandedRows={new Set()}
        onToggleExpand={onToggleExpand}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Oblíbený: Beta B.' }));
    expect(onToggleExpand).not.toHaveBeenCalled();
  });

  it('has no stars without a race class', () => {
    render(<LegacyResultList data={buildData()} raceClassId={null} isFavorite={() => false} onToggleFavorite={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Oblíbený/ })).not.toBeInTheDocument();
  });
});

describe('ResultList — empty states', () => {
  it('keeps the toolbar and says so when the search or favourites leave no rows', () => {
    render(<LegacyResultList data={buildData([])} onSearchChange={vi.fn()} />);
    expect(screen.getByText('Žádné výsledky')).toBeInTheDocument();
    expect(screen.getByText('Zkuste upravit hledání nebo filtry.')).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('keeps the toolbar with the category filter when the category has no rows', () => {
    render(
      <LegacyResultList
        data={buildData([])}
        selectedCatId="U23"
        categories={categories}
        onCategoryChange={vi.fn()}
        onSearchChange={vi.fn()}
      />
    );
    expect(screen.getByText('V této kategorii nejsou žádní závodníci v tomto závodě')).toBeInTheDocument();
    expect(screen.getByText('Zkuste vybrat jinou kategorii nebo zrušte filtr.')).toBeInTheDocument();
    // The filter stays reachable, so it can be cleared in place.
    expect(screen.getByRole('button', { name: /U23/ })).toBeInTheDocument();
  });

  it('without rows and without a toolbar shows that results come later', () => {
    render(<LegacyResultList data={buildData([])} />);
    expect(screen.getByText('Zatím žádné výsledky')).toBeInTheDocument();
    expect(screen.getByText('Výsledky se zobrazí po zahájení závodu.')).toBeInTheDocument();
  });
});

describe('ResultList — status line (MIGRATION note d)', () => {
  it('shows the state, the progress and the data age in one line', () => {
    const clock = createTestClock({ now: 100_000 });
    render(
      <ClockProvider clock={clock}>
        <LegacyResultList data={buildData()} state="provisional" progress="po 2. jízdě · 8 z 24 v cíli" receivedAt={95_000} />
      </ClockProvider>
    );
    expect(screen.getByText('Předběžné')).toBeInTheDocument();
    expect(screen.getByText(/po 2\. jízdě · 8 z 24 v cíli/)).toBeInTheDocument();
    expect(screen.getByText(/před 5 s/)).toBeInTheDocument();
  });

  it('has no data age when the page does not follow the event live', () => {
    render(<LegacyResultList data={buildData()} progress="1 z 2 v cíli" />);
    expect(screen.getByText(/1 z 2 v cíli/)).toBeInTheDocument();
    expect(screen.queryByText(/aktualizováno/)).not.toBeInTheDocument();
  });
});
