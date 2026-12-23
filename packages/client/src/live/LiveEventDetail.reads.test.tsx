/**
 * @vitest-environment jsdom
 *
 * Tier 3: what the event page reads, on its real transport and store against a fake public service
 * and a fake stream, on the test Clock. The page reads the event, the programme (in the event), the
 * on-course set and what the open view shows; the rest of the event is read when the spectator
 * opens it, with the stream open and the frames that come meanwhile merged (CONTRACTS §1.6, §8.4).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Router, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { ClockProvider, createTestClock, type TestClock } from '@czechcanoe/rvp-design-system';
import type { Attempt, PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { createEventStore, type EventStore } from '../store/eventStore';
import { createTransport, type Transport } from '../transport/handshake';
import { RECONNECT_BACKOFF_MS, STALE_AFTER_MS } from '../transport/liveness';
import { AT, known } from '../test/builders';
import { BUSY_EVENT_ID as ID, busyData } from '../test/busyEvent';
import { createPublicServer, type PublicServer } from '../test/publicServer';
import { LiveEventDetail } from './LiveEventDetail';
import { FRAME_STEP_MS } from '../view/livePolicy';

const BASE = `/public/events/${ID}`;

let server: PublicServer;
let clock: TestClock;
let store: EventStore;
let transport: Transport;
let navigate: (to: string) => void;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function settle() {
  await act(async () => {
    for (let i = 0; i < 60; i += 1) await Promise.resolve();
  });
}

type Options = {
  classes?: number;
  path?: string;
  /** Nobody on course: every rider of the data has finished. */
  quiet?: boolean;
  status?: 'live' | 'finished';
};

/** The page of a busy event (two runs a class, six boats a run), open and hydrated. */
async function open({ classes = 12, path = `/events/${ID}`, quiet = false, status = 'live' }: Options = {}) {
  const data = busyData({ classes, riders: 6 });
  server = createPublicServer({
    eventId: ID,
    classes: data.classes,
    phases: data.phases,
    entries: data.entries,
    attempts: data.attempts,
    standings: data.standings,
    onCourse: { attempts: quiet ? [] : data.onCourse, asOf: AT },
  });
  if (status === 'finished') server.set(BASE, (b) => (b.status = 'finished'));
  clock = createTestClock({ now: Date.parse('2026-09-19T09:01:00.000Z') });
  store = createEventStore();
  transport = createTransport({ fetch: server.fetch, openStream: server.openStream, clock, store, random: () => 0 });
  const location = memoryLocation({ path });
  navigate = (to) => act(() => location.navigate(to));
  render(
    <ClockProvider clock={clock}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/events/:eventId/race/:raceId">
            {(p) => <LiveEventDetail eventId={p.eventId} raceId={p.raceId} store={store} transport={transport} calendarEntry={{ status: 'live', receiving: true }} />}
          </Route>
          <Route path="/events/:eventId">
            {(p) => <LiveEventDetail eventId={p.eventId} store={store} transport={transport} calendarEntry={{ status: 'live', receiving: true }} />}
          </Route>
        </Switch>
      </Router>
    </ClockProvider>,
  );
  server.streams[0]!.open();
  await settle();
}

/** The reads since the last call. */
function readsSince(): string[] {
  const paths = server.reads();
  server.clearPaths();
  return paths;
}

const rider = (bib: number) => screen.queryByText(`Rider ${bib}`);

