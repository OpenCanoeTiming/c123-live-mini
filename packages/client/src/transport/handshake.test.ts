/**
 * @vitest-environment node
 *
 * The transport's handshake per event (CONTRACTS §1.6, §8.4), tier 3: a fake
 * `fetch` serving the §8.4 reads and a fake `EventSource` sending §8.4 stream
 * frames, both typed by the contract package, on the test Clock. The bodies
 * and messages are the synthetic fixture of the store (RULINGS R-27).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestClock, type TestClock } from '@czechcanoe/rvp-design-system';
import type {
  ErrorEnvelope,
  PublicAttemptsResponse,
  PublicEntriesResponse,
  PublicEventResponse,
  PublicEventsResponse,
  PublicOnCourseResponse,
  PublicStandingsResponse,
  PublicStreamMessage,
} from '@opencanoetiming/c123-contract';
import { createEventStore, type EventStore } from '../store/eventStore';
import { parseFixture } from '../fixture/fixture';
import firstFinish from '../fixture/fixtures/slalom-two-runs-first-finish.json';
import type { FetchLike, FetchResponse } from './api';
import type { EventSourceLike } from './stream';
import { createTransport, type Transport } from './handshake';
import { HEARTBEAT_INTERVAL_MS, RECONNECT_BACKOFF_MS, STALE_AFTER_MS } from './liveness';
import { createReceiptBook, shownRunning } from '../view/runningTime';
import type { Needs } from '../view/needs';
import { FRAME_STEP_MS, HIDDEN_STEP_MS, PROBE_TIMEOUT_MS, READ_TIMEOUT_MS, TICK_MS } from '../view/livePolicy';

// ---------------------------------------------------------------- fakes

type Body =
  | PublicEventResponse
  | PublicEntriesResponse
  | PublicStandingsResponse
  | PublicAttemptsResponse
  | PublicOnCourseResponse
  | PublicEventsResponse;
type Route = { status: 200; body: Body } | { status: 429; body: ErrorEnvelope; retryAfter: string } | { status: 404; body: ErrorEnvelope } | { status: 200; html: string };

/** An error envelope whose `message` records every read (CONTRACTS §1.4: only `code` is read). */
function envelope(code: 'event-not-found' | 'class-not-found' | 'phase-not-found' | 'rate-limited', reads: string[]): ErrorEnvelope {
  const error = { code } as { code: typeof code; message: string };
  Object.defineProperty(error, 'message', {
    enumerable: true,
    get() {
      reads.push(code);
      return `no such thing (${code})`;
    },
  });
  return { error };
}

class FakeEventSource implements EventSourceLike {
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  closed = false;
  constructor(
    readonly url: string,
    private readonly log: string[],
  ) {
    log.push(`stream ${url}`);
  }
  open() {
    this.log.push(`open ${this.url}`);
    this.onopen?.(new Event('open'));
  }
  send(message: PublicStreamMessage) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) }));
  }
  sendRaw(data: string) {
    this.onmessage?.(new MessageEvent('message', { data }));
  }
  fail() {
    this.onerror?.(new Event('error'));
  }
  close() {
    this.closed = true;
  }
}

function createFakeServer(routes: Record<string, Route>, log: string[]) {
  const requests: { url: string; signal: AbortSignal | undefined }[] = [];
  let held: (() => void)[] | null = null;
  let network = true;
  const fetch: FetchLike = (url, init) => {
    log.push(`GET ${url}`);
    requests.push({ url, signal: init?.signal });
    if (!network) return Promise.reject(new TypeError('network down'));
    const route = routes[url];
    const respond = (): FetchResponse =>
      route && 'html' in route
        ? { ok: true, status: 200, json: async () => Promise.reject(new SyntaxError('Unexpected token <')) }
        : route
        ? {
            ok: route.status === 200,
            status: route.status,
            json: async () => route.body,
            headers: { get: (name: string) => (route.status === 429 && name.toLowerCase() === 'retry-after' ? route.retryAfter : null) },
          }
        : { ok: false, status: 500, json: async () => null };
    if (held) {
      const queue = held;
      return new Promise((resolve) => queue.push(() => resolve(respond())));
    }
    return Promise.resolve(respond());
  };
  return {
    fetch,
    requests,
    /** Holds every response requested from now on until `release`. */
    hold() {
      held = [];
    },
    release() {
      const queue = held ?? [];
      held = null;
      for (const r of queue) r();
    },
    setNetwork(up: boolean) {
      network = up;
    },
    count(path: string) {
      return requests.filter((r) => r.url === path).length;
    },
  };
}

