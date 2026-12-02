import { describe, it, expect } from 'vitest';
import { formatStartTime, shownCount, startColumn, toStartlistRows } from './startlist';
import type { StartlistDisplayRow } from '../services/api';

function entry(overrides: Partial<StartlistDisplayRow> & { name: string }): StartlistDisplayRow {
  return {
    startOrder: null,
    bib: null,
    athleteId: null,
    club: null,
    noc: null,
    catId: null,
    startTime: null,
    ...overrides,
  };
}

describe('formatStartTime', () => {
  it('formats a time as local HH:MM', () => {
    expect(formatStartTime('2026-04-11T09:05:00')).toBe('09:05');
  });

  it('shortens a bare time of day (as Canoe123 sends it) to HH:MM', () => {
    expect(formatStartTime('8:30:00')).toBe('08:30');
    expect(formatStartTime('10:06:45')).toBe('10:06');
    expect(formatStartTime('10:06')).toBe('10:06');
  });

  it('shows a dash for a missing time and the raw text when it cannot be parsed', () => {
    expect(formatStartTime(null)).toBe('—');
    expect(formatStartTime(undefined)).toBe('—');
    expect(formatStartTime('po 2. jízdě')).toBe('po 2. jízdě');
  });
});

describe('startColumn (interim until the DS StartlistTable can hide its Start column, see #270)', () => {
  it('is left out when no entry has a start time', () => {
    expect(startColumn([entry({ name: 'A' }), entry({ name: 'B' })])).toBe('none');
  });

  it('is one time per row when some entry has a start time', () => {
    expect(startColumn([entry({ name: 'A' }), entry({ name: 'B', startTime: '2026-04-11T09:00:00' })])).toBe('single');
  });

  it('stacks both runs for a merged best-run start list with a time', () => {
    expect(
      startColumn([entry({ name: 'A', run1StartTime: '2026-04-11T08:00:00', run2StartTime: null })])
    ).toBe('pair');
  });

  it('is left out for a merged best-run start list without any time', () => {
    expect(startColumn([entry({ name: 'A', run1StartTime: null, run2StartTime: null })])).toBe('none');
  });
});

describe('toStartlistRows', () => {
  it('keeps the start order, or numbers the rows when the order is missing', () => {
    const rows = toStartlistRows([entry({ name: 'A', startOrder: 5 }), entry({ name: 'B' })], { classId: 'K1M' });
    expect(rows.map((r) => r.order)).toEqual([5, 2]);
  });

  it('maps identity, category tag and club', () => {
    const [row] = toStartlistRows([entry({ name: 'Novák J.', bib: 7, club: 'USK', catId: 'U23' })], { classId: 'K1M' });
    expect(row).toMatchObject({ bib: 7, name: 'Novák J.', club: 'USK', categoryTag: 'U23' });
  });

  it('gives every row a distinct key, also for duplicate athletes', () => {
    const rows = toStartlistRows(
      [entry({ name: 'A', athleteId: 'x', startOrder: 1 }), entry({ name: 'A', athleteId: 'x', startOrder: 1 })],
      { classId: 'K1M' }
    );
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
  });

  it('carries the favourite state only for a row with a bib in a race with a class', () => {
    const isFavorite = (bib: number, classId: string) => bib === 7 && classId === 'K1M';
    const rows = toStartlistRows([entry({ name: 'A', bib: 7 }), entry({ name: 'B', bib: 8 }), entry({ name: 'C' })], {
      classId: 'K1M',
      isFavorite,
    });
    expect(rows.map((r) => r.favorite)).toEqual([true, false, undefined]);
    expect(toStartlistRows([entry({ name: 'A', bib: 7 })], { classId: null, isFavorite })[0].favorite).toBeUndefined();
  });

  it('formats the start times for the start column: one per row, or both runs in run order', () => {
    const single = toStartlistRows([entry({ name: 'A', startTime: '2026-04-11T09:00:00' })], { classId: 'K1M' });
    expect(single[0].starts).toEqual(['09:00']);
    const pair = toStartlistRows(
      [entry({ name: 'A', startTime: '2026-04-11T10:00:00', run1StartTime: null, run2StartTime: '2026-04-11T10:00:00' })],
      { classId: 'K1M' }
    );
    expect(pair[0].starts).toEqual(['—', '10:00']);
  });
});

describe('shownCount', () => {
  it('says how many of the start list are shown', () => {
    expect(shownCount(3, 24)).toBe('Zobrazeno 3 z 24');
  });
});
