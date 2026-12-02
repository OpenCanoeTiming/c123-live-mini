/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventNav, type EventNavProps } from './EventNav';

// Assertions use roles and visible text only, never DS-internal class names.

function renderNav(overrides: Partial<EventNavProps> = {}) {
  const props: EventNavProps = {
    days: [],
    selectedDay: null,
    onDayChange: vi.fn(),
    classes: [],
    selectedClassId: null,
    onClassChange: vi.fn(),
    classesStandalone: false,
    rounds: [],
    selectedRaceId: null,
    onRoundChange: vi.fn(),
    view: 'results',
    onViewChange: vi.fn(),
    ...overrides,
  };
  render(<EventNav {...props} />);
  return props;
}

const days = [
  { value: '2026-04-18', label: 'So 18.4.' },
  { value: '2026-04-19', label: 'Ne 19.4.' },
];
const classes = [
  { id: 'K1M', label: 'K1 muži' },
  { id: 'C1Z', label: 'C1 ženy' },
];
const rounds = [
  { value: 'K1M_Q', label: 'Kvalifikace' },
  { value: 'K1M_F', label: 'Finále' },
];

describe('EventNav', () => {
  it('switches days with a radio group', async () => {
    const props = renderNav({ days, selectedDay: '2026-04-18' });
    const group = screen.getByRole('radiogroup', { name: 'Den' });
    expect(within(group).getByRole('radio', { name: 'So 18.4.' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(within(group).getByRole('radio', { name: 'Ne 19.4.' }));
    expect(props.onDayChange).toHaveBeenCalledWith('2026-04-19');
  });

  it('shows no day switch without days', () => {
    renderNav();
    expect(screen.queryByRole('radiogroup', { name: 'Den' })).not.toBeInTheDocument();
  });

  it('switches classes with nav tabs in a named landmark', async () => {
    const props = renderNav({ classes, selectedClassId: 'K1M' });
    const nav = screen.getByRole('navigation', { name: 'Třída' });
    expect(within(nav).getByRole('tab', { name: 'K1 muži' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(within(nav).getByRole('tab', { name: 'C1 ženy' }));
    expect(props.onClassChange).toHaveBeenCalledWith('C1Z');
  });

  it('shows no class tabs without classes', () => {
    renderNav();
    expect(screen.queryByRole('navigation', { name: 'Třída' })).not.toBeInTheDocument();
  });

  it('switches rounds with a radio group', async () => {
    const props = renderNav({ rounds, selectedRaceId: 'K1M_F' });
    const group = screen.getByRole('radiogroup', { name: 'Kolo' });
    expect(within(group).getByRole('radio', { name: 'Finále' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(within(group).getByRole('radio', { name: 'Kvalifikace' }));
    expect(props.onRoundChange).toHaveBeenCalledWith('K1M_Q');
  });

  it('offers the four views as one radio group (desktop view switch)', async () => {
    const props = renderNav({ view: 'startlist' });
    const group = screen.getByRole('radiogroup', { name: 'Zobrazení dat' });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Výsledky',
      'Startovka',
      'Na trati',
      'Program',
    ]);
    expect(within(group).getByRole('radio', { name: 'Startovka' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(within(group).getByRole('radio', { name: 'Program' }));
    expect(props.onViewChange).toHaveBeenCalledWith('schedule');
  });
});
