/**
 * @vitest-environment node
 *
 * What the open view needs of the event (view/needs): the open round's class and runs and the
 * classes of whoever is on course; everything else is read when it is opened.
 */
import { describe, expect, it } from 'vitest';
import { createEventStore, type EventState } from '../store/eventStore';
import { attempt, event, EVENT_ID, klass, known, phase, standing } from '../test/builders';
import type { LivePhase, PublicStanding } from '@opencanoetiming/c123-contract';
import { neededScopes, NO_NEEDS, onCourseAttempts, satisfied } from './needs';

type Spec = {
  phases: LivePhase[];
  onCourse?: string[];
  standings?: PublicStanding[];
  /** What the page has read already. */
  read?: { entries?: string[]; standings?: string[]; attempts?: string[] };
};

function stateOf({ phases, onCourse = [], standings = [], read = {} }: Spec): EventState {
  const store = createEventStore();
  store.reset(EVENT_ID);
  const classIds = [...new Set(phases.map((p) => p.classId))];
  const onCourseAttempts = onCourse.map((id) => {
    const [phaseId, bib] = id.split('|') as [string, string];
    return attempt(phaseId, bib, { status: known('on-course') });
  });
  store.hydrate(EVENT_ID, {
    event: { asOfSeq: 1, event: event(), status: 'live', receiving: true, imageUrl: null, classes: classIds.map((c) => klass(c)), phases, courses: [] },
    entries: [],
    standings: standings.length > 0 ? [{ asOfSeq: 1, standings }] : [],
    attempts: [],
    onCourse: { asOfSeq: 1, attempts: onCourseAttempts, featuredByUpstream: null, asOf: '2026-09-19T09:00:00.000Z' },
    scopes: { entries: read.entries ?? [], standings: read.standings ?? [], attempts: read.attempts ?? [] },
  });
  return store.getState();
}

const sorted = (xs: string[]) => [...xs].sort();

describe('the open race named by the address', () => {
  const phases = [phase('m-1', { classId: 'K1M' }), phase('z-1', { classId: 'K1Z', programmeOrder: known(2) }), phase('c-1', { classId: 'C1M', programmeOrder: known(3) })];

  it('needs its class and its run, and no other class', () => {
    const needs = neededScopes(stateOf({ phases }), 'z-1');
    expect(needs).toMatchObject({ deciding: false, onCourse: false, entries: ['K1Z'], standings: ['K1Z'], attempts: ['z-1'] });
  });

  it('needs the first run of a pair too, which the table and the start list draw from', () => {
    const pair = [
      phase('r1', { pair: { role: 'first', siblingPhaseId: 'r2', combination: 'best' } }),
      phase('r2', { pair: { role: 'second', siblingPhaseId: 'r1', combination: 'best' }, programmeOrder: known(2) }),
    ];
    expect(sorted(neededScopes(stateOf({ phases: pair }), 'r2').attempts)).toEqual(['r1', 'r2']);
    // the first run of a linked pair is no round of its own: its address opens the pair
    expect(sorted(neededScopes(stateOf({ phases: pair }), 'r1').attempts)).toEqual(['r1', 'r2']);
  });

  it('needs the entries of the class of whoever is on course, whatever race is open', () => {
    const needs = neededScopes(stateOf({ phases, onCourse: ['c-1|7'] }), 'z-1');
    expect(sorted(needs.entries)).toEqual(['C1M', 'K1Z']);
    expect(needs.standings).toEqual(['K1Z']);
    expect(needs.attempts).toEqual(['z-1']);
  });

  it('asks for the on-course set again when it lists an Attempt the store does not hold', () => {
    const state = stateOf({ phases, onCourse: ['c-1|7'] });
    const store = createEventStore();
    store.reset(EVENT_ID);
    const unheld: EventState = { ...state, onCourse: { ...state.onCourse, attemptIds: ['c-1:7', 'z-1:99'] } };
    expect(neededScopes(unheld, 'z-1').onCourse).toBe(true);
    expect(neededScopes(state, 'z-1').onCourse).toBe(false);
  });
});

