import { describe, it, expect } from 'vitest';
import {
  parseDiff,
  raceState,
  resolveBrRuns,
  resultsProgress,
  resultsProgressCounts,
  rowId,
  seconds,
  sortMarksLast,
  toGates,
  toMark,
  toResultRow,
  toResultRows,
  toRunDetail,
  type RowMapOptions,
} from './mapToResultsTable';
import type { ResultEntry } from '../services/api';
import type { RunDetailData } from '../hooks/useEventLiveState';

function makeResult(overrides: Partial<ResultEntry> = {}): ResultEntry {
  return {
    athleteId: 'ath-1',
    bib: 1,
    name: 'Test Athlete',
    club: 'Club A',
    noc: 'CZE',
    catId: null,
    time: 8520,
    pen: 200,
    total: 8720,
    rnk: 1,
    totalBehind: null,
    catRnk: null,
    catTotalBehind: null,
    status: null,
    prevRnk: null,
    ...overrides,
  } as ResultEntry;
}

const SINGLE: RowMapOptions = { raceId: 'K1M_F', isBestRun: false, selectedCatId: null, classId: 'K1M' };
const BR: RowMapOptions = { raceId: 'K1M_BR2', isBestRun: true, selectedCatId: null, classId: 'K1M' };

const known = (value: number) => ({ state: 'known', value });

describe('seconds', () => {
  it('converts API hundredths to seconds and keeps null as not known', () => {
    expect(seconds(8520)).toBe(85.2);
    expect(seconds(0)).toBe(0);
    expect(seconds(null)).toBeNull();
    expect(seconds(undefined)).toBeNull();
  });
});

describe('toResultRow — single-run race', () => {
  it('maps the identity fields', () => {
    const row = toResultRow(makeResult({ catId: 'U23' }), 0, SINGLE);
    expect(row.name).toBe('Test Athlete');
    expect(row.club).toBe('Club A');
    expect(row.bib).toBe(1);
    expect(row.rank).toEqual(known(1));
    // The age-category tag follows the name.
    expect(row.categoryTag).toBe('U23');
  });

  it('keys the row like the detail cache (raceId-bib)', () => {
    expect(toResultRow(makeResult({ bib: 25 }), 3, SINGLE).id).toBe('K1M_F-25');
    expect(rowId('K1M_F', makeResult({ bib: 25 }), 3)).toBe('K1M_F-25');
  });

  it('converts times from hundredths to seconds: run time, penalty, result', () => {
    const row = toResultRow(makeResult({ time: 8520, pen: 200, total: 8720 }), 0, SINGLE);
    expect(row.runs).toEqual([{ time: 85.2, penalty: 2 }]);
    expect(row.result).toEqual(known(87.2));
  });

  it('shows no penalty for a clean run or a missing penalty (the old blank Trest)', () => {
    expect(toResultRow(makeResult({ pen: 0 }), 0, SINGLE).runs[0].penalty).toBeUndefined();
    expect(toResultRow(makeResult({ pen: null }), 0, SINGLE).runs[0].penalty).toBeUndefined();
  });

  it('handles null times as not known', () => {
    const row = toResultRow(makeResult({ time: null, pen: null, total: null }), 0, SINGLE);
    expect(row.runs[0].time).toBeNull();
    expect(row.result.state).not.toBe('known');
  });

  it('marks podium places 1–3 from the shown rank', () => {
    expect(toResultRow(makeResult({ rnk: 1 }), 0, SINGLE).podium).toBe(1);
    expect(toResultRow(makeResult({ rnk: 3 }), 0, SINGLE).podium).toBe(3);
    expect(toResultRow(makeResult({ rnk: 4 }), 0, SINGLE).podium).toBeUndefined();
  });

  it('reads the favourite through bib and class', () => {
    const isFavorite = (bib: number, classId: string) => bib === 1 && classId === 'K1M';
    expect(toResultRow(makeResult(), 0, { ...SINGLE, isFavorite }).favorite).toBe(true);
    expect(toResultRow(makeResult({ bib: 2 }), 0, { ...SINGLE, isFavorite }).favorite).toBe(false);
    expect(toResultRow(makeResult(), 0, { ...SINGLE, classId: null, isFavorite }).favorite).toBe(false);
    expect(toResultRow(makeResult(), 0, SINGLE).canFavorite).toBe(true);
    expect(toResultRow(makeResult({ bib: null }), 0, SINGLE).canFavorite).toBe(false);
  });
});

