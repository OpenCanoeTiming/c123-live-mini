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
  /**
   * The classes and Phases the bodies above were read for. Absent: the bodies are every class and
   * Phase of the event (a fixture, a test), and every message is applied.
   */
  scopes?: ScopeIds;
};

/** The classes whose entries or standings, and the Phases whose Attempts, have been read. */
export type ScopeIds = { entries: string[]; standings: string[]; attempts: string[] };

/**
 * What a page reads on demand after the handshake: one body per class or Phase, `null` for one the
 * service does not know (`class-not-found`, `phase-not-found`): it counts as read and holds nothing.
 */
export type ScopeBodies = {
  entries: { classId: string; body: PublicEntriesResponse | null }[];
  standings: { classId: string; body: PublicStandingsResponse | null }[];
  attempts: { phaseId: string; body: PublicAttemptsResponse | null }[];
  onCourse: PublicOnCourseResponse | null;
};

/** Which entries, standings and Attempts the store holds whole. `complete`: all of them. */
export type Loaded = {
  complete: boolean;
  entries: ReadonlySet<string>;
  standings: ReadonlySet<string>;
  attempts: ReadonlySet<string>;
  /** Classes read whose entries are to be read again: an Entry moved into one arrived part only. */
  reread: ReadonlySet<string>;
};

export function isLoaded(state: Pick<EventState, 'loaded'>, kind: 'entries' | 'standings' | 'attempts', id: string): boolean {
  return state.loaded.complete || state.loaded[kind].has(id);
}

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
  /**
   * What has been read. A message for something not read, which the store does not hold, is not
   * applied: the read that comes later was made after it and reflects it (CONTRACTS §1.6).
   */
  loaded: Loaded;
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
   * Adds what was read on demand: replaces the entries and standings of those classes and the
   * Attempts of those Phases, then applies the messages that arrived while the reads were out,
   * those above the smallest `asOfSeq` of the bodies, in `seq` order (§1.6 step 4). Dropped
   * unless `eventId` is the event the store holds.
   */
  load(eventId: string, bodies: ScopeBodies, arrived: PublicStreamMessage[]): void;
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
  loaded: { complete: true, entries: new Set(), standings: new Set(), attempts: new Set(), reread: new Set() },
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

type StateMessage = Exclude<PublicStreamMessage, { type: 'heartbeat' }>;

/**
 * Whether the store takes a message. What the page has not read is not built from messages: a
 * message for an Attempt, Entry or Standing the store does not hold, of a class or Phase not read,
 * would make a part of one (a message carries only what changed), and the read that comes later was
 * made after it and shows it. What the store holds, and everything of the event itself (Phases,
 * Classes, Courses, the on-course set), is taken as before.
 */
function admits(state: EventState, m: StateMessage): boolean {
  if (state.loaded.complete) return true;
  const { loaded } = state;
  switch (m.type) {
    case 'attempt.updated': {
      const phaseId = m.fields.phaseId;
      return state.attempts.has(m.attemptId) || (phaseId !== undefined && loaded.attempts.has(phaseId));
    }
    case 'entry.updated': {
      const classId = m.fields.classId;
      // One that moves into a class from one not read arrives with what changed only: not a whole Entry, so none is made of it.
      return state.entries.has(m.entryId) || (classId !== undefined && loaded.entries.has(classId) && m.fields.displayName !== undefined);
    }
    case 'standing.updated':
      return state.standings.has(m.standing.standingKey) || loaded.standings.has(m.standing.classId);
    case 'scope.replaced': {
      const classId = state.phases.get(m.scope.phaseId)?.classId;
      // The Attempts held from a Phase not read (a rider on course) are replaced with it, and a page that holds none takes nothing of it.
      return (
        loaded.attempts.has(m.scope.phaseId) ||
        (classId !== undefined && loaded.standings.has(classId)) ||
        [...state.attempts.values()].some((a) => a.phaseId === m.scope.phaseId)
      );
    }
    default:
      return true;
  }
}

/**
 * Applies a message the store admits. An `entry.updated` it does not admit for a class read is an
 * Entry that moved in from a class not read, part of one: the class's entries are marked to be read again.
 */
