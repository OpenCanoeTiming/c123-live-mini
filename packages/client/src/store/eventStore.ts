/**
 * The client store of one event: what the public reads and the stream deliver
 * (CONTRACTS §8.4), applied per the handshake of §1.6.
 *
 * Each state is a new object; an unchanged state keeps its identity, so a view
 * can compare by reference.
 */
import type {
  Attempt,
  Class,
  Course,
  Event,
  LivePhase,
  PublicAttemptsResponse,
  PublicEntriesResponse,
  PublicEntry,
  PublicEventResponse,
  PublicOnCourseResponse,
  PublicStanding,
  PublicStandingsResponse,
  PublicStreamMessage,
  Timestamp,
} from '@opencanoetiming/c123-contract';

/** The §8.4 read bodies of one event, each with its own `asOfSeq`. */
export type HydrationBodies = {
  event: PublicEventResponse;
  entries: PublicEntriesResponse[];
  standings: PublicStandingsResponse[];
  attempts: PublicAttemptsResponse[];
  onCourse: PublicOnCourseResponse | null;
};

export type OnCourse = { attemptIds: string[]; featuredByUpstream: string | null; asOf: Timestamp | null };

export type EventState = {
  event: Event | null;
  classes: ReadonlyMap<string, Class>;
  phases: ReadonlyMap<string, LivePhase>;
  courses: ReadonlyMap<string, Course>;
  entries: ReadonlyMap<string, PublicEntry>;
  /** Keyed by `attemptId`; an Attempt whose Phase is not held yet is kept. */
  attempts: ReadonlyMap<string, Attempt>;
  /** Keyed by `standingKey`. */
  standings: ReadonlyMap<string, PublicStanding>;
  onCourse: OnCourse;
  /** The smallest `asOfSeq` of the hydration bodies. */
  hydratedSeq: number;
  /** The highest `seq` incorporated: hydration, then every message applied. */
  appliedSeq: number;
};

export interface EventStore {
  getState(): EventState;
  /** Replaces the state with the read bodies, then applies the buffered messages in `seq` order. */
  hydrate(bodies: HydrationBodies, buffered?: PublicStreamMessage[]): void;
  /** Applies one stream message; one at or below `appliedSeq` is discarded. */
  apply(message: PublicStreamMessage): void;
  subscribe(listener: () => void): () => void;
}

const EMPTY: EventState = {
  event: null,
  classes: new Map(),
  phases: new Map(),
  courses: new Map(),
  entries: new Map(),
  attempts: new Map(),
  standings: new Map(),
  onCourse: { attemptIds: [], featuredByUpstream: null, asOf: null },
  hydratedSeq: 0,
  appliedSeq: 0,
};

function byKey<T>(items: Iterable<T>, key: (item: T) => string, into = new Map<string, T>()): Map<string, T> {
  for (const item of items) into.set(key(item), item);
  return into;
}

function with_<T>(map: ReadonlyMap<string, T>, id: string, value: T): Map<string, T> {
  return new Map(map).set(id, value);
}

/** A per-field delta: every field present replaces the held one, an omitted field is untouched. */
function merged<T extends object>(held: T | undefined, id: Partial<T>, fields: Partial<T>): T {
  return { ...(held ?? {}), ...fields, ...id } as T;
}

function reduce(state: EventState, m: Exclude<PublicStreamMessage, { type: 'heartbeat' }>): EventState {
  switch (m.type) {
    case 'attempt.updated':
      return {
        ...state,
        attempts: with_(state.attempts, m.attemptId,
          merged<Attempt>(state.attempts.get(m.attemptId), { attemptId: m.attemptId }, m.fields)),
      };
    case 'phase.updated':
      return {
        ...state,
        phases: with_(state.phases, m.phaseId,
          merged<LivePhase>(state.phases.get(m.phaseId), { phaseId: m.phaseId }, m.fields)),
      };
    case 'entry.updated':
      return {
        ...state,
        entries: with_(state.entries, m.entryId,
          merged<PublicEntry>(state.entries.get(m.entryId), { entryId: m.entryId }, m.fields)),
      };
    case 'class.updated':
      return {
        ...state,
        classes: with_(state.classes, m.classId,
          merged<Class>(state.classes.get(m.classId), { classId: m.classId }, m.fields)),
      };
    case 'course.updated':
      return { ...state, courses: with_(state.courses, m.course.courseId, m.course) };
    case 'standing.updated':
      return { ...state, standings: with_(state.standings, m.standing.standingKey, m.standing) };
    case 'oncourse.updated':
      return {
        ...state,
        onCourse: { attemptIds: [...m.attemptIds], featuredByUpstream: m.featuredByUpstream, asOf: m.asOf },
      };
    default:
      // attempt.deleted, phase.deleted and scope.replaced are applied by #286.
      return state;
  }
}

export function createEventStore(): EventStore {
  let state = EMPTY;
  const listeners = new Set<() => void>();

  function set(next: EventState) {
    if (next === state) return;
    state = next;
    for (const l of listeners) l();
  }

  function step(current: EventState, message: PublicStreamMessage): EventState {
    if (message.type === 'heartbeat' || message.seq <= current.appliedSeq) return current;
    return { ...reduce(current, message), appliedSeq: message.seq };
  }

  return {
    getState: () => state,

    hydrate(bodies, buffered = []) {
      const hydratedSeq = Math.min(
        bodies.event.asOfSeq,
        ...bodies.entries.map((b) => b.asOfSeq),
        ...bodies.standings.map((b) => b.asOfSeq),
        ...bodies.attempts.map((b) => b.asOfSeq),
        ...(bodies.onCourse ? [bodies.onCourse.asOfSeq] : []),
      );
      const attempts = new Map<string, Attempt>();
      for (const b of bodies.attempts) byKey(b.attempts, (a) => a.attemptId, attempts);
      if (bodies.onCourse) byKey(bodies.onCourse.attempts, (a) => a.attemptId, attempts);
      let next: EventState = {
        event: bodies.event.event,
        classes: byKey(bodies.event.classes, (c) => c.classId),
        phases: byKey(bodies.event.phases, (p) => p.phaseId),
        courses: byKey(bodies.event.courses, (c) => c.courseId),
        entries: byKey(bodies.entries.flatMap((b) => b.entries), (e) => e.entryId),
        attempts,
        standings: byKey(bodies.standings.flatMap((b) => b.standings), (s) => s.standingKey),
        onCourse: bodies.onCourse
          ? {
              attemptIds: bodies.onCourse.attempts.map((a) => a.attemptId),
              featuredByUpstream: bodies.onCourse.featuredByUpstream,
              asOf: bodies.onCourse.asOf,
            }
          : EMPTY.onCourse,
        hydratedSeq,
        appliedSeq: hydratedSeq,
      };
      const ordered = buffered
        .filter((m): m is Exclude<PublicStreamMessage, { type: 'heartbeat' }> => m.type !== 'heartbeat')
        .sort((a, b) => a.seq - b.seq);
      for (const m of ordered) next = step(next, m);
      state = EMPTY;
      set(next);
    },

    apply(message) {
      set(step(state, message));
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
