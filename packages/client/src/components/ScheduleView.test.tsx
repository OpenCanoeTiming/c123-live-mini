/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ScheduleView } from './ScheduleView';
import type { RaceInfo } from '../services/api';
import { toScheduleView } from '../legacy/toView';

// Assertions use roles and visible text only, never DS-internal class names.

function race(raceId: string, overrides: Partial<RaceInfo> = {}): RaceInfo {
  return {
    raceId,
    classId: 'K1M',
    raceType: 'final',
    raceOrder: 1,
    startTime: '2026-04-18T09:30:00',
    raceStatus: 1,
    ...overrides,
  };
}

const races = [
  race('K1M_Q', { raceType: 'qualification', raceStatus: 5 }),
  race('K1M_F', { raceOrder: 2, startTime: '2026-04-18T13:00:00', raceStatus: 3 }),
];

function renderSchedule(onRaceClick = vi.fn(), currentRaceId: string | null = 'K1M_F') {
  render(
    <ScheduleView
      days={toScheduleView(races, { classNameMap: { K1M: 'K1 muži' }, eventId: 'e1', currentRaceId })}
      onRaceClick={onRaceClick}
    />
  );
  return onRaceClick;
}

describe('ScheduleView', () => {
  it('lists the races of a day under the day heading', () => {
    renderSchedule();
    const day = screen.getByRole('region', { name: 'Sobota 18.4.' });
    expect(within(day).getByText('09:30')).toBeInTheDocument();
    expect(within(day).getByText('Kvalifikace')).toBeInTheDocument();
    expect(within(day).getAllByRole('link', { name: 'K1 muži' })).toHaveLength(2);
  });

  it('shows the state of each race from its race status', () => {
    renderSchedule(vi.fn(), null);
    expect(screen.getByText('Oficiální')).toBeInTheDocument();
    expect(screen.getByText('Probíhá')).toBeInTheDocument();
  });

  it('makes every race a real link to its deep link', () => {
    renderSchedule();
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['#/events/e1/race/K1M_Q', '#/events/e1/race/K1M_F']);
  });

  it('marks the selected race as current, in text and for assistive technology', () => {
    renderSchedule();
    const [quali, final] = screen.getAllByRole('link');
    expect(final).toHaveAttribute('aria-current', 'page');
    expect(quali).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Aktuální')).toBeInTheDocument();
  });

  it('opens a race in place on a plain click', async () => {
    const onRaceClick = renderSchedule();
    await userEvent.click(screen.getAllByRole('link')[0]);
    expect(onRaceClick).toHaveBeenCalledWith('K1M_Q');
  });

  it('leaves a modified click (new tab) to the browser', () => {
    const onRaceClick = renderSchedule();
    fireEvent.click(screen.getAllByRole('link')[0], { ctrlKey: true });
    expect(onRaceClick).not.toHaveBeenCalled();
  });
});
