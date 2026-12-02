import { describe, it, expect } from 'vitest';
import { phaseStatus } from './raceStatus';

describe('phaseStatus (CONTRACTS §3.1 closed set of the Canoe123 race status)', () => {
  it('maps every Canoe123 race status', () => {
    const table: Array<[number, string]> = [
      [0, 'scheduled'],
      [1, 'scheduled'],
      [2, 'paused'],
      [3, 'running'],
      [4, 'unofficial'],
      [5, 'official'],
      [6, 'revised'],
      [7, 'cancelled'],
      [8, 'scheduled'],
      [9, 'unofficial'],
      [10, 'protested'],
      [11, 'paused'],
      [12, 'scheduled'],
      [13, 'postponed'],
    ];
    for (const [status, phase] of table) expect([status, phaseStatus(status)]).toEqual([status, phase]);
  });

  it('is "other" outside the 14 values, and unknown without a status', () => {
    expect(phaseStatus(14)).toBe('other');
    expect(phaseStatus(-1)).toBe('other');
    expect(phaseStatus(null)).toBeNull();
    expect(phaseStatus(undefined)).toBeNull();
  });
});
