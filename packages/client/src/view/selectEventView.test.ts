/**
 * @vitest-environment node
 *
 * Tier 3: the event page's view from the store and the transport's state
 * (CO L66 the indicator, L73, L111, L310; #277 choice 2), on synthetic
 * fixtures (RULINGS R-27).
 */
import { describe, expect, it } from 'vitest';
import type { ConnectionState } from '../transport/handshake';
import { createHarness } from '../fixture/harness';
import twoDay from '../fixture/fixtures/slalom-two-day-two-classes.json';
import { fixture, known, notYet, phase, reads } from '../test/builders';
import { selectEventView, type EventViewInput } from './selectEventView';

const EVENT = 'evt_twoday';
const live: ConnectionState = { status: 'live', eventId: EVENT, lastFrameAt: 1_000 };

function input(over: Partial<EventViewInput> = {}): EventViewInput {
  return {
    eventId: EVENT,
    addressPhaseId: null,
    state: createHarness(twoDay).store.getState(),
    connection: live,
    dataView: 'results',
    onCourseOpen: true,
    ...over,
  };
}

describe('header', () => {
  it('shows the name, the details when known and the date range of the Phases', () => {
    const view = selectEventView(input());
    expect(view.page).toBe('ready');
    expect(view.header).toMatchObject({
      title: 'Synthetic two-day slalom',
      subtitle: 'Synthetic cup · Test course · 19. září – 20. září 2026',
      imageUrl: null,
    });
  });

  it('leaves the details out unless they are known', () => {
    const f = fixture(reads({ phases: [phase('x-1')] })) as { steps: { responses: Record<string, { event?: { details: unknown } }> }[] };
    f.steps[0]!.responses['/public/events/evt_test']!.event!.details = notYet;
    const state = createHarness(f).store.getState();
    const view = selectEventView(input({ eventId: 'evt_test', state, connection: { ...live, eventId: 'evt_test' } }));
    expect(view.header?.subtitle).toBe('19. září 2026');
  });

  it("shows the connection and the data age from the transport's state", () => {
    expect(selectEventView(input())).toMatchObject({
      live: true,
      connectionState: 'connected',
      hasConnected: true,
      receivedAt: 1_000,
    });
    expect(
      selectEventView(input({ connection: { status: 'stale', eventId: EVENT, lastFrameAt: 900 } })),
    ).toMatchObject({ page: 'ready', connectionState: 'reconnecting', hasConnected: true, receivedAt: 900 });
  });
});

describe('page state', () => {
  it('says "event not found" when the transport reports it, not loading and not an empty event', () => {
    const empty = createHarness(fixture(reads())).store.getState();
    const view = selectEventView(
      input({ eventId: 'evt_nope', state: { ...empty, eventId: 'evt_nope', event: null }, connection: { status: 'event-not-found', eventId: 'evt_nope' } }),
    );
    expect(view.page).toBe('error');
    expect(view.error?.title).toBe('Závod nenalezen');
    expect(view.noRaces).toBe(false);
  });

  it('is loading while the store or the transport still holds another event', () => {
    expect(selectEventView(input({ eventId: 'evt_b' })).page).toBe('loading');
    expect(selectEventView(input({ eventId: 'evt_b' })).header).toBeNull();
    expect(selectEventView(input({ connection: { status: 'connecting', eventId: EVENT } })).page).toBe('loading');
  });
});

describe('navigation and selection', () => {
  it('selects the open round with its class and day, and offers the days and the classes of that day', () => {
    const view = selectEventView(input({ addressPhaseId: 'p-e44' }));
    expect(view.selection).toMatchObject({ day: '2026-09-20', classId: 'K1M', raceId: 'p-e44', raceClassId: 'K1M' });
    expect(view.nav.days).toEqual([
      { value: '2026-09-19', label: 'So 19.9.' },
      { value: '2026-09-20', label: 'Ne 20.9.' },
    ]);
    expect(view.nav.classes).toEqual([
      { id: 'K1M', label: 'K1 muži' },
      { id: 'C1Z', label: 'C1 ženy' },
    ]);
  });

  it('falls back silently when the open Phase is deleted', () => {
    const h = createHarness(
      fixture(
        reads({ phases: [phase('q-1', { programmeOrder: known(1) }), phase('q-2', { programmeOrder: known(2) })] }),
        [{ seq: 101, type: 'phase.deleted', phaseId: 'q-1' }],
      ),
    );
    const base = { eventId: 'evt_test', addressPhaseId: 'q-1', connection: { ...live, eventId: 'evt_test' } };
    expect(selectEventView(input({ ...base, state: h.store.getState() })).selection.raceId).toBe('q-1');
    h.runAll();
    const view = selectEventView(input({ ...base, state: h.store.getState(), dataView: 'schedule' }));
    expect(view.page).toBe('ready');
    expect(view.error).toBeNull();
    expect(view.selection.raceId).toBe('q-2');
    expect(view.programme.flatMap((d) => d.items.map((i) => i.id))).toEqual(['q-2']);
  });
});
