import { describe, it, expect } from 'vitest';
import {
  classGroupsForDay,
  classTabItems,
  dayItems,
  isClassTabsStandalone,
  navVisibility,
  roundItems,
} from './eventNav';
import type { ClassGroup, DayInfo } from './groupRaces';
import type { RaceInfo } from '../services/api';

function race(raceId: string, raceType: RaceInfo['raceType'], classId = 'K1M'): RaceInfo {
  return { raceId, classId, raceType, raceOrder: 1, startTime: null, raceStatus: 1 };
}

function group(classId: string, raceIds: string[] = [`${classId}_R1`]): ClassGroup {
  const races = raceIds.map((id) => race(id, 'final', classId));
  return { classId, races, displayRaces: races };
}

const sat: DayInfo = { date: '2026-04-18', label: 'So 18.4.', raceIds: new Set(['K1M_R1', 'C1Z_R1']) };
const sun: DayInfo = { date: '2026-04-19', label: 'Ne 19.4.', raceIds: new Set(['K1M_R2']) };

describe('dayItems', () => {
  it('makes one segment per day, labelled with the short weekday and date', () => {
    expect(dayItems([sat, sun])).toEqual([
      { value: '2026-04-18', label: 'So 18.4.' },
      { value: '2026-04-19', label: 'Ne 19.4.' },
    ]);
  });
});

describe('classTabItems', () => {
  it('labels classes by name, falling back to the class id', () => {
    expect(classTabItems([group('K1M'), group('C1Z')], { K1M: 'K1 muži' })).toEqual([
      { id: 'K1M', label: 'K1 muži' },
      { id: 'C1Z', label: 'C1Z' },
    ]);
  });
});

describe('roundItems', () => {
  it('labels rounds in Czech', () => {
    expect(roundItems([race('a', 'qualification'), race('b', 'final')], false)).toEqual([
      { value: 'a', label: 'Kvalifikace' },
      { value: 'b', label: 'Finále' },
    ]);
  });

  it('labels the merged BR2 as "Závod"', () => {
    expect(roundItems([race('K1M_BR2_6', 'best-run-2'), race('K1M_F', 'final')], true)).toEqual([
      { value: 'K1M_BR2_6', label: 'Závod' },
      { value: 'K1M_F', label: 'Finále' },
    ]);
  });
});

describe('isClassTabsStandalone', () => {
  it('puts more than three classes on their own row', () => {
    expect(isClassTabsStandalone([group('A'), group('B'), group('C'), group('D')], {})).toBe(true);
  });

  it('puts long class names (over 12 characters together) on their own row', () => {
    expect(isClassTabsStandalone([group('K1M'), group('C1Z')], { K1M: 'K1 muži', C1Z: 'C1 ženy' })).toBe(true);
  });

  it('keeps a few short classes inline', () => {
    expect(isClassTabsStandalone([group('K1M'), group('C1Z')], {})).toBe(false);
  });
});

describe('classGroupsForDay', () => {
  const groups = [group('K1M', ['K1M_R1', 'K1M_R2']), group('C1Z', ['C1Z_R1'])];

  it('keeps every class without a selected day', () => {
    expect(classGroupsForDay(groups, [sat, sun], null)).toBe(groups);
  });

  it('keeps only the classes racing on the selected day', () => {
    expect(classGroupsForDay(groups, [sat, sun], '2026-04-19').map((g) => g.classId)).toEqual(['K1M']);
  });
});

describe('navVisibility', () => {
  it('shows days only for a multi-day event, in every view', () => {
    expect(navVisibility('schedule', { days: 2, classes: 1, rounds: 1 }).days).toBe(true);
    expect(navVisibility('results', { days: 0, classes: 1, rounds: 1 }).days).toBe(false);
  });

  it('shows classes in results and startlist when there is more than one', () => {
    expect(navVisibility('results', { days: 0, classes: 2, rounds: 1 }).classes).toBe(true);
    expect(navVisibility('startlist', { days: 0, classes: 2, rounds: 1 }).classes).toBe(true);
    expect(navVisibility('results', { days: 0, classes: 1, rounds: 1 }).classes).toBe(false);
  });

  it('hides classes in the event-wide views (on course, programme)', () => {
    expect(navVisibility('oncourse', { days: 0, classes: 3, rounds: 2 }).classes).toBe(false);
    expect(navVisibility('schedule', { days: 0, classes: 3, rounds: 2 }).classes).toBe(false);
  });

  it('shows rounds only in results, and only with more than one round', () => {
    expect(navVisibility('results', { days: 0, classes: 1, rounds: 2 }).rounds).toBe(true);
    expect(navVisibility('startlist', { days: 0, classes: 1, rounds: 2 }).rounds).toBe(false);
    expect(navVisibility('results', { days: 0, classes: 1, rounds: 1 }).rounds).toBe(false);
  });
});
