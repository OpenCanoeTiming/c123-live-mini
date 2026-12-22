/**
 * @vitest-environment jsdom
 *
 * The club filter on the real event shell: one choice for the event page, kept over a class and a
 * race, shared by the results and the start list, gone with a reload (a new mount).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider } from '@czechcanoe/rvp-design-system';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import { attempt, entry, fixture, klass, known, phase, reads, standing } from '../test/builders';
import { LiveEventDetail } from './LiveEventDetail';

afterEach(cleanup);

const CLUBS: Record<string, string> = { e1: 'Zlín', e2: 'Česká', e3: 'Zlín', f1: 'Česká', f2: 'Břeh' };

function raw(eventId = 'evt_test') {
  const female = (e: ReturnType<typeof entry>) => ({ ...e, classId: 'K1Z' });
  return fixture(
    reads({
      eventId,
      classes: [klass('K1M'), klass('K1Z')],
      phases: [phase('m-1', { classId: 'K1M' }), phase('z-1', { classId: 'K1Z', programmeOrder: known(2) })],
      entries: [
        ...['e1', 'e2', 'e3'].map((id) => entry(id, { club: known(CLUBS[id]!), displayName: known(`Muž ${id}`) })),
        ...['f1', 'f2'].map((id) => female(entry(id, { club: known(CLUBS[id]!), displayName: known(`Žena ${id}`) }))),
      ],
      attempts: [
        ...['1', '2', '3'].map((bib) => attempt('m-1', bib)),
        ...['f1', 'f2'].map((bib) => ({ ...attempt('z-1', bib), entry: known({ entryId: bib }) })),
      ],
      standings: [
        standing('sm', 'm-1', ['e1', 'e2', 'e3']),
        { ...standing('sz', 'z-1', ['f1', 'f2']), classId: 'K1Z' },
      ],
    }),
  );
}

function mount() {
  const f = raw();
  const h = createHarness(f);
  const transport = createFixtureTransport([f, raw('evt_b')], { clock: h.clock, store: h.store });
  const location = memoryLocation({ path: '/events/evt_test/race/m-1' });
  render(
    <ClockProvider clock={h.clock}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/events/:eventId/race/:raceId">
            {(p) => <LiveEventDetail eventId={p.eventId} raceId={p.raceId} store={h.store} transport={transport} calendarEntry={null} />}
          </Route>
        </Switch>
      </Router>
    </ClockProvider>,
  );
  return { navigate: (to: string) => act(() => location.navigate(to)) };
}

async function chooseClub(club: string) {
  await userEvent.click(screen.getByRole('button', { name: /^Filtr/ }));
  await userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Klub'), club);
  await userEvent.click(screen.getByRole('button', { name: 'Hotovo' }));
}

describe('the club filter on the event page', () => {
  it('shows the boats of the club, says how many of the rows are shown and keeps the club over a race', async () => {
    const page = mount();
    await chooseClub('Zlín');
    expect(screen.getByRole('button', { name: 'Filtr · 1' })).toBeInTheDocument();
    expect(screen.getByText('Zobrazeno 2 z 3')).toBeInTheDocument();
    expect(screen.queryByText(/Muž e2/)).not.toBeInTheDocument();

    await page.navigate('/events/evt_test/race/z-1');
    expect(screen.getByRole('button', { name: 'Filtr · 1' })).toBeInTheDocument();
  });

  it('says so, with a button to clear, in a class where the club has nobody', async () => {
    const page = mount();
    await chooseClub('Zlín');
    await page.navigate('/events/evt_test/race/z-1');
    expect(screen.getByText('Klub Zlín tu nikoho nemá')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Zrušit filtr klubu' }));
    expect(screen.getByText(/Žena f1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filtr' })).toBeInTheDocument();
  });

  it('does not carry over to another event opened in the same tab', async () => {
    const page = mount();
    await chooseClub('Zlín');
    await page.navigate('/events/evt_b/race/m-1');
    expect(screen.getByRole('button', { name: 'Filtr' })).toBeInTheDocument();
    expect(screen.getByText(/Muž e2/)).toBeInTheDocument();
  });

  it('is lost on a reload', async () => {
    mount();
    await chooseClub('Zlín');
    cleanup();
    mount();
    expect(screen.getByRole('button', { name: 'Filtr' })).toBeInTheDocument();
  });
});
