/**
 * The transport of one event: the handshake of CONTRACTS §1.6 against the
 * public reads and stream of §8.4, feeding the store.
 *
 * Per attempt: open the stream; once it is open, read the event, the on-course set and what the
 * page has asked for (`want`); hydrate the store under the event of the read path with the
 * messages buffered meanwhile, in `seq` order (the store discards those at or below the smallest
 * `asOfSeq`); then apply messages as they come. Silence or a stream error ends the attempt: the
 * display stays and is marked stale, and the whole handshake is repeated with backoff. There is no
 * resume: a read refused with `429` in the middle of a handshake repeats the handshake in full,
 * because CONTRACTS §8.4 says so (the reads already made are not kept for the next attempt, whose
 * stream has its own `asOfSeq`).
 *
 * The rest of the event is read when the page asks for it: the entries and standings of a class,
 * the Attempts of a Phase. Such a read is made with the stream open, and the messages that arrive
 * while it is out are kept and applied above its `asOfSeq` (§1.6 steps 2 and 4). A message for
 * something not read is not kept: the read made later reflects it, because a message received
 * before a read is sent carries a `seq` at or below the read's `asOfSeq`, the counter being one
 * for the server and the stream in order. A finished or official event holds no stream, so these
 * reads have nothing to reconcile with; a refused one is repeated alone after its wait.
 */
import type { Clock, ClockHandle } from '@czechcanoe/rvp-design-system';
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { isLoaded, type EventStore, type HydrationBodies, type ScopeBodies } from '../store/eventStore';
import type { Needs } from '../view/needs';
import { createPublicApi, type FetchLike, type ReadResult } from './api';
import { backoffDelay, watchLiveness, type Liveness } from './liveness';
import { PROBE_TIMEOUT_MS } from '../view/livePolicy';
import { parseFrame, streamPath, type EventSourceLike, type OpenStream } from './stream';

/** What the shell's header shows. `lastFrameAt` is on the Clock. */
export type ConnectionState =
  | { status: 'idle' }
  | { status: 'connecting'; eventId: string }
  | { status: 'live'; eventId: string; lastFrameAt: number }
  | { status: 'stale'; eventId: string; lastFrameAt: number | null }
  /** The first load has failed and is repeated: the service does not answer. */
  | { status: 'unavailable'; eventId: string }
  /** A finished or official event, read once: no stream is held. */
  | { status: 'read'; eventId: string }
  | { status: 'event-not-found'; eventId: string };

export interface Transport {
  /** Leaves the current event, resets the store to `eventId` and connects. */
  open(eventId: string): void;
  /** Leaves the current event and resets the store. */
  close(): void;
  /**
   * Tells the transport what the page shows: it reads what is missing of it, and a later
   * handshake (after a lost connection) reads it with the event. Called after every change of
   * the store; what is read or being read is not asked again.
   */
  want(needs: Needs): void;
  getState(): ConnectionState;
  subscribe(listener: () => void): () => void;
}

export type TransportOptions = {
  fetch: FetchLike;
  openStream: OpenStream;
  clock: Clock;
  store: EventStore;
  baseUrl?: string;
  /**
   * The source of the random spread on every wait before a repeated handshake, in [0, 1).
   * Injected so a test draws what it chooses; the page uses `Math.random`.
   */
  random?: () => number;
};

type StateMessage = Exclude<PublicStreamMessage, { type: 'heartbeat' }>;

type Session = {
  eventId: string;
  /** Whether anything of the event has been hydrated: then a lost connection is `stale`. */
  shown: boolean;
  failures: number;
  lastFrameAt: number | null;
  retry: ClockHandle | null;
  /** The event read after a stream error, while it is pending. */
  probe: AbortController | null;
  /** The time limit of the probe. */
  probeTimer: ClockHandle | null;
  /** What the page asked for last. */
  wanted: Needs | null;
  /** The reads on demand that are out. */
  reading: Reading;
  /** The Attempts of the on-course set that were missing when the set was last read again, so a set that stays inconsistent is not read in a loop. */
  askedOnCourse: Set<string>;
  /** The wait before a read on demand is repeated, when no stream is held. */
  wantRetry: ClockHandle | null;
  /** The event is read once and holds no stream (finished or official). */
  noStream: boolean;
};

