/**
 * @vitest-environment jsdom
 *
 * Everything the public site says comes from the catalogue: the calendar, an event's results, the
 * start list, the run detail, the programme, the on-course panel and the error and empty states are
 * rendered, on every screen, in two ways.
 *
 * With a catalogue in which every value is its own key in brackets, not one word of the real Czech
 * catalogue may be left in the text, the labels, titles or placeholders of the page: this includes
 * the words the design system writes itself (its labels come from the same catalogue), so a text
 * that a component writes in its own default is found.
 *
 * With the real catalogues of English, German, Polish and Italian, no Czech word may be left but
 * the data (names, clubs, categories, the organiser's race titles). A Czech word that is also a
 * word of the language's own catalogue ("Start", "Menu") is not Czech there. The Czech words are
 * the Czech catalogue and every default text of the design system.
 *
 * What this check lets through, so nobody takes it for more:
 * - a Czech text is looked for in pieces: split at placeholders and numbers, trimmed, and only
 *   pieces of three characters or more that hold a letter; so "před 5 s" is looked for as "před"
 *   and its one-letter unit "s" is not. The short labels the client or the design system writes
 *   ("Tr.", "St. č.") are looked for by name in SHORT_CZECH instead;
 * - a piece counts only as a whole word, never inside a longer word of the page (a Czech stem in
 *   a foreign word is not found), and only by its exact spelling (an inflected form is a
 *   different word);
 * - a piece that the language's own catalogue writes identically is not Czech there, so a word
 *   both languages spell the same ("Start", "Live", "Menu", "Detail") cannot be told apart;
 * - Czech the catalogue and the design system defaults do not hold (a word of the data, a name
 *   in a title) is not looked for; that is the data's, as delivered;
 * - only what the page shows as text, label, title, placeholder or alternative text is read, not
 *   other attributes or what a screen reader derives.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider, DEFAULT_LABELS } from '@czechcanoe/rvp-design-system';
import type { PublicEventSummary } from '@opencanoetiming/c123-contract';
import { cs, createI18n, I18nProvider, CATALOGUES, type Catalogue, type I18n, type Message } from './index';
import { createHarness } from '../fixture/harness';
import { createFixtureTransport } from '../fixture/fixtureTransport';
import twoRuns from '../fixture/fixtures/slalom-two-runs-marks.json';
import splitHold from '../fixture/fixtures/slalom-on-course-split-hold.json';
import { attempt, course, entry, fixture, klass, known, phase, reads, standing } from '../test/builders';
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

const values = (c: Record<string, Message>): string[] => Object.values(c).flatMap((m) => (typeof m === 'string' ? [m] : Object.values(m)));
/** Texts split at placeholders and numbers into the fragments that are words. */
const fragments = (texts: string[], shortest = 3): string[] =>
  texts.flatMap((v) => v.split(/\{\w+\}|\d+/)).map((f) => f.trim()).filter((f) => f.length >= shortest && /\p{L}/u.test(f));

/**
 * The short Czech labels the client or the design system writes, which the pieces of three
 * characters never reach: the abbreviations of the opened row and the tables, and the one-letter
 * words of the counts. Looked for by name; one that a language writes too is not Czech there.
 */
const SHORT_CZECH = ['Tr.', 'tr.', 'St. č.', 'Poř.', 'celk.', 'č.', 'z'];

/** Every default text of the design system: strings, lists, and what its functions answer for a few arguments. */
function designSystemDefaults(): string[] {
  const out: string[] = [];
  const person = { name: 'Xyz', gate: 3, penalty: 2, upstream: true };
  const visit = (v: unknown): void => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (typeof v === 'function') {
      const calls: unknown[][] = [[1], [2], [5], [90], [4000], [person], [{ ...person, penalty: null, gate: undefined, upstream: false }], [3, 7], [2, 'Xyz'], [[{ place: 3 }], ['3.']], ['Xyz'], ['Xyz', 'Abc']];
      for (const args of calls) {
        try {
          const r = (v as (...a: unknown[]) => unknown)(...args);
          if (typeof r === 'string') out.push(r);
        } catch {
          // this argument shape is not the function's
        }
      }
    } else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(DEFAULT_LABELS);
  return out;
}

