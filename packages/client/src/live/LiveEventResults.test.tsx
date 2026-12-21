/**
 * @vitest-environment jsdom
 *
 * Tier 3: the results table and the start list of the real event shell,
 * rendered from the store fed through the harness and the fixture transport
 * (TEST-ARCHITECTURE §3.3; RULINGS R-27). CO L41, L68, L70, L75, L86-L89,
 * L114; #277 choices 4, 5, 16.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import final from '../fixture/fixtures/slalom-final-categories-retraction.json';
import twoRuns from '../fixture/fixtures/slalom-two-runs-marks.json';
import { attempt, entry, fixture, known, phase, reads } from '../test/builders';
import { LiveEventDetail } from './LiveEventDetail';

afterEach(cleanup);

function mount(raw: unknown, path: string) {
  const h = createHarness(raw);
  const transport = createFixtureTransport([raw], { clock: h.clock, store: h.store });
  const location = memoryLocation({ path });
  render(
    <ClockProvider clock={h.clock}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/events/:eventId/race/:raceId">
            {(p) => <LiveEventDetail eventId={p.eventId} raceId={p.raceId} store={h.store} transport={transport} />}
          </Route>
        </Switch>
      </Router>
    </ClockProvider>,
  );
  return h;
}

/** The body rows of the results table, as text. */
function resultRows(): string[] {
  const table = screen.getByRole('table', { name: 'Výsledky' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((r) => r.textContent ?? '');
}
const rowOf = (name: string) => {
  const found = resultRows().find((t) => t.includes(name));
  if (found === undefined) throw new Error(`no row of ${name}`);
  return found;
};

describe('the results of the open race', () => {
  it('shows the rows in the delivered order with the ranks as delivered', () => {
    mount(final, '/events/evt_final/race/f-31');
    const names = resultRows().map((t) => /[A-Z]{2,} [A-Z][a-z]+/.exec(t)?.[0]);
    expect(names).toEqual([
      'ALFA Adam', 'BETA Bruno', 'GAMA Cyril', 'DELTA David', 'EPSILON Emil', 'ZETA Filip', 'ETA Gustav',
      'THETA Hugo', 'IOTA Ivan', 'KAPPA Jan', 'LAMBDA Karel', 'MY Leo', 'NY Marek',
    ]);
    expect(screen.getByText(/Finále · 12 z 13 v cíli/)).toBeInTheDocument();
  });

  it('shows the mark of a no-result row and no time for a placed untimed row', () => {
    mount(final, '/events/evt_final/race/f-31');
    expect(rowOf('MY Leo')).toContain('DNF');
    expect(rowOf('IOTA Ivan')).not.toMatch(/\d+\.\d\d/);
    expect(rowOf('IOTA Ivan')).not.toContain('0.00');
  });

  it('takes the time off the screen at a retraction', () => {
    const h = mount(final, '/events/evt_final/race/f-31');
    expect(rowOf('BETA Bruno')).toContain('91.50');
    act(() => {
      h.next();
      h.next();
      h.next();
    });
    expect(rowOf('BETA Bruno')).not.toContain('91.50');
  });

  it('shows the category Standing under the filter, with its own ranks', async () => {
    mount(final, '/events/evt_final/race/f-31');
    // On a phone the category is chosen in the sheet of the "Filtr" button.
    await userEvent.click(screen.getByRole('button', { name: 'Filtr' }));
    await userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Kategorie'), 'U23');
    await userEvent.click(screen.getByRole('button', { name: 'Hotovo' }));
    const rows = resultRows();
    expect(rows).toHaveLength(7);
    expect(rows[4]).toMatch(/^5/);
    expect(rows[4]).toContain('ETA Gustav');
    expect(rows[5]).toMatch(/^6/);
    expect(rows[5]).toContain('THETA Hugo');
  });

  it('shows a gate not judged as not judged in the expanded row, never as 0', async () => {
    mount(final, '/events/evt_final/race/f-31');
    await userEvent.click(screen.getByRole('switch', { name: 'Detailní' }));
    const detail = screen.getAllByRole('group', { name: 'Penalizace na brankách' });
    const labels = detail.flatMap((g) => within(g).getAllByRole('img').map((i) => i.getAttribute('aria-label')));
    expect(labels).toContain('Branka 6: neposouzeno');
    expect(labels).toContain('Branka 4: 2 s, proti proudu');
  });

  it('shows both runs of a pair with the counting run as stated', () => {
    mount(twoRuns, '/events/evt_pair/race/b-2');
    expect(rowOf('GAMA Cecílie')).toContain('85.00');
    expect(rowOf('GAMA Cecílie')).toContain('84.00');
    expect(rowOf('BETA Bára')).toContain('DSQ');
    expect(rowOf('BETA Bára')).toContain('81.00');
  });
});

describe('the start list of the open race', () => {
  it('lists the Attempts in start order with competitor and club', async () => {
    mount(final, '/events/evt_final/race/f-31');
    await userEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Zobrazení dat' })).getByRole('radio', { name: 'Startovka' }),
    );
    const table = screen.getByRole('table', { name: 'Startovní listina' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(13);
    expect(rows[0]!.textContent).toContain('ALFA Adam');
    expect(rows[0]!.textContent).toContain('Club Alfa');
  });
});

describe('a missing or degraded source (CO L59)', () => {
  it('shows it only through the affected values, with no alert or status notice on the page', () => {
    const unreachable = { state: 'unavailable', reason: 'source-unreachable' } as const;
    mount(
      fixture(
        reads({
          phases: [phase('x-1', { status: known('running') })],
          entries: [entry('e1', { club: unreachable })],
          attempts: [attempt('x-1', '1', { status: unreachable, outcome: unreachable, gates: unreachable })],
          standings: [
            {
              standingKey: 's', classId: 'K1M', scope: { kind: 'phase', phaseId: 'x-1' }, ageCategoryId: null, asOf: '2026-09-19T09:00:00.000Z',
              entries: [{ entryId: 'e1', bib: '1', rank: null, order: 1, result: null, behindSeconds: null, provisional: false, underReview: false }],
            },
          ],
        }),
      ),
      '/events/evt_test/race/x-1',
    );
    expect(rowOf('Athlete e1')).toBeDefined();
    expect(screen.queryAllByRole('alert')).toEqual([]);
    expect(screen.queryAllByRole('status')).toEqual([]);
  });
});
