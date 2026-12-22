/**
 * The transport of one event: the handshake of CONTRACTS §1.6 against the
 * public reads and stream of §8.4, feeding the store.
 *
 * Per attempt: open the stream; once it is open, read the event, then the
 * entries and standings of every class, the Attempts of every Phase and the
 * on-course set; hydrate the store under the event of the read path with the
 * messages buffered meanwhile, in `seq` order (the store discards those at or
 * below the smallest `asOfSeq`); then apply messages as they come. Silence or a
 * stream error ends the attempt: the display stays and is marked stale, and the
 * whole handshake is repeated with backoff. There is no resume: a read refused with `429` in
 * the middle of a handshake repeats the handshake in full, because CONTRACTS §8.4 says so (the
 * reads already made are not kept for the next attempt, whose stream has its own `asOfSeq`).
 */
import type { Clock, ClockHandle } from '@czechcanoe/rvp-design-system';
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import type { EventStore, HydrationBodies } from '../store/eventStore';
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
};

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

function oks<T>(results: ReadResult<T>[]): T[] {
  return results.flatMap((r) => (r.kind === 'ok' ? [r.body] : []));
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

  function endAttempt() {
    token += 1;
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
    if (message !== null) a.queue.push(message);
    if (a.frameHandle !== null) return;
    const publish = () => {
      if (a.frameHandle !== null) clock.cancelFrame(a.frameHandle);
      if (a.frameTimer !== null) clock.clearTimeout(a.frameTimer);
      a.frameHandle = null;
      a.frameTimer = null;
      if (a.queue.length > 0) {
        const queued = a.queue;
        a.queue = [];
        store.applyAll(s.eventId, queued);
      }
      if (state.status === 'live') set({ ...state, lastFrameAt: s.lastFrameAt ?? clock.now() });
    };
    a.frameHandle = clock.requestFrame(publish);
    a.frameTimer = clock.setTimeout(publish, FRAME_PAUSED_MS);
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
    const event = await api.event(eventId, signal);
    if (!current()) return;
    if (event.kind === 'not-found') return gone(s);
    if (event.kind !== 'ok') return fail(s, retryAfterMs([event]));

    const classIds = event.body.classes.map((c) => c.classId);
    const phaseIds = event.body.phases.map((p) => p.phaseId);
    const [entries, standings, attempts, onCourse] = await Promise.all([
      Promise.all(classIds.map((id) => api.entries(eventId, id, signal))),
      Promise.all(classIds.map((id) => api.standings(eventId, id, signal))),
      Promise.all(phaseIds.map((id) => api.attempts(eventId, id, signal))),
      api.onCourse(eventId, signal),
    ]);
    if (!current()) return;
    const all: ReadResult<unknown>[] = [...entries, ...standings, ...attempts, onCourse];
    if (all.some((r) => r.kind === 'not-found' && r.code === 'event-not-found')) return gone(s);
    // A class-not-found or phase-not-found skips that class or Phase; anything else retries.
    if (all.some((r) => r.kind === 'failed' || r.kind === 'network')) return fail(s, retryAfterMs(all));

    const bodies: HydrationBodies = {
      event: event.body,
      entries: oks(entries),
      standings: oks(standings),
      attempts: oks(attempts),
      onCourse: onCourse.kind === 'ok' ? onCourse.body : null,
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
      return set({ status: 'read', eventId });
    }
    set({ status: 'live', eventId, lastFrameAt: s.lastFrameAt ?? clock.now() });
  }

  return {
    open(eventId) {
      leave();
      store.reset(eventId);
      session = { eventId, shown: false, failures: 0, lastFrameAt: null, retry: null, probe: null, probeTimer: null };
      connect(session);
    },

    close() {
      const eventId = session?.eventId;
      leave();
      if (eventId !== undefined) store.reset(eventId);
      set({ status: 'idle' });
    },

    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
