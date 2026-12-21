/**
 * @vitest-environment jsdom
 *
 * Everything the public site says comes from the catalogue (#372): the calendar, an event's
 * results, the start list, the run detail, the programme, the on-course panel and the error and
 * empty states are rendered with a catalogue in which every value is its own key in brackets.
 * Not one word of the real catalogue may be left in the text, the labels, titles or
 * placeholders of the page.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider } from '@czechcanoe/rvp-design-system';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import { cs, createI18n, I18nProvider, type Catalogue } from './index';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import twoRuns from '../fixture/fixtures/slalom-two-runs-marks.json';
import splitHold from '../fixture/fixtures/slalom-on-course-split-hold.json';
import { createEventStore } from '../store/eventStore';
import type { ReadResult } from '../transport/api';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { EventDetailView, type EventDetailViewModel } from '../shell/EventDetailView';
import { EventListView } from '../shell/EventListView';
import { LiveEventDetail } from '../live/LiveEventDetail';
import { LiveEventList } from '../live/LiveEventList';
import { selectCalendar } from '../view/calendar';
import { selectEventView } from '../view/selectEventView';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

/** Every value is its key in brackets, plural forms included. */
const bracketed = Object.fromEntries(Object.keys(cs).map((key) => [key, `[${key}]`])) as Catalogue;
const i18n = createI18n('cs', bracketed);

/** Words the design system itself writes (table headers, the on-course region and its finish line, the programme's name): not the client's to translate. */
const DESIGN_SYSTEM_OWN = ['Závod', '1. jízda', '2. jízda', 'St. č.', 'Závodník', 'Oblíbený:', 'Na trati', 'Program', 'v cíli'];

/** The words of the real catalogue: its values split at the placeholders. */
function words(): string[] {
  const values = Object.values(cs).flatMap((m) => (typeof m === 'string' ? [m] : Object.values(m)));
  const fragments = values.flatMap((v) => v.split(/\{\w+\}/)).map((f) => f.trim());
  return [...new Set(fragments)].filter((f) => f.length >= 3 && /\p{L}/u.test(f) && !DESIGN_SYSTEM_OWN.includes(f));
}

/** The text of the page with the labels, titles, placeholders and alternative texts. */
function shown(): string {
  const attrs = [...document.body.querySelectorAll('[aria-label],[title],[placeholder],[alt]')].flatMap((el) =>
    ['aria-label', 'title', 'placeholder', 'alt'].map((a) => el.getAttribute(a) ?? ''),
  );
  return [document.body.textContent ?? '', ...attrs].join('\n');
}

function expectNoCatalogueWord() {
  const text = shown();
  expect(words().filter((w) => text.includes(w))).toEqual([]);
}

const summary = (eventId: string, name: string, status: PublicEventSummary['status']): PublicEventSummary => ({
  eventId,
  organiserName: 'TJ Test',
  name,
  subtitle: null,
  venue: 'Praha',
  dateRange: status === 'upcoming' ? null : { start: '2026-09-19', end: '2026-09-20' },
  status,
  receiving: status === 'live',
  imageUrl: null,
});

function mountEvent(raw: unknown, path: string, calendarEntry: Pick<PublicEventSummary, 'status' | 'receiving'> | null = null) {
  const h = createHarness(raw, { offsetMs: 3_600_000 });
  const transport = createFixtureTransport([raw], { clock: h.clock, store: h.store });
  const location = memoryLocation({ path });
  render(
    <I18nProvider value={i18n}>
      <ClockProvider clock={h.clock}>
        <Router hook={location.hook}>
          <Switch>
            <Route path="/events/:eventId/race/:raceId">
              {(p) => (
                <LiveEventDetail eventId={p.eventId} raceId={p.raceId} store={h.store} transport={transport} calendarEntry={calendarEntry} />
              )}
            </Route>
          </Switch>
        </Router>
      </ClockProvider>
    </I18nProvider>,
  );
  return h;
}

const views = () => within(screen.getByRole('radiogroup', { name: '[nav.viewSwitch]' }));

