/**
 * @vitest-environment node
 *
 * The store of a page that reads a class or a Phase when it is opened: what a message does to
 * something not read, and how a read made on demand is merged with the messages that arrived
 * while it was out (CONTRACTS §1.6 steps 2 and 4).
 */
import { describe, expect, it } from 'vitest';
import type { Attempt, PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { createEventStore, type EventStore, type HydrationBodies, type ScopeBodies } from './eventStore';
import { attempt, entry, event, EVENT_ID, klass, known, phase, standing } from '../test/builders';

const attemptMessage = (seq: number, attemptId: string, fields: Partial<Attempt>): PublicStreamMessage =>
  ({ type: 'attempt.updated', seq, attemptId, fields }) as PublicStreamMessage;

const finished = (seconds: number): Pick<Attempt, 'outcome'> => ({ outcome: known({ kind: 'duration', runSeconds: seconds, penaltySeconds: 0, totalSeconds: seconds }) });

/** An event of two classes with one Phase each; the page has read the event and a rider on course of K1M. */
function held(): EventStore {
  const store = createEventStore();
  store.reset(EVENT_ID);
  const onCourse = attempt('m-1', '1', { status: known('on-course') });
  const bodies: HydrationBodies = {
    event: {
      asOfSeq: 100,
      event: event(),
      status: 'live',
      receiving: true,
      imageUrl: null,
      classes: [klass('K1M'), klass('K1Z')],
      phases: [phase('m-1'), phase('z-1', { classId: 'K1Z' })],
      courses: [],
    },
    entries: [],
    standings: [],
    attempts: [],
    onCourse: { asOfSeq: 100, attempts: [onCourse], featuredByUpstream: null, asOf: '2026-09-19T09:00:00.000Z' },
    scopes: { entries: [], standings: [], attempts: [] },
  };
  store.hydrate(EVENT_ID, bodies);
  return store;
}

const zBodies = (asOfSeq: number, ...attempts: Attempt[]): ScopeBodies => ({
  entries: [{ classId: 'K1Z', body: { asOfSeq, entries: [entry('f1', { classId: 'K1Z' })] } }],
  standings: [{ classId: 'K1Z', body: { asOfSeq, standings: [{ ...standing('sz', 'z-1', ['f1']), classId: 'K1Z' }] } }],
  attempts: [{ phaseId: 'z-1', body: { asOfSeq, attempts } }],
  onCourse: null,
});

describe('a message for something not read', () => {
  it('makes no Attempt, Entry or Standing of it, since a message carries only what changed', () => {
    const store = held();
    store.apply(EVENT_ID, attemptMessage(101, 'z-1:1', finished(80)));
    store.apply(EVENT_ID, { type: 'entry.updated', seq: 102, entryId: 'f1', fields: { club: known('Zlín') } } as PublicStreamMessage);
    store.apply(EVENT_ID, { type: 'standing.updated', seq: 103, standing: { ...standing('sz', 'z-1', ['f1']), classId: 'K1Z' } });
    const s = store.getState();
    expect(s.attempts.has('z-1:1')).toBe(false);
    expect(s.entries.size).toBe(0);
    expect(s.standings.size).toBe(0);
  });

  it('is taken for an Attempt the store holds because it is on course, though its Phase is not read', () => {
    const store = held();
    store.apply(EVENT_ID, attemptMessage(101, 'm-1:1', finished(80)));
    expect(store.getState().attempts.get('m-1:1')?.outcome).toEqual(finished(80).outcome);
  });

  it('is taken when it is about the event itself: a Phase, a Class, the on-course set', () => {
    const store = held();
    store.apply(EVENT_ID, { type: 'phase.updated', seq: 101, phaseId: 'z-2', fields: { ...phase('z-2', { classId: 'K1Z' }) } } as PublicStreamMessage);
    store.apply(EVENT_ID, { type: 'oncourse.updated', seq: 102, attemptIds: ['m-1:1', 'z-1:4'], featuredByUpstream: null, asOf: '2026-09-19T09:00:05.000Z' });
    expect(store.getState().phases.has('z-2')).toBe(true);
    expect(store.getState().onCourse.attemptIds).toEqual(['m-1:1', 'z-1:4']);
  });

  it('is taken for a new Attempt of a Phase that is read, whole as the first message of it is', () => {
    const store = held();
    store.load(EVENT_ID, zBodies(110), []);
    store.apply(EVENT_ID, attemptMessage(111, 'z-1:9', attempt('z-1', '9')));
    expect(store.getState().attempts.has('z-1:9')).toBe(true);
  });
});

describe('what is read on demand', () => {
  it('replaces the entries, standings and Attempts of what was read and marks them read', () => {
    const store = held();
    store.load(EVENT_ID, zBodies(110, attempt('z-1', 'f1')), []);
    const s = store.getState();
    expect([...s.entries.keys()]).toEqual(['f1']);
    expect([...s.standings.keys()]).toEqual(['sz']);
    expect([...s.attempts.keys()].sort()).toEqual(['m-1:1', 'z-1:f1']);
    expect(s.loaded.entries.has('K1Z') && s.loaded.standings.has('K1Z') && s.loaded.attempts.has('z-1')).toBe(true);
  });

  it('takes a class the service does not know as read, holding nothing', () => {
    const store = held();
    store.load(EVENT_ID, { entries: [{ classId: 'K1Z', body: null }], standings: [{ classId: 'K1Z', body: null }], attempts: [{ phaseId: 'z-1', body: null }], onCourse: null }, []);
    expect(store.getState().loaded.entries.has('K1Z')).toBe(true);
    expect(store.getState().entries.size).toBe(0);
  });

  it('applies the messages that arrived meanwhile above the smallest asOfSeq, in seq order, and drops those at or below it', () => {
    const store = held();
    const z1 = attempt('z-1', '1');
    store.load(
      EVENT_ID,
      zBodies(120, z1),
      [
        attemptMessage(131, 'z-1:1', finished(79)),
        attemptMessage(110, 'z-1:1', finished(99)), // before the answer was made: already in it
        attemptMessage(125, 'z-1:1', finished(77)),
      ],
    );
    expect(store.getState().attempts.get('z-1:1')?.outcome).toEqual(finished(79).outcome);
    expect(store.getState().appliedSeq).toBe(131);
  });

  it('does not make half an Attempt of a message for a Phase another read is still fetching', () => {
    const store = held();
    store.load(EVENT_ID, zBodies(120), [attemptMessage(125, 'y-1:1', finished(77))]);
    expect(store.getState().attempts.has('y-1:1')).toBe(false);
  });

  it('is dropped for an event the store no longer holds', () => {
    const store = held();
    store.reset('evt_other');
    store.load(EVENT_ID, zBodies(110), []);
    expect(store.getState().entries.size).toBe(0);
  });

  it('marks the running values it reads as read, not received (RULINGS R-31)', () => {
    const store = held();
    const running = attempt('z-1', '2', { status: known('on-course'), outcome: known({ kind: 'running', elapsedSeconds: 12, penaltySeconds: 0 }) });
    store.load(EVENT_ID, zBodies(120, running), []);
    expect(store.getState().readOutcomes.has(store.getState().attempts.get('z-1:2')!.outcome)).toBe(true);
  });
});

describe('a scope replacement and a moved entry', () => {
  it('reaches the Attempts the store holds from a Phase that is not read, a rider on course for one', () => {
    const store = held();
    const replaced = { ...attempt('m-1', '1', { status: known('finished') }), ...finished(70) };
    store.apply(EVENT_ID, { type: 'scope.replaced', seq: 101, scope: { kind: 'phase', phaseId: 'm-1' }, attempts: [replaced], standings: [] });
    expect(store.getState().attempts.get('m-1:1')?.status).toEqual(known('finished'));
  });

  it('makes nothing of a Phase it holds nothing of and has not read', () => {
    const store = held();
    store.apply(EVENT_ID, { type: 'scope.replaced', seq: 101, scope: { kind: 'phase', phaseId: 'z-1' }, attempts: [attempt('z-1', '5')], standings: [] });
    expect(store.getState().attempts.has('z-1:5')).toBe(false);
  });

  it('does not make half an Entry of one that moved into a class that is read from one that is not', () => {
    const store = held();
    store.load(EVENT_ID, zBodies(110), []);
    store.apply(EVENT_ID, { type: 'entry.updated', seq: 111, entryId: 'g9', fields: { classId: 'K1Z' } } as PublicStreamMessage);
    expect(store.getState().entries.has('g9')).toBe(false);
    // The class's entries are read again, so the moved Entry comes whole.
    expect(store.getState().loaded.reread.has('K1Z')).toBe(true);
    store.apply(EVENT_ID, { type: 'entry.updated', seq: 112, entryId: 'g8', fields: entry('g8', { classId: 'K1Z' }) } as PublicStreamMessage);
    expect(store.getState().entries.has('g8')).toBe(true);
  });
});

