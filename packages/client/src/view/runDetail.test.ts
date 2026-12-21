/**
 * @vitest-environment node
 *
 * Tier 3: the expanded row (run detail) from the Attempt's gates against the
 * Phase's Course (CO L57, L75, L77, L84, L85; #277 choice 16), on synthetic
 * fixtures (RULINGS R-27).
 */
import { describe, expect, it } from 'vitest';
import { createHarness } from '../fixture/harness';
import final from '../fixture/fixtures/slalom-final-categories-retraction.json';
import twoRuns from '../fixture/fixtures/slalom-two-runs-marks.json';
import { attempt, course, entry, fixture, known, phase, reads, standing } from '../test/builders';
import type { RunDetailView } from './types';
import { selectResults as selectResultsIn, type TableChoices } from './results';
import { CZECH } from '../i18n';

const selectResults = (...args: [Parameters<typeof selectResultsIn>[0], string, TableChoices]) => selectResultsIn(...args, CZECH);

const NONE: TableChoices = { catId: null, query: '', showOnlyFavorites: false };

function detail(state: ReturnType<ReturnType<typeof createHarness>['store']['getState']>, phaseId: string, bib: string): RunDetailView {
  const sel = selectResults(state, phaseId, NONE);
  if (sel.results.kind !== 'list') throw new Error('no list');
  const found = sel.results.view.rows.find((r) => String(r.row.bib) === bib);
  if (!found) throw new Error(`no row of bib ${bib}`);
  return found.detail;
}

describe('run detail', () => {
  it("shows the gates against the Phase's Course: upstream gates marked, null as not judged, never 0", () => {
    const d = detail(createHarness(final).store.getState(), 'f-31', '14');
    expect(d.bib).toBe('14');
    expect(d.runs).toHaveLength(1);
    const run = d.runs[0]!;
    expect(run).toMatchObject({ time: 91, penalty: 2, total: 93, counts: false });
    expect(run.gates).toEqual([
      { gate: 1, penalty: 0, upstream: false },
      { gate: 2, penalty: 0, upstream: false },
      { gate: 3, penalty: 0, upstream: false },
      { gate: 4, penalty: 2, upstream: true },
      { gate: 5, penalty: 0, upstream: false },
      { gate: 6, penalty: null, upstream: false },
    ]);
  });

  it("names the entry's age-category rank beside the bib, from the category Standing, by the category name the filter shows", () => {
    const d = detail(createHarness(final).store.getState(), 'f-31', '14');
    expect(d.ranks).toEqual([{ rank: { state: 'known', value: 2 }, label: 'Do 23 let' }]);
    const unplaced = detail(createHarness(final).store.getState(), 'f-31', '21');
    expect(unplaced.ranks).toEqual([{ label: 'Do 23 let' }]);
  });

  it('shows the mark of a no-result run instead of its times', () => {
    const run = detail(createHarness(final).store.getState(), 'f-31', '22').runs[0]!;
    expect(run).toMatchObject({ mark: 'DNF', time: null, total: null });
  });

  it('shows team sums such as 4, 52, 100 or 150 as delivered', () => {
    const s = createHarness(
      fixture(
        reads({
          phases: [phase('t-1')],
          courses: [course('1', 4)],
          entries: [entry('e1', { isTeam: known(true) })],
          attempts: [
            attempt('t-1', '1', {
              status: known('finished'),
              outcome: known({ kind: 'duration', runSeconds: 100, penaltySeconds: 306, totalSeconds: 406 }),
              gates: known([
                { number: 1, penalty: 4 },
                { number: 2, penalty: 52 },
                { number: 3, penalty: 100 },
                { number: 4, penalty: 150 },
              ]),
            }),
          ],
          standings: [standing('s', 't-1', ['e1'])],
        }),
      ),
    ).store.getState();
    expect(detail(s, 't-1', '1').runs[0]!.gates).toEqual([
      { gate: 1, penalty: 4, upstream: false },
      { gate: 2, penalty: 52, upstream: false },
      { gate: 3, penalty: 100, upstream: false },
      { gate: 4, penalty: 150, upstream: false },
    ]);
  });

  it('shows the penalty sum alone when no course is configured; a pair as two runs, the counting one from countingRun', () => {
    const d = detail(createHarness(twoRuns).store.getState(), 'b-2', '3');
    expect(d.runs.map((r) => r.label)).toEqual(['1. jízda', '2. jízda']);
    expect(d.runs[0]).toMatchObject({ time: 83, penalty: 2, total: 85, gates: 'unavailable', counts: true });
    expect(d.runs[1]).toMatchObject({ time: 80, penalty: 4, total: 84, gates: 'unavailable', counts: false });
    expect(detail(createHarness(twoRuns).store.getState(), 'b-2', '2').runs[1]).toMatchObject({ mark: 'DSQ', counts: false });
  });
});