describe('status marks', () => {
  it('maps the known statuses case-insensitively', () => {
    expect(toMark('dns')).toBe('DNS');
    expect(toMark('DNF')).toBe('DNF');
    expect(toMark('dsq')).toBe('DSQ');
    expect(toMark('CAP')).toBe('CAP');
  });

  it('returns undefined for a null or empty status', () => {
    expect(toMark(null)).toBeUndefined();
    expect(toMark('')).toBeUndefined();
  });

  it('a status row has the mark, no rank, no podium and no run time', () => {
    const row = toResultRow(makeResult({ status: 'DNS', rnk: 1, time: null, total: null }), 0, SINGLE);
    expect(row.mark).toBe('DNS');
    expect(row.rank.state).toBe('unavailable');
    expect(row.podium).toBeUndefined();
    expect(row.runs).toEqual([]);
  });

  it('keeps an unknown status string visible as a note', () => {
    const row = toResultRow(makeResult({ status: 'XYZ' }), 0, SINGLE);
    expect(row.mark).toBeUndefined();
    expect(row.note).toBe('XYZ');
    expect(row.rank.state).toBe('unavailable');
  });

  it('sorts status rows last and keeps the order otherwise', () => {
    const sorted = sortMarksLast([
      makeResult({ name: 'A', status: 'DNS' }),
      makeResult({ name: 'B' }),
      makeResult({ name: 'C', status: 'DNF' }),
      makeResult({ name: 'D' }),
    ]);
    expect(sorted.map((r) => r.name)).toEqual(['B', 'D', 'A', 'C']);
  });
});

describe('category rank', () => {
  it('uses the category rank and gap when a category is selected', () => {
    const row = toResultRow(
      makeResult({ rnk: 5, catRnk: 2, catId: 'U23', catTotalBehind: '+1.50', totalBehind: '+3.00' }),
      0,
      { ...SINGLE, selectedCatId: 'U23' }
    );
    // With a category filter the server re-ranks rnk within the category, so no "N. celk." under it:
    // the category rank is the row's only rank, as before.
    expect(row.rank).toEqual(known(2));
    expect(row.categoryRank).toBeUndefined();
    expect(row.diff).toEqual(known(1.5));
    expect(row.podium).toBe(2);
  });

  it('falls back to the overall rank and gap when the category ones are missing', () => {
    const row = toResultRow(
      makeResult({ rnk: 5, catRnk: null, catId: 'U23', catTotalBehind: null, totalBehind: '+3.00' }),
      0,
      { ...SINGLE, selectedCatId: 'U23' }
    );
    expect(row.rank).toEqual(known(5));
    expect(row.diff).toEqual(known(3));
  });

  it('uses the overall rank without a selected category', () => {
    const row = toResultRow(makeResult({ rnk: 5, catRnk: 2 }), 0, SINGLE);
    expect(row.rank).toEqual(known(5));
    expect(row.categoryRank).toBeUndefined();
  });
});

describe('gap parsing', () => {
  it('parses a positive gap', () => {
    expect(parseDiff('+2.34')).toEqual(known(2.34));
  });

  it('parses a negative gap', () => {
    expect(parseDiff('-0.50')).toEqual(known(-0.5));
  });

  it('parses a gap in minutes', () => {
    expect(parseDiff('+1:02.30')).toEqual(known(62.3));
  });

  it('returns undefined for a missing gap (the leader)', () => {
    expect(parseDiff(null)).toBeUndefined();
    expect(parseDiff('')).toBeUndefined();
    expect(toResultRow(makeResult({ totalBehind: null }), 0, SINGLE).diff).toBeUndefined();
  });

  it('does not guess a gap it cannot read', () => {
    expect(parseDiff('n/a')).toEqual({ state: 'unavailable' });
  });
});

