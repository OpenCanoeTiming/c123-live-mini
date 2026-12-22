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
import { deleteAttempt, deletePhase, replaceScope } from './removals';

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
  /** The event this store holds; every hydration and message tagged with another is dropped. */
  eventId: string | null;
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
  /**
   * The `outcome` objects of the Attempts of the last hydration's read bodies: on live a value
   * from a read is not a receipt (RULINGS R-31; CONTRACTS §2.6). A message gives a new object.
   */
  readOutcomes: WeakSet<object>;
};

export interface EventStore {
  getState(): EventState;
  /** Empties the store and makes `eventId` the event it holds. */
  reset(eventId: string): void;
  /**
   * Replaces the state with the read bodies of `eventId`, then applies the buffered messages in
   * `seq` order. Dropped unless `eventId` is the event the store holds.
   */
  hydrate(eventId: string, bodies: HydrationBodies, buffered?: PublicStreamMessage[]): void;
  /**
   * Applies one stream message of `eventId`; one of another event, or at or below `appliedSeq`,
   * is discarded.
   */
  apply(eventId: string, message: PublicStreamMessage): void;
  /** `apply` for each message in turn, the store's listeners told once at the end. */
  applyAll(eventId: string, messages: PublicStreamMessage[]): void;
  subscribe(listener: () => void): () => void;
}

const EMPTY: EventState = {
  eventId: null,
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
  readOutcomes: new WeakSet(),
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
    case 'attempt.deleted':
      return deleteAttempt(state, m);
    case 'phase.deleted':
      return deletePhase(state, m);
    case 'scope.replaced':
      return replaceScope(state, m);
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

    reset(eventId) {
      set({ ...EMPTY, eventId });
    },

    hydrate(eventId, bodies, buffered = []) {
      if (eventId !== state.eventId) return;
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
      const readOutcomes = new WeakSet<object>();
      for (const a of attempts.values()) readOutcomes.add(a.outcome);
      let next: EventState = {
        eventId,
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
        readOutcomes,
      };
      const ordered = buffered
        .filter((m): m is Exclude<PublicStreamMessage, { type: 'heartbeat' }> => m.type !== 'heartbeat')
        .sort((a, b) => a.seq - b.seq);
      for (const m of ordered) next = step(next, m);
      set(next);
    },

    apply(eventId, message) {
      if (eventId !== state.eventId) return;
      set(step(state, message));
    },

    applyAll(eventId, messages) {
      if (eventId !== state.eventId) return;
      set(messages.reduce(step, state));
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