/** One read of what the page asked for: the messages that arrive meanwhile are kept for it. */
type Batch = { frames: StateMessage[] };

type Reading = { batches: Set<Batch>; inflight: Set<string>; abort: AbortController };

type Read = { kind: 'entries' | 'standings' | 'attempts'; id: string };

const keyOf = (r: Read) => `${r.kind}:${r.id}`;

function readsOf(needs: Needs): Read[] {
  return [
    ...needs.entries.map((id): Read => ({ kind: 'entries', id })),
    ...needs.standings.map((id): Read => ({ kind: 'standings', id })),
    ...needs.attempts.map((id): Read => ({ kind: 'attempts', id })),
  ];
}

function newReading(): Reading {
  return { batches: new Set(), inflight: new Set(), abort: new AbortController() };
}

type Attempt = {
  stream: EventSourceLike;
  abort: AbortController;
  liveness: Liveness;
  buffer: StateMessage[];
  /** Messages applied after the hydration, held until the next animation frame. */
  queue: StateMessage[];
  /** The animation frame that applies the queue and publishes the data age; `null` when none is waiting. */
  frameHandle: ClockHandle | null;
  /** The same, for a page whose frames are paused (a tab in the background): the queue stays short. */
  frameTimer: ClockHandle | null;
  /** What publishes the batch that waits, and when the fallback is due for it. */
  publish: (() => void) | null;
  frameDue: number;
  started: boolean;
  hydrated: boolean;
};

/** Frames do not come to a page in the background: its messages are applied after this long all the same. */
const FRAME_PAUSED_MS = 500;

/** The longest wait a `Retry-After` may impose (CONTRACTS §8.4, RULINGS R-39). */
const RETRY_AFTER_CAP_MS = 60_000;

/** The wait the `429`s among `results` ask for: the longest, capped; `undefined` when none carries one. */
function retryAfterMs(results: ReadResult<unknown>[]): number | undefined {
  const waits = results.flatMap((r) => (r.kind === 'failed' && r.status === 429 && r.retryAfter !== undefined ? [r.retryAfter * 1000] : []));
  return waits.length === 0 ? undefined : Math.min(RETRY_AFTER_CAP_MS, Math.max(...waits));
}

