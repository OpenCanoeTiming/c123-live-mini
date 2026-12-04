/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { StartlistTable } from './StartlistTable';
import type { StartlistDisplayRow } from '../services/api';
import { toStartlistView } from '../legacy/toView';

// Assertions use roles and visible text only, never DS-internal class names.

function row(overrides: Partial<StartlistDisplayRow> & { name: string }): StartlistDisplayRow {
  return {
    startOrder: overrides.startOrder ?? null,
    bib: overrides.bib ?? null,
    athleteId: overrides.athleteId ?? null,
    name: overrides.name,
    club: overrides.club ?? null,
    noc: overrides.noc ?? null,
    catId: overrides.catId ?? null,
    startTime: overrides.startTime ?? null,
    ...(overrides.run1StartTime !== undefined ? { run1StartTime: overrides.run1StartTime } : {}),
    ...(overrides.run2StartTime !== undefined ? { run2StartTime: overrides.run2StartTime } : {}),
  };
}

/** Input shape only: the legacy entries reach StartlistTable as a view type through legacy/toView, as on the page. */
function LegacyStartlistTable({
  entries,
  isFavorite,
  ...props
}: Omit<ComponentProps<typeof StartlistTable>, 'view'> & {
  entries: StartlistDisplayRow[];
  isFavorite?: (bib: number, classId: string) => boolean;
}) {
  return <StartlistTable {...props} view={toStartlistView(entries, { classId: props.raceClassId ?? null, isFavorite })} />;
}

function headers() {
  return screen.getAllByRole('columnheader').map((th) => th.textContent);
}

describe('StartlistTable', () => {
  afterEach(() => cleanup());

  it('shows order, bib, name with club and category tag', () => {
    render(
      <LegacyStartlistTable
        entries={[row({ name: 'Novak J.', club: 'USK Praha', catId: 'U23', startOrder: 3, bib: 12 })]}
      />
    );
    expect(headers()).toEqual(['Poř.', 'St. č.', 'Závodník']);
    const cells = within(screen.getAllByRole('row')[1]).getAllByRole('cell');
    expect(cells[0]).toHaveTextContent('3');
    expect(cells[1]).toHaveTextContent('12');
    expect(cells[2]).toHaveTextContent('Novak J.');
    expect(cells[2]).toHaveTextContent('USK Praha');
    expect(cells[2]).toHaveTextContent('U23');
  });

  it('renders single "Start" column for non-BR rows', () => {
    render(
      <LegacyStartlistTable
        entries={[row({ name: 'Novak J.', startTime: '2026-04-11T09:00:00', startOrder: 1, bib: 1 })]}
      />
    );
    expect(headers()).toContain('Start');
    expect(screen.getByText('09:00')).toBeInTheDocument();
    expect(screen.queryByText('1.')).toBeNull();
  });

  it('leaves the Start column out when no entry has a start time', () => {
    render(<LegacyStartlistTable entries={[row({ name: 'Novak J.', startOrder: 1, bib: 1 })]} />);
    expect(headers()).not.toContain('Start');
  });

  it('shows a dash for a missing time and the raw text when it cannot be parsed', () => {
    render(
      <LegacyStartlistTable
        entries={[
          row({ name: 'A', startTime: '2026-04-11T09:00:00', bib: 1 }),
          row({ name: 'B', startTime: null, bib: 2 }),
          row({ name: 'C', startTime: 'nejasný', bib: 3 }),
        ]}
      />
    );
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('nejasný')).toBeInTheDocument();
  });

  it('renders stacked start times with "1." / "2." labels for BR rows', () => {
    render(
      <LegacyStartlistTable
        entries={[
          row({
            name: 'Novak J.',
            startOrder: 1,
            bib: 1,
            startTime: '2026-04-11T10:00:00',
            run1StartTime: '2026-04-11T08:00:00',
            run2StartTime: '2026-04-11T10:00:00',
          }),
        ]}
      />
    );
    expect(headers()).toContain('Start');
    expect(screen.getByText('1.')).toBeInTheDocument();
    expect(screen.getByText('2.')).toBeInTheDocument();
    expect(screen.getByText('08:00')).toBeInTheDocument();
    expect(screen.getByText('10:00')).toBeInTheDocument();
  });

  it('renders dash for missing run start time (BR1-only entry)', () => {
    render(
      <LegacyStartlistTable
        entries={[
          row({
            name: 'Withdraw W.',
            startOrder: 2,
            bib: 99,
            startTime: '2026-04-11T08:01:00',
            run1StartTime: '2026-04-11T08:01:00',
            run2StartTime: null,
          }),
        ]}
      />
    );
    expect(screen.getByText('08:01')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('toggles a favourite with the star of a row that has a bib', async () => {
    const onToggleFavorite = vi.fn();
    render(
      <LegacyStartlistTable
        entries={[row({ name: 'Novak J.', bib: 7 }), row({ name: 'Bez Čísla' })]}
        isFavorite={(bib) => bib === 7}
        onToggleFavorite={onToggleFavorite}
        raceClassId="K1M"
      />
    );
    const star = screen.getByRole('button', { name: 'Oblíbený: Novak J.' });
    expect(star).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Oblíbený: Bez Čísla' })).toBeNull();
    await userEvent.click(star);
    expect(onToggleFavorite).toHaveBeenCalledWith(7, 'K1M');
  });

  it('has no stars in a race without a class', () => {
    render(
      <LegacyStartlistTable
        entries={[row({ name: 'Novak J.', bib: 7 })]}
        isFavorite={() => false}
        onToggleFavorite={vi.fn()}
        raceClassId={null}
      />
    );
    expect(screen.queryByRole('button', { name: /Oblíbený/ })).toBeNull();
  });

  it('says the start list is empty when it has no entries', () => {
    render(<LegacyStartlistTable entries={[]} />);
    expect(screen.getByText('Startovní listina je prázdná')).toBeInTheDocument();
  });
});
