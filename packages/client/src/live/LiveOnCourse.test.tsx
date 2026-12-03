/**
 * @vitest-environment jsdom
 *
 * Tier 3: the on-course panel and the favourites of the real event shell,
 * from the store fed through the harness and the fixture transport on the
 * test Clock (TEST-ARCHITECTURE §3.3, §5; RULINGS R-27). CO L53, L308,
 * L313, L315, L317; #277 choices 6, 9.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import splitHold from '../fixture/fixtures/slalom-on-course-split-hold.json';
import { LiveEventDetail } from './LiveEventDetail';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function mount(raw: unknown, path: string) {
  const h = createHarness(raw, { offsetMs: 3_600_000 });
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

const panel = () => screen.getByRole('region', { name: 'Na trati' });
const riderNames = () =>
  within(panel())
    .getAllByRole('listitem')
    .map((li) => /[A-Z]{2,} (Adam|Bruno|Cyril|David)/.exec(li.textContent ?? '')?.[0]);

describe('the on-course panel', () => {
  it('lists the riders in the pushed order with the race of the first, a finisher until the set drops it', () => {
    const h = mount(splitHold, '/events/evt_oncourse/race/K1M_BR1');
    expect(riderNames()).toEqual(['BETA Bruno', 'GAMA Cyril', 'ALFA Adam']);
    expect(within(panel()).getByText('K1 muži · 1. jízda')).toBeInTheDocument();
    act(() => h.clock.advance(5_000)); // the set drops bib 1
    expect(riderNames()).toEqual(['BETA Bruno', 'GAMA Cyril']);
  });
});

describe('favourites', () => {
  it('stars a competitor in the results and keeps the star per event under the new key', async () => {
    mount(splitHold, '/events/evt_oncourse/race/K1M_BR1');
    const table = screen.getByRole('table', { name: 'Výsledky' });
    const row = within(table).getAllByRole('row').find((r) => r.textContent?.includes('BETA Bruno'))!;
    await userEvent.click(within(row).getByRole('button', { name: /oblíben/i }));
    expect(JSON.parse(localStorage.getItem('live-favourites:evt_oncourse')!)).toMatchObject({ entryIds: ['e-beta'] });
    expect(localStorage.getItem('favorites-evt_oncourse')).toBeNull();
  });
});