/** The text of the page with the labels, titles, placeholders and alternative texts. */
function shown(): string {
  const attrs = [...document.body.querySelectorAll('[aria-label],[title],[placeholder],[alt]')].flatMap((el) =>
    ['aria-label', 'title', 'placeholder', 'alt'].map((a) => el.getAttribute(a) ?? ''),
  );
  return [document.body.textContent ?? '', ...attrs].join('\n');
}

const mentions = (text: string, word: string): boolean =>
  new RegExp(`(?<![\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u').test(text);

/** The words of the Czech catalogue and of the design system's own defaults, less those the language writes too. */
function czechWords(lang: Exclude<keyof typeof CATALOGUES, 'cs'>): string[] {
  const own = new Set(fragments(values(CATALOGUES[lang]), 1));
  return [...new Set([...fragments([...values(cs), ...designSystemDefaults()]), ...SHORT_CZECH])].filter((w) => !own.has(w));
}

interface Case {
  name: string;
  i18n: I18n;
  /** Throws when the page shows a word that is not this case's. */
  clean: () => void;
}

/** Every value is its key in brackets, plural forms included. */
const bracketed = Object.fromEntries(Object.keys(cs).map((key) => [key, `[${key}]`])) as Catalogue;
const CASES: Case[] = [
  {
    name: 'a catalogue of bracketed keys',
    i18n: createI18n('cs', bracketed),
    clean: () => {
      const text = shown();
      expect([...fragments(values(cs)), ...SHORT_CZECH].filter((w) => mentions(text, w))).toEqual([]);
    },
  },
  ...(['en', 'de', 'pl', 'it'] as const).map(
    (lang): Case => ({
      name: `the ${lang} catalogue`,
      i18n: createI18n(lang, CATALOGUES[lang]),
      clean: () => {
        const text = shown();
        expect(czechWords(lang).filter((w) => mentions(text, w))).toEqual([]);
      },
    }),
  ),
];

/** A race on a configured course whose second gate is upstream: its opened rows draw a gate grid. */
function gateEvent() {
  const configured = {
    ...course('1', 4),
    gates: known([
      { number: 1, kind: 'downstream' as const },
      { number: 2, kind: 'upstream' as const },
      { number: 3, kind: 'downstream' as const },
      { number: 4, kind: 'downstream' as const },
    ]),
  };
  const finished = (bib: string, gates: { number: number; penalty: number }[]) =>
    attempt('g-1', bib, {
      status: known('finished'),
      outcome: known({ kind: 'duration', runSeconds: 90, penaltySeconds: 52, totalSeconds: 142 }),
      gates: known(gates),
    });
  return fixture(
    reads({
      eventId: 'evt_gates',
      classes: [klass('K1M')],
      phases: [phase('g-1')],
      courses: [configured],
      entries: [entry('e1'), entry('e2')],
      attempts: [
        finished('1', [{ number: 1, penalty: 0 }, { number: 2, penalty: 2 }, { number: 3, penalty: 50 }]),
        finished('2', [{ number: 1, penalty: 0 }, { number: 2, penalty: 0 }, { number: 3, penalty: 0 }]),
      ],
      standings: [standing('sg', 'g-1', ['e1', 'e2'])],
    }),
  );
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

function mountEvent(i18n: I18n, raw: unknown, path: string, calendarEntry: Pick<PublicEventSummary, 'status' | 'receiving'> | null = null) {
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

describe('the design system words come from the catalogue', () => {
  it('looks for the short Czech labels by name, and each is a label of the catalogue or of the design system', () => {
    const czech = [...values(cs), ...designSystemDefaults()];
    expect(SHORT_CZECH.filter((label) => !czech.some((v) => v.includes(label)))).toEqual([]);
  });

  it('reads the Czech catalogue and the design system defaults as words to look for', () => {
    expect(fragments(values(cs))).toEqual(expect.arrayContaining(['Výsledky', 'Startovka', 'Zkuste upravit filtry nebo hledání.']));
    expect(designSystemDefaults()).toEqual(expect.arrayContaining(['Závody', 'Závodník', 'před 5 s', 'Branka 3: 2 s, proti proudu']));
  });
});

describe.each(CASES)('every text of the site, with $name', ({ i18n, clean }) => {
  const { t } = i18n;
  const views = () => within(screen.getByRole('radiogroup', { name: t('nav.viewSwitch') }));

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
    expect(screen.getByText(t('calendar.live.title'))).toBeInTheDocument();
    clean();
  });

  it('the calendar: loading, error, retry and empty', () => {
    const states = [selectCalendar(null, i18n), selectCalendar({ kind: 'network' }, i18n), selectCalendar({ kind: 'failed', status: 500 }, i18n), selectCalendar({ kind: 'ok', body: [] }, i18n)];
    for (const view of states) {
      const { unmount } = render(
        <I18nProvider value={i18n}>
          <EventListView view={view} onRetry={() => {}} />
        </I18nProvider>,
      );
      clean();
      unmount();
    }
  });

  it("an event's results, the progress, the run detail of a pair and the filters", async () => {
    mountEvent(i18n, twoRuns, '/events/evt_pair/race/b-2');
    await userEvent.click(screen.getByRole('switch', { name: t('results.detailed') }));
    expect(screen.getByRole('table', { name: t('results.caption') })).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(t('run.first').replace(/[.]/g, '\\.'))).length).toBeGreaterThan(0);
    clean();
  });

  it('the gate grid of an opened row on a configured course: an upstream gate, a penalty and a gate not judged', async () => {
    mountEvent(i18n, gateEvent(), '/events/evt_gates/race/g-1');
    await userEvent.click(screen.getByRole('switch', { name: t('results.detailed') }));
    const describe = (gate: number, penalty: number | null, upstream: boolean) =>
      t('ds.penaltyChip.describe', {
        head: t('ds.penaltyChip.gate', { gate }),
        value: penalty === null ? t('ds.notJudged') : t('ds.penaltyChip.seconds', { penalty }),
        upstream: upstream ? t('ds.penaltyChip.upstream') : '',
      });
    // the real catalogues write the names out; the bracketed one writes the composing key for all
    expect(shown()).toContain(describe(2, 2, true));
    expect(shown()).toContain(describe(4, null, false));
    expect(shown()).toContain(t('ds.gateGrid.group'));
    clean();
  });

  it('the results with a search that matches nobody, with a favourite and with the filter sheet open', async () => {
    mountEvent(i18n, twoRuns, '/events/evt_pair/race/b-2');
    const search = screen.getByRole('searchbox', { name: t('search.label') });
    await userEvent.type(search, 'zzzzzz');
    // the search waits a moment before it filters
    expect(await screen.findByText(t('results.noRows.title'))).toBeInTheDocument();
    clean();
    await userEvent.clear(search);
    const prefix = t('favourite.label', { name: '@@' }).split('@@')[0]!.trim();
    await userEvent.click((await screen.findAllByRole('button', { name: (n) => n.startsWith(prefix) }))[0]!);
    clean();
    await userEvent.click(screen.getByRole('button', { name: (n) => n.startsWith(t('filter.button')) }));
    clean();
  });

  it('the start list, the programme and the on-course view', async () => {
    mountEvent(i18n, twoRuns, '/events/evt_pair/race/b-2');
    await userEvent.click(views().getByRole('radio', { name: t('view.startlist') }));
    expect(screen.getByRole('table', { name: t('startlist.caption') })).toBeInTheDocument();
    clean();
    await userEvent.type(screen.getByRole('searchbox', { name: t('search.label') }), 'zzzzzz');
    expect(await screen.findByText(t('startlist.noMatch.title'))).toBeInTheDocument();
    clean();
    await userEvent.click(views().getByRole('radio', { name: t('view.schedule') }));
    clean();
    await userEvent.click(views().getByRole('radio', { name: t('view.oncourse') }));
    expect(screen.getByText(t('oncourse.empty.title'))).toBeInTheDocument();
    clean();
  });

  it('the on-course panel of a live event', () => {
    mountEvent(i18n, splitHold, '/events/evt_oncourse/race/K1M_BR1', { status: 'live', receiving: true });
    expect(screen.getByRole('region', { name: t('view.oncourse') })).toBeInTheDocument();
    clean();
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
      clean();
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
    expect(screen.getByText(t('error.loadEvent.title'))).toBeInTheDocument();
    clean();
  });
});