describe('toResultRow — best-run race', () => {
  it('maps both runs when prevTotal exists: run totals with penalties, best run, result', () => {
    const row = toResultRow(
      makeResult({
        time: 9000, pen: 0, total: 9000,
        prevTime: 9200, prevPen: 200, prevTotal: 9400,
        totalTotal: 9000, betterRunNr: 2,
      }),
      0,
      BR
    );
    expect(row.runs).toEqual([
      { time: 94, penalty: 2, best: false },
      { time: 90, penalty: undefined, best: true },
    ]);
    expect(row.result).toEqual(known(90));
  });

  it('maps to the run 1 slot when only BR1 is available', () => {
    const row = toResultRow(
      makeResult({ time: 9200, pen: 200, total: 9400, prevTotal: null, totalTotal: null, betterRunNr: 1 }),
      0,
      BR
    );
    expect(row.runs[0]).toEqual({ time: 94, penalty: 2, best: true });
    expect(row.runs[1]).toEqual({ time: null });
    expect(row.result).toEqual(known(94)); // falls back to the single run's total
  });

  // Regression #155: only BR2 completed (e.g. DNS in BR1); betterRunNr=2 routes it into run 2.
  it('maps to the run 2 slot when only BR2 is available (#155)', () => {
    const row = toResultRow(
      makeResult({ time: 9200, pen: 200, total: 9400, prevTotal: null, totalTotal: 9400, betterRunNr: 2 }),
      0,
      BR
    );
    expect(row.runs[0]).toEqual({ time: null });
    expect(row.runs[1]).toEqual({ time: 94, penalty: 2, best: true });
    expect(row.result).toEqual(known(94));
  });

  it('shows each run its own status (#162)', () => {
    const row = toResultRow(
      makeResult({
        total: 9000, totalTotal: 9000, betterRunNr: 2,
        prevTotal: null, prevStatus: 'DNF', currStatus: null, status: null,
      }),
      0,
      BR
    );
    expect(row.runs[0]).toEqual({ time: null, mark: 'DNF' });
    expect(row.runs[1]).toEqual({ time: 90, penalty: 2, best: true });
  });

  it('defaults an all-DNF single run to run 1', () => {
    const row = toResultRow(
      makeResult({
        rnk: null, time: null, pen: null, total: null, totalTotal: null, betterRunNr: null,
        prevTotal: null, prevStatus: null, status: 'DNS', currStatus: 'DNS',
      }),
      0,
      BR
    );
    expect(row.runs[0]).toEqual({ time: null, mark: 'DNS' });
    expect(row.runs[1]).toEqual({ time: null });
    expect(row.mark).toBe('DNS');
  });
});

describe('resolveBrRuns', () => {
  it('routes a BR2-only row into slot 2 (#155): the top line is always run 1', () => {
    const { run1, run2 } = resolveBrRuns(makeResult({ total: 9400, pen: 200, prevTotal: null, betterRunNr: 2 }));
    expect(run1).toEqual({ total: null, pen: null, status: null });
    expect(run2).toEqual({ total: 9400, pen: 200, status: null });
  });

  it('keeps BR1 in slot 1 and BR2 in slot 2 when both exist', () => {
    const { run1, run2 } = resolveBrRuns(
      makeResult({ total: 9000, pen: 0, prevTotal: 9400, prevPen: 200, currStatus: null })
    );
    expect(run1.total).toBe(9400);
    expect(run2.total).toBe(9000);
  });
});

describe('toResultRows', () => {
  it('maps an array of results, status rows last', () => {
    const mapped = toResultRows(
      [makeResult({ name: 'A', bib: 1, status: 'DNF' }), makeResult({ name: 'B', bib: 2 })],
      SINGLE
    );
    expect(mapped.map((m) => m.row.name)).toEqual(['B', 'A']);
    expect(mapped[0].source.bib).toBe(2);
  });
});

const detail: RunDetailData = {
  time: 8500,
  pen: 0,
  total: 8500,
  gates: null,
  prevTime: null,
  prevPen: null,
  prevTotal: null,
  prevGates: null,
};

// Ported from the RunDetailExpand header tests (#159): "St.č. [25], 3. DM".
describe('toRunDetail — header', () => {
  it('shows the bib and "3. DM" when bib, catRnk and catId are all set', () => {
    const d = toRunDetail(makeResult({ bib: 25, catRnk: 3, catId: 'DM' }), detail, false);
    expect(d.bib).toBe(25);
    expect(d.ranks).toEqual([{ rank: 3, label: 'DM' }]);
  });

  it('shows the category without a rank when catRnk is null', () => {
    const d = toRunDetail(makeResult({ bib: 25, catRnk: null, catId: 'DM' }), detail, false);
    expect(d.ranks).toEqual([{ label: 'DM' }]);
  });

  it('suppresses the rank when catId is missing, even if catRnk is set', () => {
    const d = toRunDetail(makeResult({ bib: 25, catRnk: 3, catId: null }), detail, false);
    expect(d.ranks).toEqual([]);
  });

  it('falls back to a dash when the bib is null', () => {
    expect(toRunDetail(makeResult({ bib: null }), detail, false).bib).toBe('–');
  });
});