describe('what a fresh page reads', () => {
  it('is the event, the on-course set and the open race, however many classes and Phases the event has', async () => {
    const counts: number[] = [];
    for (const classes of [4, 12, 24]) {
      await open({ classes });
      const paths = readsSince();
      // The race on course is the open one: its class's entries, standings and the Attempts of its two runs, and the entries of the riders on course (the same class).
      expect(paths.sort()).toEqual(
        [BASE, `${BASE}/oncourse`, `${BASE}/classes/C00/entries`, `${BASE}/classes/C00/standings`, `${BASE}/phases/C00_R1/attempts`, `${BASE}/phases/C00_R2/attempts`].sort(),
      );
      counts.push(paths.length);
      expect(rider(1)).toBeInTheDocument();
      cleanup();
    }
    expect(new Set(counts).size).toBe(1);
  });

  it('is the same for a deep link to any race: the race, and the entries of the class on course', async () => {
    const counts: number[] = [];
    for (const classes of [6, 24]) {
      await open({ classes, path: `/events/${ID}/race/C05_R2` });
      const paths = readsSince();
      expect(paths.sort()).toEqual(
        [
          BASE,
          `${BASE}/oncourse`,
          `${BASE}/classes/C00/entries`,
          `${BASE}/classes/C05/entries`,
          `${BASE}/classes/C05/standings`,
          `${BASE}/phases/C05_R1/attempts`,
          `${BASE}/phases/C05_R2/attempts`,
        ].sort(),
      );
      counts.push(paths.length);
      expect(rider(5001)).toBeInTheDocument();
      cleanup();
    }
    expect(new Set(counts).size).toBe(1);
  });

  it('reads the standings of every class when no race is named and nobody is on course, because the race whose standing changed last opens then', async () => {
    await open({ classes: 12, quiet: true });
    const paths = readsSince();
    for (let c = 0; c < 12; c += 1) expect(paths).toContain(`${BASE}/classes/C${String(c).padStart(2, '0')}/standings`);
    // Entries and Attempts only of the race that opened.
    expect(paths.filter((p) => p.endsWith('/entries'))).toEqual([`${BASE}/classes/C00/entries`]);
    expect(paths.filter((p) => p.endsWith('/attempts'))).toHaveLength(2);
    expect(paths).toHaveLength(2 + 12 + 1 + 2);
    expect(rider(1)).toBeInTheDocument();
  });

  it('shows the first view only when it has what it shows', async () => {
    const data = busyData({ classes: 4, riders: 6 });
    server = createPublicServer({ eventId: ID, ...data, onCourse: { attempts: data.onCourse, asOf: AT } });
    server.hold(`${BASE}/classes/C00/standings`);
    clock = createTestClock({ now: Date.parse('2026-09-19T09:01:00.000Z') });
    store = createEventStore();
    transport = createTransport({ fetch: server.fetch, openStream: server.openStream, clock, store, random: () => 0 });
    const location = memoryLocation({ path: `/events/${ID}` });
    render(
      <ClockProvider clock={clock}>
        <Router hook={location.hook}>
          <Route path="/events/:eventId">{(p) => <LiveEventDetail eventId={p.eventId} store={store} transport={transport} calendarEntry={{ status: 'live', receiving: true }} />}</Route>
        </Router>
      </ClockProvider>,
    );
    server.streams[0]!.open();
    await settle();
    // The event is in, the class is not: no header, no table, no rider of the class with a missing name.
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(rider(1)).not.toBeInTheDocument();
    server.release();
    await settle();
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(rider(1)).toBeInTheDocument();
  });
});

describe('opening something not read yet', () => {
  it('reads the class and the runs of another class when its tab is chosen, and shows the table loading until they are in', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    readsSince();
    server.hold();
    await userEvent.click(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C03' }));
    await settle();
    expect(readsSince().sort()).toEqual(
      [`${BASE}/classes/C03/entries`, `${BASE}/classes/C03/standings`, `${BASE}/phases/C03_R1/attempts`, `${BASE}/phases/C03_R2/attempts`].sort(),
    );
    expect(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C03' })).toHaveAttribute('aria-selected', 'true');
    expect(rider(3001)).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Načítání' })).toBeInTheDocument();
    server.release();
    await settle();
    expect(rider(3001)).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Načítání' })).not.toBeInTheDocument();
  });

  it('reads nothing again for a class already opened', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    navigate(`/events/${ID}/race/C03_R2`);
    await settle();
    readsSince();
    navigate(`/events/${ID}/race/C00_R2`);
    await settle();
    navigate(`/events/${ID}/race/C03_R2`);
    await settle();
    expect(readsSince()).toEqual([]);
    expect(rider(3001)).toBeInTheDocument();
  });

  it('reads nothing more for the other tabs, the search and the filters of the race that is open', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    readsSince();
    const views = screen.getByRole('radiogroup', { name: 'Zobrazení dat' });
    for (const name of ['Startovka', 'Na trati', 'Program', 'Výsledky']) {
      await userEvent.click(within(views).getByRole('radio', { name }));
    }
    await settle();
    expect(readsSince()).toEqual([]);
  });

  it('opens the race another place of the page links to (the programme) the same way', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    readsSince();
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Zobrazení dat' })).getByRole('radio', { name: 'Program' }));
    const link = screen.getAllByRole('link').find((a) => a.getAttribute('href')?.endsWith('/race/C07_R2'))!;
    await userEvent.click(link);
    await settle();
    expect(readsSince()).toContain(`${BASE}/phases/C07_R2/attempts`);
    expect(rider(7001)).toBeInTheDocument();
  });
});