describe('the catalogue reaches every text of the site', () => {
  it('reads the catalogue as words to look for', () => {
    expect(words()).toEqual(expect.arrayContaining(['Výsledky', 'Startovka', 'Zkuste upravit filtry nebo hledání.']));
  });

  it('the calendar: groups, counts, card states, places and dates', async () => {
    const load = () =>
      Promise.resolve<ReadResult<PublicEventSummary[]>>({
        kind: 'ok',
        body: [summary('a', 'Jarní slalom', 'live'), summary('b', 'Letní slalom', 'upcoming'), summary('c', 'Podzimní slalom', 'finished')],
      });
    render(
      <I18nProvider value={i18n}>
        <LiveEventList load={load} />
      </I18nProvider>,
    );
    await screen.findByRole('link', { name: /Jarní slalom/ });
    expect(screen.getByText('[calendar.live.title]')).toBeInTheDocument();
    expectNoCatalogueWord();
  });

  it('the calendar: loading, error, retry and empty', () => {
    const states = [selectCalendar(null, i18n), selectCalendar({ kind: 'network' }, i18n), selectCalendar({ kind: 'failed', status: 500 }, i18n), selectCalendar({ kind: 'ok', body: [] }, i18n)];
    for (const view of states) {
      const { unmount } = render(
        <I18nProvider value={i18n}>
          <EventListView view={view} onRetry={() => {}} />
        </I18nProvider>,
      );
      expectNoCatalogueWord();
      unmount();
    }
  });

  it("an event's results, the progress, the run detail of a pair and the filters", async () => {
    mountEvent(twoRuns, '/events/evt_pair/race/b-2');
    await userEvent.click(screen.getByRole('switch', { name: '[results.detailed]' }));
    expect(screen.getByRole('table', { name: '[results.caption]' })).toBeInTheDocument();
    expect(screen.getAllByText(/\[run\.first\]/).length).toBeGreaterThan(0);
    expectNoCatalogueWord();
  });

  it('the start list, the programme and the on-course view', async () => {
    mountEvent(twoRuns, '/events/evt_pair/race/b-2');
    await userEvent.click(views().getByRole('radio', { name: '[view.startlist]' }));
    expect(screen.getByRole('table', { name: '[startlist.caption]' })).toBeInTheDocument();
    expectNoCatalogueWord();
    await userEvent.click(views().getByRole('radio', { name: '[view.schedule]' }));
    expectNoCatalogueWord();
    await userEvent.click(views().getByRole('radio', { name: '[view.oncourse]' }));
    expect(screen.getByText('[oncourse.empty.title]')).toBeInTheDocument();
    expectNoCatalogueWord();
  });

  it('the on-course panel of a live event', () => {
    mountEvent(splitHold, '/events/evt_oncourse/race/K1M_BR1', { status: 'live', receiving: true });
    expect(screen.getByRole('region', { name: 'Na trati' })).toBeInTheDocument();
    expectNoCatalogueWord();
  });

  it('the error and empty states of the event page', () => {
    const h = createHarness(twoRuns, { offsetMs: 3_600_000 });
    const state = h.store.getState();
    const base = {
      eventId: h.fixture.eventId,
      addressPhaseId: 'b-2',
      state,
      connection: { status: 'read' as const, eventId: h.fixture.eventId },
      dataView: 'results' as const,
      onCourseOpen: false,
      i18n,
    };
    const noop = () => {};
    const handlers = {
      onBack: noop,
      onDayChange: noop,
      onClassChange: noop,
      onRoundChange: noop,
      onViewChange: noop,
      onCategoryChange: noop,
      onSearchChange: noop,
      onToggleFavorite: noop,
      onShowOnlyFavoritesChange: noop,
      onToggleExpand: noop,
      onViewModeChange: noop,
      onToggleOnCourse: noop,
      onProgrammeRaceClick: noop,
    };
    const empty = createEventStore().getState();
    const ready = selectEventView(base);
    const models: EventDetailViewModel[] = [
      selectEventView({ ...base, state: empty, connection: { status: 'event-not-found', eventId: h.fixture.eventId } }),
      selectEventView({ ...base, state: empty, connection: { status: 'unavailable', eventId: h.fixture.eventId } }),
      selectEventView({ ...base, raceMissing: true }),
      { ...ready, page: 'error', error: null },
      { ...ready, results: { kind: 'empty' } },
      { ...ready, results: { kind: 'emptyCategory' } },
      { ...ready, dataView: 'startlist', startlist: null },
      { ...ready, dataView: 'oncourse' },
      { ...ready, race: 'loading' },
      { ...ready, race: 'error' },
      { ...ready, noRaces: true },
    ];
    for (const view of models) {
      const { unmount } = render(
        <I18nProvider value={i18n}>
          <ClockProvider clock={h.clock}>
            <EventDetailView view={view} {...handlers} />
          </ClockProvider>
        </I18nProvider>,
      );
      expectNoCatalogueWord();
      unmount();
    }
  });

  it('the error card of a page that failed to render', () => {
    const Broken = () => {
      throw new Error('broken');
    };
    const log = console.error;
    console.error = () => {};
    try {
      render(
        <I18nProvider value={i18n}>
          <ErrorBoundary>
            <Broken />
          </ErrorBoundary>
        </I18nProvider>,
      );
    } finally {
      console.error = log;
    }
    expect(screen.getByText('[error.loadEvent.title]')).toBeInTheDocument();
    expectNoCatalogueWord();
  });
});
