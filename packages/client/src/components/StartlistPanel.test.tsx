/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { StartlistPanel } from './StartlistPanel';
import type { StartlistDisplayRow } from '../services/api';
import { toStartlistView } from '../legacy/toView';

// Assertions use roles and visible text only, never DS-internal class names.

function entry(name: string, bib: number): StartlistDisplayRow {
  return { startOrder: bib, bib, athleteId: null, name, club: null, noc: null, catId: null, startTime: null };
}

const entries = [entry('Alpha A.', 1), entry('Beta B.', 2)];

/** Input shape only: the legacy entries reach StartlistPanel as a view type through legacy/toView, as on the page. */
function LegacyStartlistPanel({
  entries,
  ...props
}: Omit<ComponentProps<typeof StartlistPanel>, 'view'> & { entries: StartlistDisplayRow[] }) {
  return <StartlistPanel {...props} view={toStartlistView(entries, { classId: props.raceClassId ?? null })} />;
}

describe('StartlistPanel', () => {
  it('has the search of the results view and reports the query', () => {
    vi.useFakeTimers();
    try {
      const onSearchChange = vi.fn();
      render(<LegacyStartlistPanel entries={entries} total={2} filtered={false} onSearchChange={onSearchChange} />);
      fireEvent.change(screen.getByRole('searchbox', { name: 'Hledat závodníka' }), { target: { value: 'alp' } });
      act(() => vi.advanceTimersByTime(250));
      expect(onSearchChange).toHaveBeenLastCalledWith('alp');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the table of the start list', () => {
    render(<LegacyStartlistPanel entries={entries} total={2} filtered={false} onSearchChange={vi.fn()} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Alpha A.')).toBeInTheDocument();
  });

  it('offers the favourites filter only when there are favourites or the filter is on', async () => {
    const onShow = vi.fn();
    const { rerender } = render(
      <LegacyStartlistPanel
        entries={entries}
        total={2}
        filtered={false}
        onSearchChange={vi.fn()}
        favoritesCount={0}
        showOnlyFavorites={false}
        onShowOnlyFavoritesChange={onShow}
      />
    );
    expect(screen.queryByRole('button', { name: /Jen oblíbení/ })).toBeNull();
    rerender(
      <LegacyStartlistPanel
        entries={entries}
        total={2}
        filtered={false}
        onSearchChange={vi.fn()}
        favoritesCount={2}
        showOnlyFavorites={false}
        onShowOnlyFavoritesChange={onShow}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: /Jen oblíbení/ }));
    expect(onShow).toHaveBeenCalledWith(true);
  });

  it('counts the shown entries while a filter is on', () => {
    const { rerender } = render(
      <LegacyStartlistPanel entries={entries} total={2} filtered={false} onSearchChange={vi.fn()} />
    );
    expect(screen.queryByText(/Zobrazeno/)).toBeNull();
    rerender(<LegacyStartlistPanel entries={entries.slice(0, 1)} total={2} filtered onSearchChange={vi.fn()} />);
    expect(screen.getByText('Zobrazeno 1 z 2')).toBeInTheDocument();
  });

  it('keeps the toolbar when the search matches nobody, so it can be cleared', () => {
    render(<LegacyStartlistPanel entries={[]} total={2} filtered onSearchChange={vi.fn()} />);
    expect(screen.getByText('Žádný závodník neodpovídá hledání')).toBeInTheDocument();
    expect(screen.getByText('Zkuste upravit filtry nebo hledání.')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Hledat závodníka' })).toBeInTheDocument();
  });

  it('says no favourite is in the start list while the favourites filter is on', () => {
    render(
      <LegacyStartlistPanel
        entries={[]}
        total={2}
        filtered
        onSearchChange={vi.fn()}
        favoritesCount={1}
        showOnlyFavorites
        onShowOnlyFavoritesChange={vi.fn()}
      />
    );
    expect(screen.getByText('Žádní oblíbení v této startovce')).toBeInTheDocument();
  });
});