describe('a frame for something not read yet, then opening it', () => {
  const finishedRun = (bib: string, runSeconds: number): Pick<Attempt, 'outcome'> => ({
    outcome: known({ kind: 'duration', runSeconds, penaltySeconds: 0, totalSeconds: runSeconds }),
  });
  const frame = (seq: number, attemptId: string, fields: Partial<Attempt>): PublicStreamMessage => ({ type: 'attempt.updated', seq, attemptId, fields } as PublicStreamMessage);
  const total = (attemptId: string) => {
    const o = store.getState().attempts.get(attemptId)?.outcome;
    return o?.state === 'known' && o.value.kind === 'duration' ? o.value.totalSeconds : undefined;
  };

  it('does not make half an Attempt of it, and shows what the service says when the race is opened', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    const stream = server.streams[0]!;
    // The service holds the run of a rider of C03 as it was after this frame; the frame itself carries only the outcome.
    const was = server.body(`${BASE}/phases/C03_R2/attempts`).attempts as Attempt[];
    server.putAttempt(BASE, { ...was.find((a) => a.bib === '3001')!, ...finishedRun('3001', 77) }, 140);
    stream.send(frame(140, 'C03_R2:3001', finishedRun('3001', 77)));
    clock.advance(FRAME_STEP_MS);
    expect(store.getState().attempts.has('C03_R2:3001')).toBe(false);
    navigate(`/events/${ID}/race/C03_R2`);
    await settle();
    expect(total('C03_R2:3001')).toBe(77);
    expect(store.getState().attempts.get('C03_R2:3001')?.status.state).toBe('known');
  });

  it('applies the frames that arrive while the read is out, in order, over what the read says', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    const stream = server.streams[0]!;
    server.hold(`${BASE}/phases/C03_R2/attempts`);
    navigate(`/events/${ID}/race/C03_R2`);
    await settle();
    // The service answers as of 120: rider 3001 at 77 s, rider 3002 at 80 s.
    const was = server.body(`${BASE}/phases/C03_R2/attempts`).attempts as Attempt[];
    server.putAttempt(BASE, { ...was.find((a) => a.bib === '3001')!, ...finishedRun('3001', 77) }, 120);
    server.putAttempt(BASE, { ...was.find((a) => a.bib === '3002')!, ...finishedRun('3002', 80) }, 120);
    // The stream delivers 3001 at 99 s (seq 110) and then at 77 s (seq 115), both in the answer, and 3002 at 79 s (seq 130), newer.
    stream.send(frame(110, 'C03_R2:3001', finishedRun('3001', 99)));
    stream.send(frame(115, 'C03_R2:3001', finishedRun('3001', 77)));
    stream.send(frame(130, 'C03_R2:3002', finishedRun('3002', 79)));
    clock.advance(FRAME_STEP_MS);
    server.release();
    await settle();
    expect(total('C03_R2:3001')).toBe(77);
    expect(total('C03_R2:3002')).toBe(79);
    expect(store.getState().appliedSeq).toBe(130);
  });

  it('keeps applying the frames of a race that is open', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    server.streams[0]!.send(frame(150, 'C00_R2:1', finishedRun('1', 66)));
    clock.advance(FRAME_STEP_MS);
    expect(total('C00_R2:1')).toBe(66);
  });
});