function take(state: EventState, m: StateMessage): EventState {
  if (admits(state, m)) return reduce(state, m);
  if (m.type === 'entry.updated' && !state.entries.has(m.entryId) && m.fields.classId !== undefined && state.loaded.entries.has(m.fields.classId)) {
    return { ...state, loaded: { ...state.loaded, reread: new Set([...state.loaded.reread, m.fields.classId]) } };
  }
  return state;
}

function reduce(state: EventState, m: StateMessage): EventState {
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
    return { ...take(current, message), appliedSeq: message.seq };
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
        loaded: bodies.scopes
          ? {
              complete: false,
              entries: new Set(bodies.scopes.entries),
              standings: new Set(bodies.scopes.standings),
              attempts: new Set(bodies.scopes.attempts),
              reread: new Set(),
            }
          : { complete: true, entries: new Set(), standings: new Set(), attempts: new Set(), reread: new Set() },
        hydratedSeq,
        appliedSeq: hydratedSeq,
        readOutcomes,
      };
      const ordered = buffered
        .filter((m): m is StateMessage => m.type !== 'heartbeat')
        .sort((a, b) => a.seq - b.seq);
      for (const m of ordered) next = step(next, m);
      set(next);
    },

    load(eventId, bodies, arrived) {
      if (eventId !== state.eventId || state.loaded.complete) return;
      const phases = new Set(bodies.attempts.map((b) => b.phaseId));
      const read = [
        ...bodies.entries.flatMap((b) => (b.body ? [b.body.asOfSeq] : [])),
        ...bodies.standings.flatMap((b) => (b.body ? [b.body.asOfSeq] : [])),
        ...bodies.attempts.flatMap((b) => (b.body ? [b.body.asOfSeq] : [])),
        ...(bodies.onCourse ? [bodies.onCourse.asOfSeq] : []),
      ];
      const floor = Math.min(...read);

      const entries = new Map([...state.entries].filter(([, e]) => !bodies.entries.some((b) => b.classId === e.classId)));
      for (const b of bodies.entries) if (b.body) byKey(b.body.entries, (e) => e.entryId, entries);
      const standings = new Map([...state.standings].filter(([, s]) => !bodies.standings.some((b) => b.classId === s.classId)));
      for (const b of bodies.standings) if (b.body) byKey(b.body.standings, (s) => s.standingKey, standings);
      const attempts = new Map([...state.attempts].filter(([, a]) => !phases.has(a.phaseId)));
      for (const b of bodies.attempts) if (b.body) byKey(b.body.attempts, (a) => a.attemptId, attempts);
      if (bodies.onCourse) byKey(bodies.onCourse.attempts, (a) => a.attemptId, attempts);
      const readOutcomes = state.readOutcomes;
      for (const b of bodies.attempts) for (const a of b.body?.attempts ?? []) readOutcomes.add(a.outcome);
      for (const a of bodies.onCourse?.attempts ?? []) readOutcomes.add(a.outcome);

      let next: EventState = {
        ...state,
        entries,
        standings,
        attempts,
        onCourse: bodies.onCourse
          ? {
              attemptIds: bodies.onCourse.attempts.map((a) => a.attemptId),
              featuredByUpstream: bodies.onCourse.featuredByUpstream,
              asOf: bodies.onCourse.asOf,
            }
          : state.onCourse,
        loaded: {
          complete: false,
          entries: new Set([...state.loaded.entries, ...bodies.entries.map((b) => b.classId)]),
          standings: new Set([...state.loaded.standings, ...bodies.standings.map((b) => b.classId)]),
          attempts: new Set([...state.loaded.attempts, ...phases]),
          reread: new Set([...state.loaded.reread].filter((c) => !bodies.entries.some((b) => b.classId === c))),
        },
      };
      // Every message that arrived while the reads were out, above the smallest `asOfSeq`, in order;
      // the ones for what is held were applied as they came, and apply again to the same state.
      const ordered = arrived
        .filter((m): m is StateMessage => m.type !== 'heartbeat' && m.seq > floor)
        .sort((a, b) => a.seq - b.seq);
      for (const m of ordered) {
        next = take(next, m);
        next = { ...next, appliedSeq: Math.max(next.appliedSeq, m.seq) };
      }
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