describe('no race in the address', () => {
  const phases = [phase('m-1', { classId: 'K1M' }), phase('z-1', { classId: 'K1Z', programmeOrder: known(2) })];

  it('opens the round of the first rider on course, and needs no standing of another class', () => {
    const needs = neededScopes(stateOf({ phases, onCourse: ['z-1|3'] }), null);
    expect(needs).toMatchObject({ deciding: false, entries: ['K1Z'], standings: ['K1Z'], attempts: ['z-1'] });
  });

  it('with nobody on course cannot tell the round before it has the standings of every class', () => {
    const needs = neededScopes(stateOf({ phases }), null);
    expect(needs.deciding).toBe(true);
    expect(sorted(needs.standings)).toEqual(['K1M', 'K1Z']);
    expect(needs.attempts).toEqual([]);
  });

  it('then opens the round whose standing changed last', () => {
    const newer = { ...standing('sz', 'z-1', ['f1']), classId: 'K1Z', asOf: '2026-09-19T11:00:00.000Z' };
    const older = { ...standing('sm', 'm-1', ['e1']), asOf: '2026-09-19T10:00:00.000Z' };
    const state = stateOf({ phases, standings: [older, newer], read: { standings: ['K1M', 'K1Z'] } });
    expect(neededScopes(state, null)).toMatchObject({ deciding: false, entries: ['K1Z'], attempts: ['z-1'] });
  });

  it('does not wait for the standings of a class that has no listed round (Kayak Cross is not listed)', () => {
    const cross = [phase('m-1', { classId: 'K1M' }), phase('x-1', { classId: 'X1', programmeOrder: known(2) })];
    const store = createEventStore();
    store.reset(EVENT_ID);
    store.hydrate(EVENT_ID, {
      event: { asOfSeq: 1, event: event(), status: 'live', receiving: true, imageUrl: null, classes: [klass('K1M'), { ...klass('X1'), discipline: 'cross' }], phases: cross, courses: [] },
      entries: [],
      standings: [],
      attempts: [],
      onCourse: null,
      scopes: { entries: [], standings: [], attempts: [] },
    });
    expect(neededScopes(store.getState(), null).standings).toEqual(['K1M']);
  });

  it('needs nothing before the event is read', () => {
    const store = createEventStore();
    store.reset(EVENT_ID);
    expect(neededScopes(store.getState(), null)).toEqual(NO_NEEDS);
  });
});

describe('what is read', () => {
  const phases = [phase('m-1', { classId: 'K1M' }), phase('z-1', { classId: 'K1Z', programmeOrder: known(2) })];

  it('is satisfied when the class and the run of the open race are read, and not before', () => {
    const none = stateOf({ phases });
    const needs = neededScopes(none, 'z-1');
    expect(satisfied(none, needs)).toBe(false);
    const all = stateOf({ phases, read: { entries: ['K1Z'], standings: ['K1Z'], attempts: ['z-1'] } });
    expect(satisfied(all, neededScopes(all, 'z-1'))).toBe(true);
  });

  it('is never satisfied while the round is undecided', () => {
    const state = stateOf({ phases, read: { entries: ['K1M'], standings: ['K1M'], attempts: ['m-1'] } });
    expect(satisfied(state, neededScopes(state, null))).toBe(false);
  });

  it('lists an on-course rider only once the entries of his class are read, so he is never shown without a name', () => {
    const entriesNotRead = stateOf({ phases, onCourse: ['z-1|3'] });
    expect(onCourseAttempts(entriesNotRead)).toEqual([]);
    const entriesRead = stateOf({ phases, onCourse: ['z-1|3'], read: { entries: ['K1Z'] } });
    expect(onCourseAttempts(entriesRead).map((a) => a.attemptId)).toEqual(['z-1:3']);
  });
});