export function createTransport(options: TransportOptions): Transport {
  const { fetch, openStream, clock, store, baseUrl = '', random = Math.random } = options;
  const api = createPublicApi({ fetch, baseUrl, clock });
  const listeners = new Set<() => void>();
  let state: ConnectionState = { status: 'idle' };
  let session: Session | null = null;
  let attempt: Attempt | null = null;
  /** Incremented whenever an attempt ends; a callback of an older one does nothing. */
  let token = 0;

  function set(next: ConnectionState) {
    state = next;
    for (const l of listeners) l();
  }

  function waiting(s: Session): ConnectionState {
    return s.shown
      ? { status: 'stale', eventId: s.eventId, lastFrameAt: s.lastFrameAt }
      : s.failures > 0
        ? { status: 'unavailable', eventId: s.eventId }
        : { status: 'connecting', eventId: s.eventId };
  }

  function readOf(eventId: string, r: Read, signal: AbortSignal) {
    return r.kind === 'entries' ? api.entries(eventId, r.id, signal) : r.kind === 'standings' ? api.standings(eventId, r.id, signal) : api.attempts(eventId, r.id, signal);
  }

  /** The bodies of `reads` for the store: a class or Phase the service does not know holds nothing. */
  function bodiesOf(reads: Read[], results: ReadResult<unknown>[], onCourse: ReadResult<unknown> | null): ScopeBodies {
    const bodies: ScopeBodies = { entries: [], standings: [], attempts: [], onCourse: onCourse?.kind === 'ok' ? (onCourse.body as ScopeBodies['onCourse']) : null };
    reads.forEach((r, i) => {
      const result = results[i]!;
      const body = result.kind === 'ok' ? result.body : null;
      if (r.kind === 'entries') bodies.entries.push({ classId: r.id, body: body as never });
      else if (r.kind === 'standings') bodies.standings.push({ classId: r.id, body: body as never });
      else bodies.attempts.push({ phaseId: r.id, body: body as never });
    });
    return bodies;
  }

  /** Applies what the stream delivered and the page has not been given yet. */
  function flush(s: Session, a: Attempt) {
    if (a.frameHandle !== null) clock.cancelFrame(a.frameHandle);
    a.frameHandle = null;
    if (a.queue.length > 0) {
      const queued = a.queue;
      a.queue = [];
      store.applyAll(s.eventId, queued);
    }
  }

  function endAttempt() {
    token += 1;
    if (session !== null) {
      session.reading.abort.abort();
      session.reading = newReading();
    }
    if (!attempt) return;
    const { stream, abort, liveness } = attempt;
    if (attempt.frameHandle !== null) clock.cancelFrame(attempt.frameHandle);
    if (attempt.frameTimer !== null) clock.clearTimeout(attempt.frameTimer);
    // What the stream delivered before it ended stays on the display (CO L66).
    if (attempt.queue.length > 0 && session !== null) store.applyAll(session.eventId, attempt.queue);
    attempt.queue = [];
    stream.onopen = null;
    stream.onmessage = null;
    stream.onerror = null;
    stream.close();
    abort.abort();
    liveness.stop();
    attempt = null;
  }

  function leave() {
    endAttempt();
    if (session?.retry != null) clock.clearTimeout(session.retry);
    session?.probe?.abort();
    if (session?.probeTimer != null) clock.clearTimeout(session.probeTimer);
    if (session?.wantRetry != null) clock.clearTimeout(session.wantRetry);
    session = null;
  }

  function fail(s: Session, waitMs?: number) {
    endAttempt();
    backOff(s, waitMs);
    set(waiting(s));
  }

  function backOff(s: Session, waitMs?: number) {
    // Phones that lost the service together must not come back together: the step grows by a
    // random share of itself, and a wait imposed by `Retry-After` is never shortened, only
    // extended by a random share of the step.
    const step = backoffDelay(s.failures);
    const delay = waitMs === undefined ? step + random() * step : waitMs + random() * step;
    s.failures += 1;
    s.retry = clock.setTimeout(() => {
      s.retry = null;
      connect(s);
    }, delay);
  }

  /**
   * A stream error: the stream of an unknown event answers 404, which fires `error` and never
   * `open` (§8.4). The event read tells a vanished event from a lost connection before backing off.
   */
  function streamFailed(s: Session) {
    endAttempt();
    set(waiting(s));
    const mine = token;
    const probe = new AbortController();
    s.probe = probe;
    let over = false;
    // Whichever of the answer and the time limit comes first decides; the other does nothing.
    const finish = (): boolean => {
      if (over || mine !== token || session !== s) return false;
      over = true;
      s.probe = null;
      if (s.probeTimer != null) clock.clearTimeout(s.probeTimer);
      s.probeTimer = null;
      return true;
    };
    const retry = (waitMs?: number) => {
      backOff(s, waitMs);
      set(waiting(s));
    };
    s.probeTimer = clock.setTimeout(() => {
      s.probeTimer = null;
      if (!finish()) return;
      probe.abort();
      retry();
    }, PROBE_TIMEOUT_MS);
    api.event(s.eventId, probe.signal).then(
      (result) => {
        if (!finish()) return;
        if (result.kind === 'not-found' && result.code === 'event-not-found') gone(s);
        else retry(retryAfterMs([result]));
      },
      () => {
        if (finish()) retry();
      },
    );
  }

  function gone(s: Session) {
    endAttempt();
    set({ status: 'event-not-found', eventId: s.eventId });
  }

  function frame(s: Session, a: Attempt) {
    a.liveness.frame();
    s.lastFrameAt = clock.now();
    if (state.status === 'live') set({ ...state, lastFrameAt: s.lastFrameAt });
  }

  /**
   * A frame of the stream after the first: the silence watch starts again and the receipt is
   * noted at once, but the store and the data age are told once per animation frame, however
   * many frames came in between. The page redraws once for them all; a page that redrew for
   * each could not keep up with a stream that delivers more than it can draw (a fast replay).
   */
  function received(s: Session, a: Attempt, message: StateMessage | null) {
    a.liveness.frame();
    s.lastFrameAt = clock.now();
    if (message !== null) {
      a.queue.push(message);
      for (const b of s.reading.batches) b.frames.push(message);
    }
    if (a.frameHandle !== null) return;
    const publish = () => {
      flush(s, a);
      if (state.status === 'live') set({ ...state, lastFrameAt: s.lastFrameAt ?? clock.now() });
    };
    a.frameHandle = clock.requestFrame(publish);
    a.publish = publish;
    a.frameDue = clock.now() + FRAME_PAUSED_MS;
    if (a.frameTimer === null) armFallback(a, FRAME_PAUSED_MS);
  }

  /**
   * The fallback for a tab whose animation frames do not come. One timer runs for the batch that
   * is waiting; when an animation frame has served the batch it is left running, and it then
   * serves the next batch at that batch's own due time, so frames at ten a second cost a timer
   * per fallback interval and not one for each batch.
   */
  function armFallback(a: Attempt, ms: number) {
    a.frameTimer = clock.setTimeout(() => {
      a.frameTimer = null;
      if (a.frameHandle === null || a.publish === null) return;
      const left = a.frameDue - clock.now();
      if (left > 0) armFallback(a, left);
      else a.publish();
    }, ms);
  }

  function connect(s: Session) {
    endAttempt();
    const mine = token;
    const current = () => mine === token && session === s;
    const a: Attempt = {
      stream: openStream(baseUrl + streamPath(s.eventId)),
      abort: new AbortController(),
      liveness: watchLiveness(clock, () => {
        if (current()) fail(s);
      }),
      buffer: [],
      queue: [],
      frameHandle: null,
      frameTimer: null,
      publish: null,
      frameDue: 0,
      started: false,
      hydrated: false,
    };
    attempt = a;
    set(waiting(s));

    a.stream.onopen = () => {
      if (!current() || a.started) return;
      a.started = true;
      frame(s, a);
      hydrate(s, a, current).catch(() => {
        // A body that cannot be used ends the attempt like a failed read.
        if (current()) fail(s);
      });
    };
    a.stream.onmessage = (ev) => {
      if (!current()) return;
      const message = parseFrame(ev.data);
      const state = message && message.type !== 'heartbeat' ? message : null;
      if (!a.hydrated) {
        frame(s, a);
        if (state) a.buffer.push(state);
        return;
      }
      received(s, a, state);
    };
    a.stream.onerror = () => {
      if (current()) streamFailed(s);
    };
  }

  async function hydrate(s: Session, a: Attempt, current: () => boolean) {
    const { eventId } = s;
    const signal = a.abort.signal;
    // The event, the on-course set and what the page last asked for are independent reads.
    const asked = s.wanted === null ? [] : readsOf(s.wanted);
    s.askedOnCourse = new Set();
    const [event, onCourse, ...read] = await Promise.all([
      api.event(eventId, signal),
      api.onCourse(eventId, signal),
      ...asked.map((r) => readOf(eventId, r, signal)),
    ]);
    if (!current()) return;
    const all: ReadResult<unknown>[] = [event, onCourse, ...read];
    if (all.some((r) => r.kind === 'not-found' && r.code === 'event-not-found')) return gone(s);
    // A class-not-found or phase-not-found skips that class or Phase; anything else retries.
    if (all.some((r) => r.kind === 'failed' || r.kind === 'network')) return fail(s, retryAfterMs(all));
    if (event.kind !== 'ok') return fail(s);

    const scoped = bodiesOf(asked, read, onCourse);
    const bodies: HydrationBodies = {
      event: event.body,
      entries: scoped.entries.flatMap((b) => (b.body ? [b.body] : [])),
      standings: scoped.standings.flatMap((b) => (b.body ? [b.body] : [])),
      attempts: scoped.attempts.flatMap((b) => (b.body ? [b.body] : [])),
      onCourse: scoped.onCourse,
      scopes: {
        entries: scoped.entries.map((b) => b.classId),
        standings: scoped.standings.map((b) => b.classId),
        attempts: scoped.attempts.map((b) => b.phaseId),
      },
    };
    const buffered = [...a.buffer].sort((x, y) => x.seq - y.seq);
    a.buffer = [];
    store.hydrate(eventId, bodies, buffered);
    a.hydrated = true;
    s.shown = true;
    s.failures = 0;
    // A finished or official event is read once: no stream, no data age (as before the rebuild).
    if (event.body.status === 'finished' || event.body.status === 'official') {
      endAttempt();
      s.noStream = true;
      return set({ status: 'read', eventId });
    }
    set({ status: 'live', eventId, lastFrameAt: s.lastFrameAt ?? clock.now() });
  }

  /**
   * One read, or a few at once, of what the page asked for and the store lacks. With the stream
   * open the messages that arrive meanwhile are kept for the store to apply above the read's
   * `asOfSeq`; a refused or failed read repeats the handshake (§8.4), and without a stream the
   * read alone, after its wait.
   */
  function readMissing(s: Session, reads: Read[], onCourse: boolean) {
    const reading = s.reading;
    const a = attempt;
    const batch: Batch = { frames: [] };
    reading.batches.add(batch);
    for (const r of reads) reading.inflight.add(keyOf(r));
    if (onCourse) reading.inflight.add('oncourse');
    const mine = token;
    const signal = reading.abort.signal;
    const done = () => {
      reading.batches.delete(batch);
      for (const r of reads) reading.inflight.delete(keyOf(r));
      reading.inflight.delete('oncourse');
      return mine === token && session === s;
    };
    Promise.all([...reads.map((r) => readOf(s.eventId, r, signal)), ...(onCourse ? [api.onCourse(s.eventId, signal)] : [])]).then(
      (results) => {
        if (!done()) return;
        const course = onCourse ? results[results.length - 1]! : null;
        const scoped = results.slice(0, reads.length);
        const everything: ReadResult<unknown>[] = course ? [...scoped, course] : scoped;
        if (everything.some((r) => r.kind === 'not-found' && r.code === 'event-not-found')) return gone(s);
        if (everything.some((r) => r.kind === 'failed' || r.kind === 'network')) {
          if (a !== null) return fail(s, retryAfterMs(everything));
          return retryWant(s, retryAfterMs(everything));
        }
        // What the stream delivered before this answer is applied first, so the store holds it when the read is merged.
        if (a !== null) flush(s, a);
        store.load(s.eventId, bodiesOf(reads, scoped, course), batch.frames);
      },
      () => {
        if (done()) (a !== null ? fail(s) : retryWant(s));
      },
    );
  }

  function retryWant(s: Session, waitMs?: number) {
    const step = backoffDelay(s.failures);
    const delay = waitMs === undefined ? step + random() * step : waitMs + random() * step;
    s.failures += 1;
    s.wantRetry = clock.setTimeout(() => {
      s.wantRetry = null;
      if (session === s && s.wanted !== null) want(s.wanted);
    }, delay);
  }

  function want(needs: Needs) {
    const s = session;
    // The needs of a page that still shows the event it left are not those of this one.
    if (s === null || store.getState().eventId !== s.eventId) return;
    s.wanted = needs;
    // Before the handshake has hydrated the store, its own reads cover what is wanted. While a wait
    // is out (a Retry-After, a backoff, the probe after a stream error) or with the stream down, the
    // handshake that follows reads it, and no request goes out before then (CONTRACTS §8.4, RULINGS R-39).
    if (!s.shown || s.wantRetry !== null || s.retry !== null || s.probe !== null) return;
    if (attempt === null ? !s.noStream : !attempt.hydrated) return;
    const state = store.getState();
    if (state.event === null) return;
    const { inflight } = s.reading;
    const reads = readsOf(needs).filter((r) => (!isLoaded(state, r.kind, r.id) || (r.kind === 'entries' && state.loaded.reread.has(r.id))) && !inflight.has(keyOf(r)));
    const unheld = state.onCourse.attemptIds.filter((id) => !state.attempts.has(id));
    const onCourse = needs.onCourse && !inflight.has('oncourse') && unheld.some((id) => !s.askedOnCourse.has(id));
    // Only what the read sent now can hold is marked asked: one listed while a read is out is not in it.
    if (onCourse) for (const id of unheld) s.askedOnCourse.add(id);
    if (reads.length > 0 || onCourse) readMissing(s, reads, onCourse);
  }

  return {
    open(eventId) {
      leave();
      store.reset(eventId);
      session = {
        eventId,
        shown: false,
        failures: 0,
        lastFrameAt: null,
        retry: null,
        probe: null,
        probeTimer: null,
        wanted: null,
        reading: newReading(),
        askedOnCourse: new Set(),
        wantRetry: null,
        noStream: false,
      };
      connect(session);
    },

    close() {
      const eventId = session?.eventId;
      leave();
      if (eventId !== undefined) store.reset(eventId);
      set({ status: 'idle' });
    },

    want,

    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
