/**
 * @vitest-environment jsdom
 *
 * Tier 3: the real event shell rendered from the store, fed through the
 * harness and the fixture transport (TEST-ARCHITECTURE §3.3; RULINGS R-27).
 * CO L47, L73, L111, L310, L312, L321.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider } from '@czechcanoe/rvp-design-system';
import type { EventStore } from '../store/eventStore';
import type { ConnectionState, Transport } from '../transport/handshake';
import { createHarness, type Harness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import twoDay from '../fixture/fixtures/slalom-two-day-two-classes.json';
import { fixture, klass, known, phase, reads } from '../test/builders';
import { LiveEventDetail } from './LiveEventDetail';
import type { CalendarEntry } from '../view/selectEventView';

afterEach(cleanup);

/** Event B: another event, its own name and class. */
function eventB() {
  const f = fixture(
    reads({
      eventId: 'evt_b',
      classes: [{ ...klass('C2X'), name: known('C2 mix') }],
      phases: [phase('b-1', { classId: 'C2X', stage: 'final', date: '2026-10-03' })],
    }),
  ) as { steps: { responses: Record<string, { event?: { name: string } }> }[] };
  f.steps[0]!.responses['/public/events/evt_b']!.event!.name = 'Podzimní slalom';
  return f;
}

function mount(h: Harness, transport: Transport, path: string, calendarEntry: CalendarEntry | null = null) {
  const location = memoryLocation({ path });
  render(
    <ClockProvider clock={h.clock}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/events/:eventId/race/:raceId">
            {(p) => <LiveEventDetail eventId={p.eventId} raceId={p.raceId} store={h.store} transport={transport} calendarEntry={calendarEntry} />}
          </Route>
          <Route path="/events/:eventId">
            {(p) => <LiveEventDetail eventId={p.eventId} store={h.store} transport={transport} calendarEntry={calendarEntry} />}
          </Route>
        </Switch>
      </Router>
    </ClockProvider>,
  );
  return { navigate: (to: string) => act(() => location.navigate(to)) };
}

function harnessed(raws: unknown[] = [twoDay, eventB()]) {
  const h = createHarness(raws[0]);
  const transport = createFixtureTransport(raws, { clock: h.clock, store: h.store });
  return { h, transport };
}

const showProgramme = () =>
  userEvent.click(within(screen.getByRole('radiogroup', { name: 'Zobrazení dat' })).getByRole('radio', { name: 'Program' }));

const raceLinks = () =>
  screen.getAllByRole('link').map((a) => a.getAttribute('href') ?? '').filter((href) => href.includes('/race/'));