describe('an entry that moves into the open class', () => {
  it('is read with the class again at once, so the row has its name within one round trip', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    readsSince();
    const moved = { ...(server.body(`${BASE}/classes/C00/entries`).entries as { entryId: string }[])[0]!, entryId: 'moved1', displayName: known('Moved Rider') };
    server.set(`${BASE}/classes/C00/entries`, (b) => ((b.entries as unknown[]).push(moved), (b.asOfSeq = 170)));
    server.streams[0]!.send({ type: 'entry.updated', seq: 170, entryId: 'moved1', fields: { classId: 'C00' } } as PublicStreamMessage);
    clock.advance(FRAME_STEP_MS);
    await settle();
    expect(readsSince()).toEqual([`${BASE}/classes/C00/entries`]);
    expect(store.getState().entries.get('moved1')?.displayName).toEqual(known('Moved Rider'));
    expect(rider(1)).toBeInTheDocument();
  });
});

describe('the on-course view', () => {
  const onCourseUpdate = (seq: number, attemptIds: string[]): PublicStreamMessage => ({ type: 'oncourse.updated', seq, attemptIds, featuredByUpstream: null, asOf: AT });

  /** A rider of C07, a class nobody has opened, goes on course. */
  async function riderOfAnotherClassStarts() {
    const was = server.body(`${BASE}/phases/C07_R2/attempts`).attempts as Attempt[];
    const starting = { ...was.find((a) => a.bib === '7002')!, status: known('on-course' as const), outcome: known({ kind: 'running' as const, elapsedSeconds: 1, penaltySeconds: 0 }) };
    server.putAttempt(BASE, starting, 160);
    server.set(`${BASE}/oncourse`, (b) => {
      b.attempts = [...(b.attempts as Attempt[]), starting];
      b.asOfSeq = 160;
    });
    server.streams[0]!.send({ type: 'attempt.updated', seq: 159, attemptId: starting.attemptId, fields: { status: starting.status } } as PublicStreamMessage);
    server.streams[0]!.send(onCourseUpdate(160, [...store.getState().onCourse.attemptIds, starting.attemptId]));
    clock.advance(FRAME_STEP_MS);
    await settle();
  }

  it('lists a rider of a class not opened by name, reading the class when the rider goes on course', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    readsSince();
    await riderOfAnotherClassStarts();
    expect(readsSince().sort()).toEqual([`${BASE}/classes/C07/entries`, `${BASE}/oncourse`].sort());
    const panel = screen.getByRole('region', { name: 'Na trati' });
    expect(within(panel).getByText('Rider 7002')).toBeInTheDocument();
  });

  it('keeps the table of the open race while the entries of another class on course are read', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    server.hold(`${BASE}/classes/C07/entries`);
    await riderOfAnotherClassStarts();
    expect(rider(1)).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Načítání' })).not.toBeInTheDocument();
    server.release();
    await settle();
  });

  it('does not list that rider without a name while the class is read', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    server.hold(`${BASE}/classes/C07/entries`);
    await riderOfAnotherClassStarts();
    const panel = screen.getByRole('region', { name: 'Na trati' });
    expect(within(panel).queryByText('—')).not.toBeInTheDocument();
    expect(within(panel).queryByText('Rider 7002')).not.toBeInTheDocument();
    expect(within(panel).getByText('Rider 3')).toBeInTheDocument();
    server.release();
    await settle();
    expect(within(panel).getByText('Rider 7002')).toBeInTheDocument();
  });

  describe('favourites', () => {
    const notices: { title: string }[] = [];
    beforeEach(() => {
      notices.length = 0;
      class FakeNotification {
        static permission = 'granted';
        constructor(title: string) {
          notices.push({ title });
        }
      }
      vi.stubGlobal('Notification', FakeNotification);
    });

    it('notifies of a favourite of a class not opened going on course, once', async () => {
      localStorage.setItem(`live-favourites:${ID}`, JSON.stringify({ entryIds: ['e7002'], showOnly: false }));
      await open({ path: `/events/${ID}/race/C00_R2` });
      expect(notices).toEqual([]);
      await riderOfAnotherClassStarts();
      expect(notices).toHaveLength(1);
      expect(notices[0]!.title).toContain('Rider 7002');
    });

    it('does not notify of a favourite who was on course when the page opened, though his class is read after the event', async () => {
      localStorage.setItem(`live-favourites:${ID}`, JSON.stringify({ entryIds: ['e3'], showOnly: false }));
      await open({ path: `/events/${ID}/race/C05_R2` });
      expect(notices).toEqual([]);
    });
  });
});

