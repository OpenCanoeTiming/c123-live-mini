/**
 * @vitest-environment node
 *
 * Tier 3: the event page's view from the store and the transport's state
 * (CO L66 the indicator, L73, L111, L310), on synthetic
 * fixtures (RULINGS R-27).
 */
import { describe, expect, it } from 'vitest';
import type { ConnectionState } from '../transport/handshake';
import { createHarness } from '../fixture/harness';
import twoDay from '../fixture/fixtures/slalom-two-day-two-classes.json';
import final from '../fixture/fixtures/slalom-final-categories-retraction.json';
import splitHold from '../fixture/fixtures/slalom-on-course-split-hold.json';
import { attempt, fixture, known, notYet, phase, reads } from '../test/builders';
import { createReceiptBook } from './runningTime';
import { CZECH } from '../i18n';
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
    i18n: CZECH,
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

  it("takes the header's image from the calendar entry, a same-origin path only", () => {
    const entry = (imageUrl: string | null) => ({ status: 'live' as const, receiving: true, imageUrl });
    expect(selectEventView(input({ calendarEntry: entry('/public/events/evt_twoday/image?v=2') })).header?.imageUrl).toBe(
      '/public/events/evt_twoday/image?v=2',
    );
    expect(selectEventView(input({ calendarEntry: entry(null) })).header?.imageUrl).toBeNull();
    expect(selectEventView(input()).header?.imageUrl).toBeNull();
    for (const foreign of ['https://example.org/a.png', '//example.org/a.png', 'data:image/png;base64,AAAA', 'image.png', '/\\example.org/a.png']) {
      expect(selectEventView(input({ calendarEntry: entry(foreign) })).header?.imageUrl, foreign).toBeNull();
    }
  });

  it('leaves the details out unless they are known', () => {
    const f = fixture(reads({ phases: [phase('x-1')] })) as { steps: { responses: Record<string, { event?: { details: unknown } }> }[] };
    f.steps[0]!.responses['/public/events/evt_test']!.event!.details = notYet;
    const state = createHarness(f).store.getState();
    const view = selectEventView(input({ eventId: 'evt_test', state, connection: { ...live, eventId: 'evt_test' } }));
    expect(view.header?.subtitle).toBe('19. září 2026');
  });

  it('takes the dates from the details while the event has no Phases', () => {
    const f = fixture(reads({ phases: [] })) as { steps: { responses: Record<string, { event?: { details: unknown } }> }[] };
    f.steps[0]!.responses['/public/events/evt_test']!.event!.details = known({ startDate: '2026-09-18', endDate: '2026-09-20' });
    const state = createHarness(f).store.getState();
    const view = selectEventView(input({ eventId: 'evt_test', state, connection: { ...live, eventId: 'evt_test' } }));
    expect(view.header?.subtitle).toBe('18. září – 20. září 2026');
  });

  it.each([
    { status: 'live', badge: 'running' },
    { status: 'upcoming', badge: 'startlist' },
    { status: 'finished', badge: 'finished' },
    { status: 'official', badge: 'official' },
  ] as const)('gives the header badge $badge to an event $status', ({ status, badge }) => {
    const view = selectEventView(input({ calendarEntry: { status, receiving: false, imageUrl: null } }));
    expect(view.header?.status).toBe(badge);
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

describe('the table area', () => {
  const finalInput = (over: Partial<EventViewInput> = {}): EventViewInput => ({
    eventId: 'evt_final',
    addressPhaseId: 'f-31',
    state: createHarness(final).store.getState(),
    connection: { status: 'live', eventId: 'evt_final', lastFrameAt: 2_000 },
    dataView: 'results',
    onCourseOpen: true,
    i18n: CZECH,
    ...over,
  });

  it('fills the results and the categories of the open race from the store, and builds no start list while the results are shown', () => {
    const view = selectEventView(finalInput());
    expect(view.race).toBe('success');
    expect(view.results).toMatchObject({ kind: 'list', progress: 'Finále · 12 z 13 v cíli', receivedAt: 2_000 });
    expect(view.categories.map((c) => c.id)).toEqual(['U23', 'SEN']);
    expect(view.startlist).toBeNull();
    expect(view.detailedLoading.size).toBe(0);
  });

  it('builds the start list and no rows of the results while the start list is shown, and still says there is a list', () => {
    const view = selectEventView(finalInput({ dataView: 'startlist' }));
    expect(view.startlist?.total).toBe(13);
    expect(view.results.kind).toBe('list');
    expect(view.results.kind === 'list' && view.results.view.rows).toEqual([]);
  });

  it("applies the spectator's category, search, view mode and expanded rows", () => {
    const view = selectEventView(
      finalInput({ table: { catId: 'U23', query: 'eta', showOnlyFavorites: false, viewMode: 'detailed', expandedRows: new Set(['x']) } }),
    );
    expect(view.selection.catId).toBe('U23');
    expect(view.results.kind === 'list' && view.results.view.rows.map((r) => String(r.row.bib))).toEqual(['12', '16', '17', '18']);
    expect(view.viewMode).toBe('detailed');
    expect(view.expandedRows).toEqual(new Set(['x']));
  });

  it('says "no results yet" for a race without a Standing', () => {
    const view = selectEventView(input({ addressPhaseId: 'p-e44' }));
    expect(view.results).toEqual({ kind: 'empty' });
  });

  it('counts a merged pair round in the programme as today: run-2 finishers of every boat on either run', () => {
    const done = { status: known('finished' as const) };
    const state = createHarness(
      fixture(
        reads({
          phases: [
            phase('r-1', { pair: { role: 'first', siblingPhaseId: 'r-2', combination: 'best' } }),
            phase('r-2', { pair: { role: 'second', siblingPhaseId: 'r-1', combination: 'best' } }),
          ],
          attempts: [
            attempt('r-1', '1', done), attempt('r-1', '2', done), attempt('r-1', '3', done),
            attempt('r-2', '1', done), attempt('r-2', '2'),
          ],
        }),
      ),
    ).store.getState();
    const view = selectEventView(
      input({ eventId: 'evt_test', addressPhaseId: 'r-2', state, connection: { ...live, eventId: 'evt_test' }, dataView: 'schedule' }),
    );
    expect(view.programme.flatMap((d) => d.items).find((i) => i.id === 'r-2')?.progress).toEqual({ done: 1, total: 3 });
  });
});

describe('the on-course panel and the connection (CO L66)', () => {
  function onCourseInput(connection: ConnectionState): EventViewInput {
    const h = createHarness(splitHold);
    const book = createReceiptBook(h.clock);
    return {
      eventId: 'evt_oncourse',
      addressPhaseId: null,
      state: h.store.getState(),
      connection,
      dataView: 'results',
      onCourseOpen: true,
      live: { receipts: book.observe(h.store.getState()), now: h.clock.now() },
      calendarEntry: { status: 'live', receiving: true, imageUrl: null },
      i18n: CZECH,
    };
  }

  it('marks the panel stale when the connection is stale, keeping the riders', () => {
    const view = selectEventView(onCourseInput({ status: 'stale', eventId: 'evt_oncourse', lastFrameAt: 900 }));
    expect(view.onCourse.stale).toBe(true);
    expect(view.onCourse.riders.map((r) => r.bib)).toEqual([2, 3, 1]);
  });

  it('leaves the panel live while the connection is live', () => {
    const view = selectEventView(onCourseInput({ status: 'live', eventId: 'evt_oncourse', lastFrameAt: 900 }));
    expect(view.onCourse.stale).toBe(false);
    expect(view.onCourse.riders.map((r) => r.bib)).toEqual([2, 3, 1]);
  });
});

describe('what the page has not read yet', () => {
  it('is the page\'s own loading state for the first view, with the event in the store', () => {
    expect(selectEventView(input({ loading: 'page' })).page).toBe('loading');
  });

  it('is the race\'s loading state, with the navigation, the programme and the on-course panel as they are, for a race read now', () => {
    const view = selectEventView(input({ addressPhaseId: 'p-a21', loading: 'race' }));
    expect(view.page).toBe('ready');
    expect(view.race).toBe('loading');
    expect(view.results).toEqual({ kind: 'empty' });
    expect(view.startlist).toBeNull();
    expect(view.selection.raceId).toBe('p-a21');
    expect(view.nav.classes.length).toBeGreaterThan(0);
    expect(view.programme.length).toBeGreaterThan(0);
    expect(selectEventView(input({ addressPhaseId: 'p-a21' })).race).toBe('success');
  });

  it('still says an event or a race that is not found, whatever is not read', () => {
    expect(selectEventView(input({ addressPhaseId: 'p-a21', raceMissing: true, loading: 'page' })).page).toBe('error');
    expect(selectEventView(input({ connection: { status: 'event-not-found', eventId: EVENT }, loading: 'page' })).page).toBe('error');
  });
});