describe('the event page from a fixture', () => {
  it("shows the calendar entry's image in the header and the initials without one", () => {
    const withImage = harnessed();
    const first = mount(withImage.h, withImage.transport, '/events/evt_twoday', {
      status: 'live',
      receiving: true,
      imageUrl: '/public/events/evt_twoday/image?v=3',
    });
    const img = document.querySelector('header img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', '/public/events/evt_twoday/image?v=3');
    cleanup();
    void first;

    const without = harnessed();
    mount(without.h, without.transport, '/events/evt_twoday', { status: 'live', receiving: true, imageUrl: null });
    expect(document.querySelector('header img')).toBeNull();
    expect(screen.getByText('ST')).toBeInTheDocument();
  });

  it('shows the name, the details and the date range of the Phases', () => {
    const { h, transport } = harnessed();
    mount(h, transport, '/events/evt_twoday');
    expect(screen.getByRole('heading', { level: 1, name: 'Synthetic two-day slalom' })).toBeInTheDocument();
    expect(screen.getByText('Synthetic cup · Test course · 19. září – 20. září 2026')).toBeInTheDocument();
  });

  it("offers a day switch from the Phases' own dates and the classes of the open day", () => {
    const { h, transport } = harnessed();
    mount(h, transport, '/events/evt_twoday');
    const days = screen.getByRole('radiogroup', { name: 'Den' });
    expect(within(days).getAllByRole('radio').map((r) => r.textContent)).toEqual(['So 19.9.', 'Ne 20.9.']);
    expect(within(days).getByRole('radio', { name: 'So 19.9.' })).toHaveAttribute('aria-checked', 'true');
    const tabs = screen.getByRole('tablist', { name: 'Třída' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['K1 muži', 'C1 ženy']);
    expect(within(tabs).getByRole('tab', { name: 'K1 muži' })).toHaveAttribute('aria-selected', 'true');
  });

  it('follows a choice of the spectator, the day included', async () => {
    const { h, transport } = harnessed();
    mount(h, transport, '/events/evt_twoday');
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Den' })).getByRole('radio', { name: 'Ne 20.9.' }));
    expect(within(screen.getByRole('radiogroup', { name: 'Den' })).getByRole('radio', { name: 'Ne 20.9.' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.click(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C1 ženy' }));
    expect(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C1 ženy' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await showProgramme();
    expect(screen.getByRole('link', { current: 'page' })).toHaveAttribute('href', '#/events/evt_twoday/race/p-b18');
  });

  it('lists the programme by round and replaces a first run by its pair once named', async () => {
    const { h, transport } = harnessed();
    mount(h, transport, '/events/evt_twoday');
    await showProgramme();
    expect(raceLinks()).toEqual([
      '#/events/evt_twoday/race/p-a21',
      '#/events/evt_twoday/race/p-c90',
      '#/events/evt_twoday/race/p-a21',
      '#/events/evt_twoday/race/p-e44',
      '#/events/evt_twoday/race/p-b18',
    ]);
    act(() => h.runAll());
    // Each pair keeps one row per run, both linking to the round.
    expect(raceLinks()).toEqual([
      '#/events/evt_twoday/race/p-a21',
      '#/events/evt_twoday/race/p-f55',
      '#/events/evt_twoday/race/p-a21',
      '#/events/evt_twoday/race/p-f55',
      '#/events/evt_twoday/race/p-e44',
      '#/events/evt_twoday/race/p-b18',
    ]);
    // The on-course Attempt's round is open now.
    expect(screen.getByRole('link', { current: 'page' })).toHaveAttribute('href', '#/events/evt_twoday/race/p-f55');
  });

  it('falls back to the default, with no error, when the open Phase is deleted', async () => {
    const raw = fixture(
      reads({ phases: [phase('q-1', { programmeOrder: known(1) }), phase('q-2', { programmeOrder: known(2) })] }),
      [{ seq: 101, type: 'phase.deleted', phaseId: 'q-1' }],
    );
    const { h, transport } = harnessed([raw]);
    mount(h, transport, '/events/evt_test/race/q-1');
    await showProgramme();
    expect(screen.getByRole('link', { current: 'page' })).toHaveAttribute('href', '#/events/evt_test/race/q-1');
    act(() => h.runAll());
    expect(raceLinks()).toEqual(['#/events/evt_test/race/q-2']);
    expect(screen.getByRole('link', { current: 'page' })).toHaveAttribute('href', '#/events/evt_test/race/q-2');
    expect(screen.queryByText('Závod nenalezen')).not.toBeInTheDocument();
  });

  it('leaves nothing of event A on the page of event B', async () => {
    const { h, transport } = harnessed();
    const { navigate } = mount(h, transport, '/events/evt_twoday');
    await showProgramme();
    act(() => h.runAll());
    navigate('/events/evt_b');
    expect(screen.getByRole('heading', { level: 1, name: 'Podzimní slalom' })).toBeInTheDocument();
    expect(screen.queryByText('Synthetic two-day slalom')).not.toBeInTheDocument();
    expect(screen.queryByText('K1 muži')).not.toBeInTheDocument();
    expect(screen.queryByText('C1 ženy')).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Den' })).not.toBeInTheDocument();
    expect(raceLinks().every((href) => href.startsWith('#/events/evt_b/'))).toBe(true);
  });

  it('shows nothing of event A while event B is still connecting', () => {
    const { h, transport } = harnessed();
    let state: ConnectionState = { status: 'idle' };
    const listeners = new Set<() => void>();
    const slow: Transport = {
      open(eventId) {
        if (eventId === 'evt_twoday') {
          transport.open(eventId);
          state = transport.getState();
        } else {
          transport.close();
          h.store.reset(eventId);
          state = { status: 'connecting', eventId };
        }
        listeners.forEach((l) => l());
      },
      close: () => transport.close(),
      want: () => {},
      getState: () => state,
      subscribe(l) {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
    const { navigate } = mount(h, slow, '/events/evt_twoday');
    expect(screen.getByRole('heading', { level: 1, name: 'Synthetic two-day slalom' })).toBeInTheDocument();
    navigate('/events/evt_b');
    expect(screen.queryByText('Synthetic two-day slalom')).not.toBeInTheDocument();
    expect(screen.queryByText('K1 muži')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist', { name: 'Třída' })).not.toBeInTheDocument();
  });

  it('says "event not found" for an event the transport reports as not found', () => {
    const { h, transport } = harnessed();
    mount(h, transport, '/events/evt_nope');
    expect(transport.getState()).toEqual({ status: 'event-not-found', eventId: 'evt_nope' });
    expect(screen.getByText('Závod nenalezen')).toBeInTheDocument();
    expect(screen.queryByText('Žádné závody')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('closes the transport when the page is left', () => {
    const { h, transport } = harnessed();
    mount(h, transport, '/events/evt_twoday');
    expect(transport.getState()).toMatchObject({ status: 'live', eventId: 'evt_twoday' });
    cleanup();
    expect(transport.getState()).toEqual({ status: 'idle' });
    expect((h.store as EventStore).getState().event).toBeNull();
  });
});
