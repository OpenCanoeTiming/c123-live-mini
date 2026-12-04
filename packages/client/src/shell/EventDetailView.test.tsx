/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import { EventDetailView, type EventDetailViewModel } from './EventDetailView';

// Assertions use roles and visible text only, never DS-internal class names.

const NOW = Date.UTC(2027, 3, 10, 10, 0, 0);

/** Hand-written: no data source, no mapping, only what the shell draws. */
const view: EventDetailViewModel = {
  page: 'ready',
  error: null,
  header: { title: 'Jarní slalom', initials: 'JS', imageUrl: null, status: 'running' },
  live: true,
  connectionState: 'connected',
  hasConnected: true,
  receivedAt: NOW,
  nav: {
    days: [],
    classes: [
      { id: 'K1M', label: 'K1 muži' },
      { id: 'C1Z', label: 'C1 ženy' },
    ],
    classesStandalone: false,
    rounds: [],
  },
  selection: { day: null, classId: 'K1M', raceId: 'K1M_F', catId: null, raceClassId: 'K1M' },
  dataView: 'startlist',
  onCourse: {
    riders: [{ key: 'K1M-12', bib: 12, name: 'NOVÁK Jan', running: true, time: 64.12, total: 64.12 }],
    isOpen: true,
    receivedAt: NOW,
    stale: false,
    started: 1,
  },
  race: 'success',
  results: { kind: 'empty' },
  viewMode: 'simple',
  expandedRows: new Set(),
  detailedLoading: new Set(),
  categories: [],
  startlist: {
    view: {
      rows: [{ id: 's7', order: 1, bib: 7, name: 'Dvořák Petr', club: 'USK Praha', categoryTag: null, starts: [] }],
      start: 'none',
    },
    total: 1,
    filtered: false,
  },
  programme: [],
  favorites: { showOnly: false, count: 0 },
  noRaces: false,
};

describe('EventDetailView', () => {
  it('draws the page from one view object and reports choices through its callbacks', async () => {
    const onClassChange = vi.fn();
    const onViewChange = vi.fn();
    render(
      <ClockProvider clock={createTestClock({ now: NOW })}>
        <EventDetailView
          view={view}
          onBack={vi.fn()}
          onDayChange={vi.fn()}
          onClassChange={onClassChange}
          onRoundChange={vi.fn()}
          onViewChange={onViewChange}
          onCategoryChange={vi.fn()}
          onSearchChange={vi.fn()}
          onToggleFavorite={vi.fn()}
          onShowOnlyFavoritesChange={vi.fn()}
          onToggleExpand={vi.fn()}
          onViewModeChange={vi.fn()}
          onToggleOnCourse={vi.fn()}
          onProgrammeRaceClick={vi.fn()}
        />
      </ClockProvider>
    );

    expect(screen.getByText('Jarní slalom')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Na trati' })).getByText('NOVÁK Jan')).toBeInTheDocument();
    expect(screen.getByText('Dvořák Petr')).toBeInTheDocument();

    await userEvent.click(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C1 ženy' }));
    expect(onClassChange).toHaveBeenCalledWith('C1Z');

    const bottomBar = screen.getByRole('navigation', { name: 'Zobrazení dat' });
    await userEvent.click(within(bottomBar).getByRole('button', { name: 'Program' }));
    expect(onViewChange).toHaveBeenCalledWith('schedule');
  });
});