describe('a refusal in the middle', () => {
  it('a 429 on a read made on demand keeps the page, marked stale, and repeats the handshake with what is shown after the Retry-After', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    server.refuse(`${BASE}/classes/C03/standings`, '7');
    navigate(`/events/${ID}/race/C03_R2`);
    await settle();
    expect(transport.getState().status).toBe('stale');
    // What the page held stays, on course included: the stale mark is the connection's.
    expect(within(screen.getByRole('region', { name: 'Na trati' })).getByText('Rider 3')).toBeInTheDocument();
    expect(server.streams).toHaveLength(1);
    readsSince();
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(server.streams).toHaveLength(1);
    server.refuse(`${BASE}/classes/C03/standings`, null);
    clock.advance(7_000 - RECONNECT_BACKOFF_MS[0]);
    expect(server.streams).toHaveLength(2);
    expect(readsSince()).toEqual([]);
    server.streams[1]!.open();
    await settle();
    expect(readsSince().sort()).toEqual(
      [BASE, `${BASE}/oncourse`, `${BASE}/classes/C00/entries`, `${BASE}/classes/C03/entries`, `${BASE}/classes/C03/standings`, `${BASE}/phases/C03_R1/attempts`, `${BASE}/phases/C03_R2/attempts`].sort(),
    );
    expect(transport.getState().status).toBe('live');
    expect(rider(3001)).toBeInTheDocument();
  });
});

describe('a lost connection', () => {
  it('repeats the handshake with what the page shows now, not every class it was ever shown', async () => {
    await open({ path: `/events/${ID}/race/C00_R2` });
    navigate(`/events/${ID}/race/C03_R2`);
    await settle();
    readsSince();
    clock.advance(STALE_AFTER_MS);
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    server.streams[1]!.open();
    await settle();
    expect(readsSince().sort()).toEqual(
      [BASE, `${BASE}/oncourse`, `${BASE}/classes/C00/entries`, `${BASE}/classes/C03/entries`, `${BASE}/classes/C03/standings`, `${BASE}/phases/C03_R1/attempts`, `${BASE}/phases/C03_R2/attempts`].sort(),
    );
    expect(rider(3001)).toBeInTheDocument();
  });
});

describe('an event that is finished', () => {
  it('holds no stream, and reads a class when its tab is chosen', async () => {
    await open({ status: 'finished', quiet: true, classes: 4, path: `/events/${ID}/race/C00_R2` });
    expect(server.streams).toHaveLength(1);
    expect(server.streams[0]!.closed).toBe(true);
    readsSince();
    await userEvent.click(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C02' }));
    await settle();
    expect(readsSince().sort()).toEqual(
      [`${BASE}/classes/C02/entries`, `${BASE}/classes/C02/standings`, `${BASE}/phases/C02_R1/attempts`, `${BASE}/phases/C02_R2/attempts`].sort(),
    );
    expect(rider(2001)).toBeInTheDocument();
  });

  it('repeats a refused read alone, after its Retry-After, without opening a stream', async () => {
    await open({ status: 'finished', quiet: true, classes: 4, path: `/events/${ID}/race/C00_R2` });
    server.refuse(`${BASE}/classes/C02/standings`, '9');
    await userEvent.click(within(screen.getByRole('tablist', { name: 'Třída' })).getByRole('tab', { name: 'C02' }));
    await settle();
    readsSince();
    server.refuse(`${BASE}/classes/C02/standings`, null);
    clock.advance(8_999);
    await settle();
    expect(readsSince()).toEqual([]);
    clock.advance(RECONNECT_BACKOFF_MS[0] + 1);
    await settle();
    expect(readsSince()).toContain(`${BASE}/classes/C02/standings`);
    expect(server.streams).toHaveLength(1);
    expect(rider(2001)).toBeInTheDocument();
  });
});
