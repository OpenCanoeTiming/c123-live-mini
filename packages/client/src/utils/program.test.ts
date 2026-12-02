import { describe, it, expect } from 'vitest';
import { formatDayHeader, programState, toProgramDays } from './program';
import type { RaceInfo } from '../services/api';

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

const OPTIONS = { eventId: 'e1', classNameMap: { K1M: 'K1 muži', C1Z: 'C1 ženy' }, currentRaceId: null };

describe('programState (C123 race status: 10 unofficial, 11 official, 12 cancelled)', () => {
  it('shows nothing before the race is on the start', () => {
    for (const s of [1, 2, 3, 4]) expect(programState(s)).toBeUndefined();
  });

  it('shows a running race as live', () => {
    for (const s of [5, 6, 7, 8]) expect(programState(s)).toEqual({ state: 'live', label: 'Probíhá' });
  });

  it('shows a race on hold as stopped', () => {
    expect(programState(9)).toEqual({ state: 'stale', label: 'Přerušeno' });
  });

  it('shows 10 as provisional and 11 as official, like the results panel', () => {
    expect(programState(10)).toEqual({ state: 'provisional' });
    expect(programState(11)).toEqual({ state: 'official' });
  });

  it('shows a cancelled race as cancelled', () => {
    expect(programState(12)).toEqual({ state: 'unknown', label: 'Zrušeno' });
  });
});

describe('formatDayHeader', () => {
  it('names the weekday in full', () => {
    expect(formatDayHeader('2026-04-18')).toBe('Sobota 18.4.');
  });
});

describe('toProgramDays', () => {
  it('lists the races in race order with time, class name and round', () => {
    const [day] = toProgramDays(
      [
        race('C1Z_F', { classId: 'C1Z', raceOrder: 2, startTime: '2026-04-18T11:00:00' }),
        race('K1M_Q', { raceType: 'qualification', raceOrder: 1 }),
      ],
      OPTIONS
    );
    expect(day.rows.map((r) => [r.time, r.title, r.subtitle])).toEqual([
      ['09:30', 'K1 muži', 'Kvalifikace'],
      ['11:00', 'C1 ženy', 'Finále'],
    ]);
  });

  it('links every race to its deep link', () => {
    const [day] = toProgramDays([race('K1M_F')], OPTIONS);
    expect(day.rows[0].href).toBe('#/events/e1/race/K1M_F');
  });

  it('keeps the plain round labels of best-run races, never the merged "Závod"', () => {
    const [day] = toProgramDays(
      [race('K1M_BR1_6', { raceType: 'best-run-1' }), race('K1M_BR2_6', { raceType: 'best-run-2', raceOrder: 2 })],
      OPTIONS
    );
    expect(day.rows.map((r) => r.subtitle)).toEqual(['1. jízda', '2. jízda']);
  });

  it('falls back to the class id, and shows a dash without a start time', () => {
    const days = toProgramDays([race('X_F', { classId: 'X', startTime: null })], OPTIONS);
    expect(days[0].rows[0]).toMatchObject({ title: 'X', time: '—' });
  });

  it('marks the selected race as current', () => {
    const [day] = toProgramDays([race('K1M_Q'), race('K1M_F', { raceOrder: 2 })], { ...OPTIONS, currentRaceId: 'K1M_F' });
    expect(day.rows.map((r) => r.current)).toEqual([false, true]);
  });

  it('groups the races by day under a weekday heading, also for a single day', () => {
    expect(toProgramDays([race('K1M_F')], OPTIONS).map((d) => d.label)).toEqual(['Sobota 18.4.']);
    const days = toProgramDays(
      [race('K1M_F', { startTime: '2026-04-19T09:00:00', raceOrder: 1 }), race('C1Z_F', { classId: 'C1Z', raceOrder: 2 })],
      OPTIONS
    );
    expect(days.map((d) => d.label)).toEqual(['Sobota 18.4.', 'Neděle 19.4.']);
  });

  it('puts races without a start time last in a group without heading', () => {
    const days = toProgramDays([race('X_F', { startTime: null, raceOrder: 1 }), race('K1M_F', { raceOrder: 2 })], OPTIONS);
    expect(days.map((d) => d.label)).toEqual(['Sobota 18.4.', null]);
  });

  it('is one list without heading when no race has a start time', () => {
    const days = toProgramDays([race('K1M_F', { startTime: null })], OPTIONS);
    expect(days).toHaveLength(1);
    expect(days[0].label).toBeNull();
  });

  it('adds the progress where the page has it', () => {
    const [day] = toProgramDays([race('K1M_Q'), race('K1M_F', { raceOrder: 2 })], {
      ...OPTIONS,
      progress: { raceId: 'K1M_F', done: 8, total: 24 },
    });
    expect(day.rows.map((r) => r.progress)).toEqual([undefined, '8 z 24 v cíli']);
  });
});
