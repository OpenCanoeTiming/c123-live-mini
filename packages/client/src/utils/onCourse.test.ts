import { describe, it, expect } from 'vitest';
import type { PublicOnCourseEntry } from '@c123-live-mini/shared';
import type { RaceInfo } from '../services/api';
import { startedOnCourse, toOnCourseView } from './onCourse';

function entry(overrides: Partial<PublicOnCourseEntry> = {}): PublicOnCourseEntry {
  return {
    raceId: 'K1M_ST_BR2_6',
    bib: 12,
    name: 'NOVÁK Jan',
    club: 'USK Praha',
    position: 1,
    gates: [],
    completed: false,
    dtStart: '2027-04-10T10:24:30.000Z',
    dtFinish: null,
    time: 6412,
    pen: 0,
    total: 6412,
    rank: null,
    ttbDiff: null,
    ttbName: null,
    ...overrides,
  };
}

function race(raceId: string, classId: string, raceType: RaceInfo['raceType']): RaceInfo {
  return { raceId, classId, raceType, raceOrder: 1, startTime: null, raceStatus: 3 };
}

const races: RaceInfo[] = [
  race('K1M_ST_BR1_6', 'K1M_ST', 'best-run-1'),
  race('K1M_ST_BR2_6', 'K1M_ST', 'best-run-2'),
  race('C1Z_ST_BR1_7', 'C1Z_ST', 'best-run-1'),
  race('K1Z_ST_BR1_8', 'K1Z_ST', 'best-run-1'),
];
const classNameMap = { K1M_ST: 'K1 muži', C1Z_ST: 'C1 ženy', K1Z_ST: 'K1 ženy' };

describe('startedOnCourse', () => {
  it('keeps only entries that have started (#139)', () => {
    const list = [entry({ bib: 1 }), entry({ bib: 2, dtStart: null }), entry({ bib: 3, dtStart: '' })];
    expect(startedOnCourse(list).map((e) => e.bib)).toEqual([1]);
  });
});

describe('toOnCourseView', () => {
  it('lists only started riders, in the delivered order', () => {
    const view = toOnCourseView(
      [entry({ bib: 14 }), entry({ bib: 9, dtStart: null }), entry({ bib: 12 })],
      races,
      classNameMap
    );
    expect(view.riders.map((r) => r.bib)).toEqual([14, 12]);
  });

  it('maps the delivered hundredths to seconds, the club, and running vs finished', () => {
    const [running] = toOnCourseView([entry()], races, classNameMap).riders;
    expect(running).toMatchObject({ bib: 12, name: 'NOVÁK Jan', club: 'USK Praha', running: true, time: 64.12, total: 64.12 });
    const [finished] = toOnCourseView([entry({ completed: true, dtFinish: 'x' })], races, classNameMap).riders;
    expect(finished.running).toBe(false);
    expect(toOnCourseView([entry({ club: '' })], races, classNameMap).riders[0].club).toBeUndefined();
  });

  it('carries the penalty only when it is above 0, and the total as delivered (G1)', () => {
    const [clean] = toOnCourseView([entry({ pen: 0 })], races, classNameMap).riders;
    expect(clean.penalty).toBeUndefined();
    const [touched] = toOnCourseView([entry({ time: 6412, pen: 200, total: 6612 })], races, classNameMap).riders;
    expect(touched).toMatchObject({ time: 64.12, penalty: 2, total: 66.12 });
    const [noTotal] = toOnCourseView([entry({ total: null })], races, classNameMap).riders;
    expect(noTotal.total).toBeNull();
  });

  it('carries the live rank as delivered (G2)', () => {
    expect(toOnCourseView([entry({ rank: 3 })], races, classNameMap).riders[0].rank).toBe(3);
    expect(toOnCourseView([entry({ rank: null })], races, classNameMap).riders[0].rank).toBeUndefined();
  });

  it('maps the gates with reverse gates as upstream', () => {
    const [rider] = toOnCourseView(
      [
        entry({
          gates: [
            { number: 1, type: 'normal', penalty: 0 },
            { number: 2, type: 'reverse', penalty: 2 },
            { number: 3, type: 'normal', penalty: null },
          ],
        }),
      ],
      races,
      classNameMap
    ).riders;
    expect(rider.gates).toEqual([
      { gate: 1, penalty: 0, upstream: false },
      { gate: 2, penalty: 2, upstream: true },
      { gate: 3, penalty: null, upstream: false },
    ]);
  });

  it('labels the phase from the race of the riders on course, not from the selected class', () => {
    const view = toOnCourseView([entry({ bib: 12 }), entry({ bib: 14 })], races, classNameMap);
    expect(view.phaseLabel).toBe('K1 muži · 2. jízda');
    expect(view.riders.every((r) => r.tag === undefined)).toBe(true);
  });

  it('tags each rider with its class when the riders come from several classes', () => {
    const view = toOnCourseView(
      [entry({ bib: 12 }), entry({ bib: 3, raceId: 'C1Z_ST_BR1_7' })],
      races,
      classNameMap
    );
    expect(view.phaseLabel).toBeUndefined();
    expect(view.riders.map((r) => r.tag)).toEqual(['K1 muži', 'C1 ženy']);
  });

  it('tags each rider with its round when the riders come from several rounds of one class', () => {
    const view = toOnCourseView(
      [entry({ bib: 12 }), entry({ bib: 3, raceId: 'K1M_ST_BR1_6' })],
      races,
      classNameMap
    );
    expect(view.phaseLabel).toBeUndefined();
    expect(view.riders.map((r) => r.tag)).toEqual(['2. jízda', '1. jízda']);
  });

  it('falls back to the class id, and to no label for a race it does not know', () => {
    expect(toOnCourseView([entry()], races, {}).phaseLabel).toBe('K1M_ST · 2. jízda');
    expect(toOnCourseView([entry({ raceId: 'X' })], races, classNameMap).phaseLabel).toBeUndefined();
  });

  it('returns no riders and no label when nobody has started', () => {
    expect(toOnCourseView([entry({ dtStart: null })], races, classNameMap)).toEqual({ riders: [] });
  });
});