/** Lets every pending promise chain run. */
async function settle() {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

// ---------------------------------------------------------------- the fixture as a server

const fixture = parseFixture(firstFinish);
const A = fixture.eventId; // evt_jarni
const B = 'evt_other';
const steps = fixture.steps.map((s) => s.message);
const update = (seq: number) => steps.find((m) => m.type !== 'heartbeat' && m.seq === seq)!;
const heartbeat = steps.find((m) => m.type === 'heartbeat')!;

const EVENT = `/public/events/${A}`;
const STREAM = `/public/events/${A}/stream`;
/** What the handshake reads of the event itself. */
const HANDSHAKE_PATHS = [EVENT, `${EVENT}/oncourse`];
/** What the page reads on top when it shows the one class of the event with both its runs. */
const CLASS_PATHS = [
  `${EVENT}/classes/K1M/entries`,
  `${EVENT}/classes/K1M/standings`,
  `${EVENT}/phases/K1M_BR1/attempts`,
  `${EVENT}/phases/K1M_BR2/attempts`,
];
const PATHS = [...HANDSHAKE_PATHS, ...CLASS_PATHS];
const ALL: Needs = { deciding: false, onCourse: false, entries: ['K1M'], standings: ['K1M'], attempts: ['K1M_BR1', 'K1M_BR2'] };

function routesOf(eventId: string, edit: (r: Record<string, Route>) => void = () => {}): Record<string, Route> {
  const text = JSON.stringify(fixture.hydrationStep.responses).replaceAll(A, eventId);
  const responses = JSON.parse(text) as Record<string, Body>;
  const routes: Record<string, Route> = {};
  for (const [path, body] of Object.entries(responses)) routes[path] = { status: 200, body };
  edit(routes);
  return routes;
}

function statusOf(store: EventStore, attemptId: string): unknown {
  const status = store.getState().attempts.get(attemptId)?.status;
  return status && status.state === 'known' ? status.value : status?.state;
}

// ---------------------------------------------------------------- setup

let log: string[];
let messageReads: string[];
let clock: TestClock;
let store: EventStore;
let calls: string[];
let streams: FakeEventSource[];
let server: ReturnType<typeof createFakeServer>;
let transport: Transport;

function setup(routes: Record<string, Route>, random: () => number = () => 0) {
  log = [];
  clock = createTestClock({ now: Date.parse(fixture.hydrationStep.observedAt) + 250 });
  const inner = createEventStore();
  calls = [];
  store = {
    ...inner,
    reset: (id) => {
      calls.push(`reset ${id}`);
      inner.reset(id);
    },
    hydrate: (id, bodies, buffered) => {
      calls.push(`hydrate ${id}`);
      inner.hydrate(id, bodies, buffered);
    },
    apply: (id, m) => {
      calls.push(`apply ${id} ${m.type === 'heartbeat' ? 'heartbeat' : m.seq}`);
      inner.apply(id, m);
    },
    applyAll: (id, messages) => {
      for (const m of messages) calls.push(`apply ${id} ${m.type === 'heartbeat' ? 'heartbeat' : m.seq}`);
      inner.applyAll(id, messages);
    },
  };
  streams = [];
  server = createFakeServer(routes, log);
  transport = createTransport({
    fetch: server.fetch,
    openStream: (url) => {
      const es = new FakeEventSource(url, log);
      streams.push(es);
      return es;
    },
    clock,
    store,
    random,
  });
}

const last = () => streams[streams.length - 1]!;

/** A state message of the stream, and the step at the end of which the page is told of it. */
function deliver(message: PublicStreamMessage) {
  last().send(message);
  clock.advance(FRAME_STEP_MS);
}

/** The page of the event: the handshake, then the reads of the class it shows. */
async function openLive(eventId = A) {
  await openHandshakeOnly(eventId);
  transport.want(ALL);
  await settle();
}

/** The handshake alone: what a page holds before it has asked for anything more. */
async function openHandshakeOnly(eventId = A) {
  transport.open(eventId);
  last().open();
  await settle();
  expect(transport.getState().status).toBe('live');
}

beforeEach(() => {
  messageReads = [];
  setup(routesOf(A));
});

// ---------------------------------------------------------------- the handshake

describe('handshake: stream first, then every read (§1.6 steps 1–3)', () => {
  it('opens the stream and requests no snapshot before it is open', async () => {
    transport.open(A);
    await settle();
    expect(streams.map((s) => s.url)).toEqual([STREAM]);
    expect(server.requests).toEqual([]);
    expect(transport.getState()).toEqual({ status: 'connecting', eventId: A });

    last().open();
    await settle();
    expect(log[0]).toBe(`stream ${STREAM}`);
    expect(log[1]).toBe(`open ${STREAM}`);
    expect(log[2]).toBe(`GET ${EVENT}`);
    expect([...server.requests.map((r) => r.url)].sort()).toEqual([...HANDSHAKE_PATHS].sort());
  });

  it('resets the store to the event before the first hydration, and hydrates under the read path tag', async () => {
    await openLive();
    expect(calls).toEqual([`reset ${A}`, `hydrate ${A}`]);
    const state = store.getState();
    expect(state.eventId).toBe(A);
    expect(state.event?.eventId).toBe(A);
    expect(state.attempts.size).toBe(6);
    expect(state.entries.size).toBe(3);
    expect(transport.getState()).toEqual({ status: 'live', eventId: A, lastFrameAt: clock.now() });
  });

  it('takes the event tag from the read path, not from the response body', async () => {
    setup(
      routesOf(A, (r) => {
        const body = r[EVENT]!.body as PublicEventResponse;
        r[EVENT] = { status: 200, body: { ...body, event: { ...body.event, eventId: 'evt_elsewhere' } } };
      }),
    );
    await openLive();
    expect(calls).toEqual([`reset ${A}`, `hydrate ${A}`]);
    expect(store.getState().eventId).toBe(A);
    expect(store.getState().attempts.size).toBe(6);
  });
});

describe('handshake: buffer, discard at or below the smallest asOfSeq, apply the rest (§1.6 steps 2, 4, 5)', () => {
  beforeEach(() => {
    // the on-course read was answered later than the others: the smallest asOfSeq stays 40
    setup(
      routesOf(A, (r) => {
        r[`${EVENT}/oncourse`] = { status: 200, body: { ...(r[`${EVENT}/oncourse`]!.body as PublicOnCourseResponse), asOfSeq: 43 } };
      }),
    );
  });

  it('applies nothing before the hydration, then hands the buffer over in seq order', async () => {
    server.hold();
    transport.open(A);
    last().open();
    await settle();
    const onCourse = (seq: number, attemptIds: string[]): PublicStreamMessage => ({ seq, type: 'oncourse.updated', attemptIds, featuredByUpstream: null, asOf: '2026-09-19T10:00:10.000Z' });
    // at or below hydratedSeq 40: would put a rider on course if applied
    last().send(onCourse(40, ['K1M_BR1:2']));
    last().send(onCourse(47, [])); // arrives before the one it follows
    last().send(onCourse(43, ['K1M_BR1:1']));
    expect(store.getState().event).toBeNull();
    expect(calls).toEqual([`reset ${A}`]);

    server.release();
    await settle();
    expect(calls).toEqual([`reset ${A}`, `hydrate ${A}`]);
    const state = store.getState();
    expect(state.onCourse.attemptIds).toEqual([]);
    expect(state.hydratedSeq).toBe(40);
    expect(state.appliedSeq).toBe(47);
  });

  it('applies live messages after the hydration as they come', async () => {
    await openLive();
    deliver(update(41));
    deliver(update(42));
    expect(statusOf(store, 'K1M_BR1:1')).toBe('on-course');
    expect(calls.slice(2)).toEqual([`apply ${A} 41`, `apply ${A} 42`]);
  });

  it('a heartbeat changes nothing in the store', async () => {
    await openLive();
    const before = store.getState();
    last().send(heartbeat);
    expect(store.getState()).toBe(before);
    expect(calls.some((c) => c.endsWith('heartbeat'))).toBe(false);
  });

  it('a heartbeat buffered before the hydration is not handed over', async () => {
    server.hold();
    transport.open(A);
    last().open();
    await settle();
    last().send(heartbeat);
    server.release();
    await settle();
    expect(store.getState().appliedSeq).toBe(40);
  });

  it('ignores an unknown type and a frame that is not JSON', async () => {
    await openLive();
    const before = store.getState();
    last().sendRaw(JSON.stringify({ seq: 50, type: 'sources.updated', sources: [] }));
    last().sendRaw(JSON.stringify({ seq: 51, type: 'write.updated' }));
    last().sendRaw('not json');
    expect(store.getState()).toBe(before);
    expect(transport.getState().status).toBe('live');
  });
});

// ---------------------------------------------------------------- liveness

describe('frames of the stream reach the page once per step', () => {
  it('applies the frames that arrive within one step together, with one notification of the store', async () => {
    await openLive();
    let told = 0;
    store.subscribe(() => (told += 1));
    last().send(update(41));
    clock.advance(30);
    last().send(update(42));
    clock.advance(30);
    last().send(update(43));
    expect(told).toBe(0);
    clock.advance(FRAME_STEP_MS - 60);
    expect(told).toBe(1);
    expect(calls.slice(2)).toEqual([`apply ${A} 41`, `apply ${A} 42`, `apply ${A} 43`]);
  });

  it('applies a frame no later than one step after it arrived, and not before', async () => {
    await openLive();
    last().send(update(41));
    clock.advance(FRAME_STEP_MS - 1);
    expect(calls.filter((c) => c === `apply ${A} 41`)).toHaveLength(0);
    clock.advance(1);
    expect(calls.filter((c) => c === `apply ${A} 41`)).toHaveLength(1);
  });

  it('tells the page of the data age once for the same frames, with the time of the last of them', async () => {
    await openLive();
    let told = 0;
    transport.subscribe(() => (told += 1));
    last().send(update(41));
    clock.advance(40);
    last().send(heartbeat);
    const lastAt = clock.now();
    clock.advance(10);
    last().send(update(42));
    const newest = clock.now();
    expect(told).toBe(0);
    clock.advance(FRAME_STEP_MS);
    expect(told).toBe(1);
    expect(lastAt).toBeLessThan(newest);
    expect(transport.getState()).toEqual({ status: 'live', eventId: A, lastFrameAt: newest });
  });

  it('installs a timer for the frames of five seconds at ten a second once for each step that has a frame, and uses no animation frame', async () => {
    await openLive();
    let installed = 0;
    let frames = 0;
    const install = clock.setTimeout.bind(clock);
    const request = clock.requestFrame.bind(clock);
    clock.setTimeout = (callback, ms) => {
      installed += 1;
      return install(callback, ms);
    };
    clock.requestFrame = (callback) => {
      frames += 1;
      return request(callback);
    };
    for (let n = 0; n < 50; n += 1) {
      deliver(heartbeat);
    }
    expect(installed).toBeLessThanOrEqual(55);
    expect(frames).toBe(0);
  });

  it('applies the frames of a tab that is not visible every half second', async () => {
    await openLive();
    const doc = { visibilityState: 'hidden' };
    (globalThis as { document?: unknown }).document = doc;
    try {
      last().send(update(41));
      clock.advance(HIDDEN_STEP_MS - 1);
      expect(calls.filter((c) => c === `apply ${A} 41`)).toHaveLength(0);
      clock.advance(1);
      expect(calls.filter((c) => c === `apply ${A} 41`)).toHaveLength(1);
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });

  /** The receipt of the running value of `K1M_BR1:1` after its frames were applied, and when they arrived. */
  async function receiptOfFrames(step: number, prepare?: () => void) {
    const book = createReceiptBook(clock);
    store.subscribe(() => book.observe(store.getState()));
    await openLive();
    prepare?.();
    const arrived = clock.now();
    for (const seq of [41, 42, 43]) last().send(update(seq));
    clock.advance(step);
    return { receivedAt: book.receipts().get('K1M_BR1:1')?.receivedAt, arrived };
  }

  it('stamps a running value with the instant its frame arrived, not the end of the step that applied it', async () => {
    const { receivedAt, arrived } = await receiptOfFrames(FRAME_STEP_MS);
    expect(receivedAt).toBe(arrived);
  });

  it('stamps it with the arrival in a tab that is not visible, whose step is half a second', async () => {
    (globalThis as { document?: unknown }).document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    try {
      const { receivedAt, arrived } = await receiptOfFrames(HIDDEN_STEP_MS);
      expect(receivedAt).toBe(arrived);
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });

  it('applies the held frames at once when a tab that was not visible becomes visible', async () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    (globalThis as { document?: unknown }).document = doc;
    try {
      await openLive();
      last().send(update(41));
      clock.advance(HIDDEN_STEP_MS / 2);
      expect(calls.filter((c) => c === `apply ${A} 41`)).toHaveLength(0);
      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
      expect(calls.filter((c) => c === `apply ${A} 41`)).toHaveLength(1);
      clock.advance(HIDDEN_STEP_MS);
      expect(calls.filter((c) => c === `apply ${A} 41`)).toHaveLength(1);
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });

  it('does not hold back the frames of a stream that ends: they are on the display when it is over', async () => {
    await openLive();
    last().send(update(41));
    clock.advance(10);
    last().fail();
    expect(calls.filter((c) => c === `apply ${A} 41`)).toHaveLength(1);
  });
});

describe('liveness: two missed heartbeat intervals make the connection stale (§8.4; CO L66)', () => {
  it('is two intervals of 15 s', () => {
    expect(HEARTBEAT_INTERVAL_MS).toBe(15_000);
    expect(STALE_AFTER_MS).toBe(30_000);
  });

  it('stays live while frames come', async () => {
    await openLive();
    clock.advance(20_000);
    last().send(heartbeat);
    clock.advance(20_000);
    expect(transport.getState()).toEqual({ status: 'live', eventId: A, lastFrameAt: clock.now() - 20_000 });
  });

  it('30 s of silence on an open connection: stale, nothing cleared, the stream closed', async () => {
    await openLive();
    deliver(update(41));
    const lastFrameAt = clock.now() - FRAME_STEP_MS;
    const before = store.getState();
    clock.advance(STALE_AFTER_MS - FRAME_STEP_MS - 1);
    expect(transport.getState().status).toBe('live');
    clock.advance(1);
    expect(transport.getState()).toEqual({ status: 'stale', eventId: A, lastFrameAt });
    expect(streams[0]!.closed).toBe(true);
    expect(store.getState()).toBe(before);
    expect(calls.filter((c) => c.startsWith('reset'))).toHaveLength(1);
  });

  it('after silence, repeats the whole handshake with backoff: a new stream, then every read again', async () => {
    await openLive();
    clock.advance(STALE_AFTER_MS);
    expect(streams).toHaveLength(1);
    clock.advance(RECONNECT_BACKOFF_MS[0] - 1);
    expect(streams).toHaveLength(1);
    clock.advance(1);
    expect(streams).toHaveLength(2);
    await settle();
    expect(server.count(EVENT)).toBe(1); // not before the new stream is open
    expect(transport.getState().status).toBe('stale');

    last().open();
    await settle();
    for (const path of PATHS) expect(server.count(path)).toBe(2);
    expect(calls).toEqual([`reset ${A}`, `hydrate ${A}`, `hydrate ${A}`]);
    expect(transport.getState()).toEqual({ status: 'live', eventId: A, lastFrameAt: clock.now() });
  });

  it('a stream error repeats the whole handshake, never a resume of the stream alone', async () => {
    await openLive();
    last().send(update(41));
    last().fail();
    expect(streams[0]!.closed).toBe(true);
    expect(transport.getState().status).toBe('stale');
    expect(statusOf(store, 'K1M_BR1:1')).toBe('at-start');
    await settle();
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    last().open();
    await settle();
    // the event is read once more after the stream error, to tell a vanished event from a lost connection
    expect(server.count(EVENT)).toBe(3);
    for (const path of PATHS.slice(1)) expect(server.count(path)).toBe(2);
    expect(calls.filter((c) => c.startsWith('hydrate'))).toHaveLength(2);
  });

  it('backs off longer after each failed attempt, and a network error is a connection state', async () => {
    server.setNetwork(false);
    transport.open(A);
    last().open();
    await settle();
    expect(transport.getState()).toEqual({ status: 'unavailable', eventId: A });
    expect(last().closed).toBe(true);
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
    last().open();
    await settle();
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
    clock.advance(RECONNECT_BACKOFF_MS[1] - RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(3);
    server.setNetwork(true);
    last().open();
    await settle();
    expect(transport.getState().status).toBe('live');
  });
});

// ---------------------------------------------------------------- leaving

describe('leaving an event: its stream closed, its reads cancelled, a late response dropped', () => {
  it('a snapshot of A resolving after B was opened is not hydrated, and A’s stream is closed', async () => {
    setup({ ...routesOf(A), ...routesOf(B) });
    server.hold();
    transport.open(A);
    const streamA = last();
    streamA.open();
    await settle();
    expect(server.count(EVENT)).toBe(1);

    transport.open(B);
    expect(streamA.closed).toBe(true);
    expect(server.requests[0]!.signal?.aborted).toBe(true);
    expect(calls).toEqual([`reset ${A}`, `reset ${B}`]);

    server.release();
    await settle();
    expect(calls).toEqual([`reset ${A}`, `reset ${B}`]);
    expect(store.getState().eventId).toBe(B);
    expect(store.getState().event).toBeNull();
    expect(store.getState().attempts.size).toBe(0);

    streamA.send(update(41)); // a late frame of A
    expect(calls).toEqual([`reset ${A}`, `reset ${B}`]);

    last().open();
    await settle();
    expect(last().url).toBe(`/public/events/${B}/stream`);
    expect(calls).toEqual([`reset ${A}`, `reset ${B}`, `hydrate ${B}`]);
    expect(store.getState().event?.eventId).toBe(B);
  });

  it('close: the stream closed, the store reset, a late response dropped, no reconnection', async () => {
    server.hold();
    transport.open(A);
    last().open();
    await settle();
    transport.close();
    expect(last().closed).toBe(true);
    expect(transport.getState()).toEqual({ status: 'idle' });
    expect(calls).toEqual([`reset ${A}`, `reset ${A}`]);
    server.release();
    await settle();
    expect(store.getState().event).toBeNull();
    clock.advance(10 * 60_000);
    expect(streams).toHaveLength(1);
  });

  it('a timer of the left event does not fire into the next one', async () => {
    setup({ ...routesOf(A), ...routesOf(B) });
    await openLive(A);
    transport.open(B);
    last().open();
    await settle();
    clock.advance(STALE_AFTER_MS - 1);
    expect(transport.getState()).toMatchObject({ status: 'live', eventId: B });
    expect(streams).toHaveLength(2);
  });
});

// ---------------------------------------------------------------- errors

describe('errors: only error.code is read; not-found codes are typed results (§1.4, §8.4)', () => {
  it('a phase-not-found for one Phase skips that Phase and hydrates the rest', async () => {
    setup(
      routesOf(A, (r) => {
        r[`${EVENT}/phases/K1M_BR2/attempts`] = { status: 404, body: envelope('phase-not-found', messageReads) };
      }),
    );
    await openLive();
    const ids = [...store.getState().attempts.keys()];
    expect(ids.sort()).toEqual(['K1M_BR1:1', 'K1M_BR1:2', 'K1M_BR1:3']);
    expect(messageReads).toEqual([]);
  });

  it('a class-not-found skips that class and hydrates the rest', async () => {
    setup(
      routesOf(A, (r) => {
        r[`${EVENT}/classes/K1M/entries`] = { status: 404, body: envelope('class-not-found', messageReads) };
        r[`${EVENT}/classes/K1M/standings`] = { status: 404, body: envelope('class-not-found', messageReads) };
      }),
    );
    await openLive();
    expect(store.getState().entries.size).toBe(0);
    expect(store.getState().attempts.size).toBe(6);
    expect(messageReads).toEqual([]);
  });

  it('an unknown event: its stream fails without opening, the event read answers event-not-found, no reconnection', async () => {
    setup(
      routesOf(A, (r) => {
        r[EVENT] = { status: 404, body: envelope('event-not-found', messageReads) };
      }),
    );
    transport.open(A);
    last().fail(); // a 404 on the stream fires `error`, never `open`
    await settle();
    expect(transport.getState()).toEqual({ status: 'event-not-found', eventId: A });
    expect(last().closed).toBe(true);
    clock.advance(10 * 60_000);
    expect(streams).toHaveLength(1);
    expect(server.count(EVENT)).toBe(1);
    expect(messageReads).toEqual([]);
  });

  it('a held event that vanishes: the stream fails, the event read answers event-not-found, no reconnection', async () => {
    const routes = routesOf(A);
    setup(routes);
    await openLive();
    routes[EVENT] = { status: 404, body: envelope('event-not-found', messageReads) };
    last().fail();
    await settle();
    expect(transport.getState()).toEqual({ status: 'event-not-found', eventId: A });
    expect(last().closed).toBe(true);
    clock.advance(10 * 60_000);
    expect(streams).toHaveLength(1);
    expect(messageReads).toEqual([]);
  });

  it('a stream that fails without opening while the event read fails otherwise: backs off and retries', async () => {
    setup(
      routesOf(A, (r) => {
        delete r[EVENT]; // the fake answers 500
      }),
    );
    transport.open(A);
    last().fail();
    await settle();
    expect(transport.getState()).toEqual({ status: 'unavailable', eventId: A });
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
  });
});

describe('a running value from a read (RULINGS R-31; CONTRACTS §2.6 "On live, a read is not a receipt")', () => {
  it('a re-read after a stream failure starts frozen again, without an age', async () => {
    let routes: Record<string, Route> = {};
    setup(routesOf(A, (r) => (routes = r)));
    const book = createReceiptBook(clock);
    store.subscribe(() => book.observe(store.getState()));
    const shown = () => {
      const receipt = book.receipts().get('K1M_BR1:1');
      if (!receipt) throw new Error('K1M_BR1:1 has no running value');
      return shownRunning(receipt, true, clock.now());
    };

    await openLive();
    const arrived = clock.now();
    for (const seq of [41, 42, 43]) last().send(update(seq)); // on course, running 0, in the set
    clock.advance(FRAME_STEP_MS);
    // The receipt is the instant the frames arrived, not the end of the step that applied them.
    expect(book.receipts().get('K1M_BR1:1')?.receivedAt).toBe(arrived);
    expect(shown()).toEqual({ seconds: 0.1, ticking: true, stale: false, ageMs: FRAME_STEP_MS });

    // Meanwhile the server's reads carry a later running value of the athlete.
    const held = JSON.parse(JSON.stringify(store.getState().attempts.get('K1M_BR1:1'))) as PublicAttemptsResponse['attempts'][number];
    held.outcome = { ...held.outcome, state: 'known', value: { kind: 'running', elapsedSeconds: 15, penaltySeconds: 0 } } as typeof held.outcome;
    const attemptsPath = `${EVENT}/phases/K1M_BR1/attempts`;
    const attempts = routes[attemptsPath]!.body as PublicAttemptsResponse;
    routes[attemptsPath] = {
      status: 200,
      body: { ...attempts, asOfSeq: 43, attempts: attempts.attempts.map((a) => (a.attemptId === held.attemptId ? held : a)) },
    };
    const onCourse = routes[`${EVENT}/oncourse`]!.body as PublicOnCourseResponse;
    routes[`${EVENT}/oncourse`] = { status: 200, body: { ...onCourse, asOfSeq: 43, attempts: [held], asOf: '2026-09-19T10:00:10.000Z' } };

    last().fail();
    await settle();
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    last().open();
    await settle();
    expect(calls.filter((c) => c.startsWith('hydrate'))).toHaveLength(2);
    expect(shown()).toEqual({ seconds: 15, ticking: false, stale: true, ageMs: null });
    clock.advance(TICK_MS);
    expect(shown()).toEqual({ seconds: 15, ticking: false, stale: true, ageMs: null });
  });
});

describe('a response or a probe the client cannot use does not leave the page stuck', () => {
  const HTML = { status: 200, html: '<!doctype html><title>Gateway</title>' } as const;

  it('a 2xx with an HTML body on the event read is a failed read: unavailable, then the handshake is repeated', async () => {
    setup(routesOf(A, (r) => (r[EVENT] = HTML)));
    transport.open(A);
    last().open();
    await settle();
    expect(transport.getState()).toEqual({ status: 'unavailable', eventId: A });
    expect(calls).toEqual([`reset ${A}`]);
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
  });

  it('a 2xx with an HTML body on the probe read after a stream error backs off and retries', async () => {
    const routes = routesOf(A);
    setup(routes);
    await openLive();
    routes[EVENT] = HTML;
    last().fail();
    await settle();
    expect(transport.getState().status).toBe('stale');
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
  });

  it('a probe that never answers has a time limit; the reconnect is scheduled after it', async () => {
    await openLive();
    server.hold();
    last().fail();
    await settle();
    clock.advance(PROBE_TIMEOUT_MS - 1);
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(1);
    clock.advance(1);
    await settle();
    expect(transport.getState().status).toBe('stale');
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
  });

  it('a hydration read that never answers while heartbeats keep coming: the attempt fails and is repeated', async () => {
    setup(routesOf(A));
    server.hold();
    transport.open(A);
    last().open();
    await settle();
    expect(transport.getState()).toEqual({ status: 'connecting', eventId: A });
    for (let elapsed = 0; elapsed < READ_TIMEOUT_MS; elapsed += HEARTBEAT_INTERVAL_MS / 3) {
      last().send(heartbeat);
      clock.advance(Math.min(HEARTBEAT_INTERVAL_MS / 3, READ_TIMEOUT_MS - elapsed));
    }
    await settle();
    expect(transport.getState()).toEqual({ status: 'unavailable', eventId: A });
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
  });
});

describe('a 429 on a read: nothing is sent until Retry-After has passed (CONTRACTS §8.4; CO R-39)', () => {
  const limited = (retryAfter: string): Route => ({ status: 429, body: envelope('rate-limited', []), retryAfter });

  it('a 429 on a hydration read: the rows stay, marked stale, and the handshake waits the 7 s', async () => {
    const routes = routesOf(A);
    setup(routes);
    await openLive();
    const shown = store.getState();
    routes[`${EVENT}/classes/K1M/standings`] = limited('7');
    clock.advance(STALE_AFTER_MS);
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
    last().open();
    await settle();
    expect(transport.getState().status).toBe('stale');
    expect(store.getState()).toBe(shown);
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
    clock.advance(6_999 - RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
    clock.advance(1);
    expect(streams).toHaveLength(3);
    expect(store.getState()).toBe(shown);
  });

  it('a 429 on the read after a stream error waits as well', async () => {
    const routes = routesOf(A);
    setup(routes);
    await openLive();
    routes[EVENT] = limited('7');
    last().fail();
    await settle();
    expect(transport.getState().status).toBe('stale');
    clock.advance(6_999);
    expect(streams).toHaveLength(1);
    clock.advance(1);
    expect(streams).toHaveLength(2);
  });

  it('the wait is capped at 60 s', async () => {
    const routes = routesOf(A);
    setup(routes);
    transport.open(A);
    routes[EVENT] = limited('3600');
    last().open();
    await settle();
    clock.advance(59_999);
    expect(streams).toHaveLength(1);
    clock.advance(1);
    expect(streams).toHaveLength(2);
  });

  it('a 429 without a usable Retry-After is an ordinary failed read, with the ordinary backoff', async () => {
    const routes = routesOf(A);
    setup(routes);
    transport.open(A);
    routes[EVENT] = limited('soon');
    last().open();
    await settle();
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    expect(streams).toHaveLength(2);
  });
});

describe('the wait before a repeated handshake is spread, so phones that lost the service together do not return together', () => {
  const limited = (retryAfter: string): Route => ({ status: 429, body: envelope('rate-limited', []), retryAfter });

  it('a reconnect waits its backoff step plus a random share of that step', async () => {
    setup(routesOf(A), () => 0.5);
    await openLive();
    clock.advance(STALE_AFTER_MS);
    clock.advance(RECONNECT_BACKOFF_MS[0] * 1.5 - 1);
    expect(streams).toHaveLength(1);
    clock.advance(1);
    expect(streams).toHaveLength(2);
  });

  it('a reconnect that draws the lowest value waits the plain step, never less', async () => {
    setup(routesOf(A), () => 0);
    await openLive();
    clock.advance(STALE_AFTER_MS);
    clock.advance(RECONNECT_BACKOFF_MS[0] - 1);
    expect(streams).toHaveLength(1);
    clock.advance(1);
    expect(streams).toHaveLength(2);
  });

  it('the spread grows with the step, so a longer outage spreads the crowd wider', async () => {
    setup(routesOf(A), () => 0.5);
    transport.open(A);
    last().fail();
    await settle();
    clock.advance(RECONNECT_BACKOFF_MS[0] * 1.5);
    expect(streams).toHaveLength(2);
    last().fail();
    await settle();
    clock.advance(RECONNECT_BACKOFF_MS[1] * 1.5 - 1);
    expect(streams).toHaveLength(2);
    clock.advance(1);
    expect(streams).toHaveLength(3);
  });

  it('after a 429 the wait is Retry-After plus a random share of the backoff step, never less than Retry-After', async () => {
    const routes = routesOf(A);
    setup(routes, () => 0.5);
    transport.open(A);
    routes[EVENT] = limited('7');
    last().open();
    await settle();
    clock.advance(7_000 + RECONNECT_BACKOFF_MS[0] * 0.5 - 1);
    expect(streams).toHaveLength(1);
    clock.advance(1);
    expect(streams).toHaveLength(2);
  });

  it('two phones refused together draw different waits from the random source', async () => {
    const draws = [0.1, 0.9];
    const waits: number[] = [];
    for (const draw of draws) {
      const routes = routesOf(A);
      setup(routes, () => draw);
      transport.open(A);
      routes[EVENT] = limited('3');
      last().open();
      await settle();
      let waited = 0;
      while (streams.length === 1 && waited < 10_000) {
        clock.advance(10);
        waited += 10;
      }
      waits.push(waited);
    }
    expect(waits[1]! - waits[0]!).toBeGreaterThanOrEqual(700);
  });
});

// ---------------------------------------------------------------- reads on demand

describe('reads on demand: what the page asks for, once, with the stream open (§1.6)', () => {
  it('reads the event and the on-course set and nothing of any class or Phase until the page asks', async () => {
    await openHandshakeOnly();
    expect(server.requests.map((r) => r.url).sort()).toEqual([...HANDSHAKE_PATHS].sort());
    expect(store.getState().entries.size).toBe(0);
    expect(store.getState().attempts.size).toBe(0);
  });

  it('asks for what is missing only, and not again for what is read or being read', async () => {
    await openHandshakeOnly();
    server.hold();
    transport.want(ALL);
    transport.want(ALL);
    await settle();
    expect(CLASS_PATHS.map((p) => server.count(p))).toEqual([1, 1, 1, 1]);
    server.release();
    await settle();
    transport.want(ALL);
    await settle();
    expect(CLASS_PATHS.map((p) => server.count(p))).toEqual([1, 1, 1, 1]);
    expect(store.getState().attempts.size).toBe(6);
  });

  it('opens the stream before the first of them, as before the first read of the handshake', async () => {
    await openHandshakeOnly();
    transport.want(ALL);
    await settle();
    expect(log.findIndex((l) => l.startsWith('open '))).toBeLessThan(log.findIndex((l) => l.includes('/classes/K1M/entries')));
  });

  it('takes a class or Phase the service does not know as read, and does not ask for it again', async () => {
    setup(
      routesOf(A, (r) => {
        r[`${EVENT}/phases/K1M_BR2/attempts`] = { status: 404, body: envelope('phase-not-found', messageReads) };
      }),
    );
    await openLive();
    expect(store.getState().loaded.attempts.has('K1M_BR2')).toBe(true);
    transport.want(ALL);
    await settle();
    expect(server.count(`${EVENT}/phases/K1M_BR2/attempts`)).toBe(1);
    expect(transport.getState().status).toBe('live');
  });

  it('reads the on-course set again when it lists an Attempt not held, and only once for the same Attempt', async () => {
    await openHandshakeOnly();
    const listing: PublicStreamMessage = { seq: 41, type: 'oncourse.updated', attemptIds: ['K1M_BR2:7'], featuredByUpstream: null, asOf: '2026-09-19T10:00:00.000Z' };
    deliver(listing);
    const needs = { ...ALL, onCourse: true };
    transport.want(needs);
    await settle();
    expect(server.count(`${EVENT}/oncourse`)).toBe(2);
    deliver({ ...listing, seq: 42 });
    transport.want(needs);
    await settle();
    expect(server.count(`${EVENT}/oncourse`)).toBe(2);
  });

  it('does not take the wishes of a page that still shows another event', async () => {
    await openHandshakeOnly();
    store.reset(B);
    transport.want(ALL);
    await settle();
    expect(CLASS_PATHS.map((p) => server.count(p))).toEqual([0, 0, 0, 0]);
  });

  it('a read that fails with the stream open repeats the whole handshake, the wish included', async () => {
    const routes = routesOf(A);
    setup(routes);
    await openHandshakeOnly();
    routes[`${EVENT}/classes/K1M/standings`] = { status: 200, html: '<html>' };
    transport.want(ALL);
    await settle();
    expect(transport.getState().status).toBe('stale');
    expect(streams[0]!.closed).toBe(true);
    routes[`${EVENT}/classes/K1M/standings`] = routesOf(A)[`${EVENT}/classes/K1M/standings`]!;
    clock.advance(RECONNECT_BACKOFF_MS[0]);
    last().open();
    await settle();
    expect(transport.getState().status).toBe('live');
    expect(store.getState().loaded.standings.has('K1M')).toBe(true);
  });

  it('reads the on-course set again for a rider listed while the first re-read is out, which that read does not hold', async () => {
    await openHandshakeOnly();
    const listing = (seq: number, attemptIds: string[]): PublicStreamMessage => ({ seq, type: 'oncourse.updated', attemptIds, featuredByUpstream: null, asOf: '2026-09-19T10:00:00.000Z' });
    const needs = { ...ALL, onCourse: true };
    deliver(listing(41, ['K1M_BR2:7']));
    server.hold(`${EVENT}/oncourse`);
    transport.want(needs);
    await settle();
    deliver(listing(42, ['K1M_BR2:7', 'K1M_BR2:8']));
    transport.want(needs);
    server.release();
    await settle();
    transport.want(needs);
    await settle();
    expect(server.count(`${EVENT}/oncourse`)).toBe(3);
  });

  it('sends no read on demand while the wait after a 429 is out, nor while the connection is down', async () => {
    const routes = routesOf(A);
    setup(routes);
    await openHandshakeOnly();
    routes[`${EVENT}/classes/K1M/standings`] = { status: 429, body: envelope('rate-limited', []), retryAfter: '10' };
    transport.want(ALL);
    await settle();
    expect(transport.getState().status).toBe('stale');
    server.requests.length = 0;
    clock.advance(2_000);
    transport.want({ ...ALL, entries: ['K1M'] });
    await settle();
    expect(server.requests).toEqual([]);
    routes[`${EVENT}/classes/K1M/standings`] = routesOf(A)[`${EVENT}/classes/K1M/standings`]!;
    clock.advance(8_000);
    expect(streams).toHaveLength(2);
    expect(server.requests).toEqual([]);
  });
});