describe('toRunDetail — runs', () => {
  it('has no runs without detail (Detail není k dispozici)', () => {
    expect(toRunDetail(makeResult(), null, false).runs).toEqual([]);
  });

  it('single-run race: one block with time, penalty (0 when clean) and total', () => {
    const [run] = toRunDetail(makeResult(), detail, false).runs;
    expect(run).toMatchObject({ time: 85, penalty: 0, total: 85, counts: false });
  });

  it('carries the gates, reverse gates upstream', () => {
    const [run] = toRunDetail(
      makeResult(),
      {
        ...detail,
        gates: [
          { number: 1, type: 'normal', penalty: 0 },
          { number: 2, type: 'reverse', penalty: 2 },
          { number: 3, type: 'normal', penalty: null },
        ],
      } as RunDetailData,
      false
    ).runs;
    expect(run.gates).toEqual([
      { gate: 1, penalty: 0, upstream: false },
      { gate: 2, penalty: 2, upstream: true },
      { gate: 3, penalty: null, upstream: false },
    ]);
  });

  it('BR with both runs: two blocks, the better one counts', () => {
    const d = toRunDetail(
      makeResult({ betterRunNr: 1 }),
      { ...detail, time: 9000, pen: 200, total: 9200, prevTime: 8400, prevPen: 0, prevTotal: 8400 },
      true
    );
    expect(d.runs.map((r) => r.label)).toEqual(['1. jízda', '2. jízda']);
    expect(d.runs[0]).toMatchObject({ time: 84, penalty: 0, total: 84, counts: true });
    expect(d.runs[1]).toMatchObject({ time: 90, penalty: 2, total: 92, counts: false });
  });

  it('BR with only BR2 (betterRunNr=2): run 1 is an empty block, run 2 has the data', () => {
    const d = toRunDetail(makeResult({ betterRunNr: 2 }), detail, true);
    expect(d.runs[0]).toMatchObject({ time: null, total: null, counts: false });
    expect(d.runs[1]).toMatchObject({ time: 85, total: 85, counts: true });
  });

  it('BR with only BR1: run 2 is an empty block', () => {
    const d = toRunDetail(makeResult({ betterRunNr: 1 }), detail, true);
    expect(d.runs[0]).toMatchObject({ total: 85, counts: true });
    expect(d.runs[1]).toMatchObject({ time: null, total: null, counts: false, mark: undefined });
  });

  it('BR placeholder shows the run status (#162)', () => {
    const d = toRunDetail(
      makeResult({ betterRunNr: 1, prevStatus: null, currStatus: 'DNF' }),
      detail,
      true
    );
    expect(d.runs[1]).toMatchObject({ total: null, mark: 'DNF', counts: false });
  });
});

describe('toGates', () => {
  it('returns undefined without gates', () => {
    expect(toGates(null)).toBeUndefined();
    expect(toGates([])).toBeUndefined();
  });
});

describe('raceState', () => {
  it('reads the race status by the CONTRACTS §3.1 closed set for the state of the shown results', () => {
    expect(raceState(1)).toBeUndefined(); // scheduled
    expect(raceState(3)).toBe('provisional'); // running
    expect(raceState(11)).toBe('provisional'); // paused
    expect(raceState(4)).toBe('provisional'); // unofficial
    expect(raceState(9)).toBe('provisional'); // unofficial
    expect(raceState(6)).toBe('provisional'); // revised
    expect(raceState(5)).toBe('official');
    expect(raceState(10)).toBe('review'); // protested
    expect(raceState(7)).toBeUndefined(); // cancelled
    expect(raceState(13)).toBeUndefined(); // postponed
    expect(raceState(null)).toBeUndefined();
  });
});

describe('resultsProgressCounts', () => {
  it('gives the phase and the finished count for the programme', () => {
    expect(
      resultsProgressCounts({
        raceType: 'best-run-1',
        results: [makeResult({ total: 9000 }), makeResult({ total: null, status: 'DNS' })],
        starters: 0,
      })
    ).toEqual({ phase: 'po 1. jízdě', done: 1, total: 2 });
  });
});

describe('resultsProgress (status line, MIGRATION note d)', () => {
  it('BR2: "po 2. jízdě · N z M v cíli" counting the second runs', () => {
    const text = resultsProgress({
      raceType: 'best-run-2',
      results: [
        makeResult({ bib: 1, prevTotal: 9000, total: 9100 }),
        makeResult({ bib: 2, prevTotal: 9000, total: null, currStatus: 'DNF' }),
        makeResult({ bib: 3, prevTotal: null, total: 9000, betterRunNr: 1 }),
      ],
      starters: 24,
    });
    expect(text).toBe('po 2. jízdě · 2 z 24 v cíli');
  });

  it('BR1: "po 1. jízdě"', () => {
    const text = resultsProgress({
      raceType: 'best-run-1',
      results: [makeResult({ total: 9000 }), makeResult({ total: null, status: 'DNS' })],
      starters: 3,
    });
    expect(text).toBe('po 1. jízdě · 1 z 3 v cíli');
  });

  it('other races: the round label, then the count', () => {
    const text = resultsProgress({ raceType: 'final', results: [makeResult()], starters: 10 });
    expect(text).toBe('Finále · 1 z 10 v cíli');
  });

  it('no round label: just the count; without a start list the results count', () => {
    const text = resultsProgress({ raceType: 'seeding', results: [makeResult(), makeResult({ total: null })], starters: 0 });
    expect(text).toBe('1 z 2 v cíli');
  });
});
