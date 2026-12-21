/**
 * @vitest-environment jsdom
 *
 * Tier 3: the on-course panel and the favourites of the real event shell,
 * from the store fed through the harness and the fixture transport on the
 * test Clock (TEST-ARCHITECTURE §3.3, §5; RULINGS R-27, R-31). CO L53, L308,
 * L313, L315, L317; CONTRACTS §8.4; #277 choices 6, 9.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import splitHold from '../fixture/fixtures/slalom-on-course-split-hold.json';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import { LiveEventDetail } from './LiveEventDetail';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

type Entry = Pick<PublicEventSummary, 'status' | 'receiving'>;

function mount(raw: unknown, path: string, calendarEntry: Entry | null = { status: 'live', receiving: true }) {
  const h = createHarness(raw, { offsetMs: 3_600_000 });
  const transport = createFixtureTransport([raw], { clock: h.clock, store: h.store });
  const location = memoryLocation({ path });
  render(
    <ClockProvider clock={h.clock}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/events/:eventId/race/:raceId">
            {(p) => (
              <LiveEventDetail
                eventId={p.eventId}
                raceId={p.raceId}
                store={h.store}
                transport={transport}
                calendarEntry={calendarEntry}
              />
            )}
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

  it('shows the hydrated running times frozen and stale from the first frame, and ticks a value from the stream', () => {
    const h = mount(splitHold, '/events/evt_oncourse/race/K1M_BR1');
    // BETA Bruno: 80 +2 = 82 (two timers), GAMA Cyril: 41, all from the read.
    const timers = () => within(panel()).getAllByRole('timer');
    expect(timers().map((t) => t.hasAttribute('data-stale'))).toEqual([true, true, true]);
    expect(timers()[0]).toHaveTextContent(/^80\.0$/);
    act(() => h.clock.advance(1_000)); // 81 for BETA Bruno in attempt.updated
    expect(timers()[0]).toHaveTextContent(/^81\.0$/);
    expect(timers()[0]).not.toHaveAttribute('data-stale');
  });

  it.each([
    { status: 'live', receiving: false, lists: false },
    { status: 'live', receiving: true, lists: true },
    { status: 'finished', receiving: true, lists: false },
    { status: 'official', receiving: true, lists: false },
    { status: 'upcoming', receiving: true, lists: false },
  ] as const)('with riders in the store, status $status and receiving $receiving lists them: $lists', ({ status, receiving, lists }) => {
    mount(splitHold, '/events/evt_oncourse/race/K1M_BR1', { status, receiving });
    expect(screen.getByRole('table', { name: 'Výsledky' })).toBeInTheDocument();
    if (lists) expect(riderNames()).toEqual(['BETA Bruno', 'GAMA Cyril', 'ALFA Adam']);
    else expect(screen.queryByRole('region', { name: 'Na trati' })).toBeNull();
  });
});

describe('favourites', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['works', 'throws'])('keeps the race live when the notification constructor %s', (behaviour) => {
    const notify = vi.fn(function () {
      if (behaviour === 'throws') throw new TypeError('Illegal constructor');
    });
    vi.stubGlobal('Notification', Object.assign(notify, { permission: 'granted' }));
    localStorage.setItem('live-favourites:evt_oncourse', JSON.stringify({ entryIds: ['e-beta'] }));
    const h = mount(splitHold, '/events/evt_oncourse/race/K1M_BR1');
    expect(notify).not.toHaveBeenCalled();

    act(() => h.clock.advance(6_000)); // BETA Bruno finishes
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('BETA Bruno v cíli', { body: '', tag: 'finish-K1M_BR1:2' });

    act(() => h.clock.advance(21_000)); // the next on-course set drops the finisher
    expect(riderNames()).toEqual(['GAMA Cyril']);
  });

  it('stars a competitor in the results and keeps the star per event under the new key', async () => {
    mount(splitHold, '/events/evt_oncourse/race/K1M_BR1');
    const table = screen.getByRole('table', { name: 'Výsledky' });
    const row = within(table).getAllByRole('row').find((r) => r.textContent?.includes('BETA Bruno'))!;
    await userEvent.click(within(row).getByRole('button', { name: /oblíben/i }));
    expect(JSON.parse(localStorage.getItem('live-favourites:evt_oncourse')!)).toMatchObject({ entryIds: ['e-beta'] });
    expect(localStorage.getItem('favorites-evt_oncourse')).toBeNull();
  });
});
