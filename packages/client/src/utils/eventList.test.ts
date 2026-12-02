import { describe, it, expect } from 'vitest';
import {
  eventCardState,
  formatEventDate,
  groupEventsByStatus,
  raceCountLabel,
  sectionDescription,
} from './eventList';
import type { EventListItem } from '../services/api';

function makeEvent(eventId: string, status: EventListItem['status']): EventListItem {
  return {
    eventId,
    mainTitle: eventId,
    subTitle: null,
    location: null,
    startDate: null,
    endDate: null,
    discipline: null,
    status,
    imageUrl: null,
  };
}

describe('groupEventsByStatus', () => {
  it('groups running, startlist and finished/official, keeping the server order', () => {
    const groups = groupEventsByStatus([
      makeEvent('a', 'finished'),
      makeEvent('b', 'running'),
      makeEvent('c', 'startlist'),
      makeEvent('d', 'official'),
    ]);
    expect(groups.running.map((e) => e.eventId)).toEqual(['b']);
    expect(groups.upcoming.map((e) => e.eventId)).toEqual(['c']);
    expect(groups.finished.map((e) => e.eventId)).toEqual(['a', 'd']);
  });
});

describe('raceCountLabel', () => {
  it.each([
    [1, '1 závod'],
    [2, '2 závody'],
    [4, '4 závody'],
    [5, '5 závodů'],
    [0, '0 závodů'],
  ])('%i → %s', (n, label) => {
    expect(raceCountLabel(n)).toBe(label);
  });

  it('builds the section count line', () => {
    expect(sectionDescription('upcoming', 3)).toBe('3 závody v nejbližší době');
  });
});

describe('eventCardState', () => {
  it('marks a running event live and labels the others', () => {
    expect(eventCardState('running')).toEqual({ live: true, label: 'probíhá' });
    expect(eventCardState('startlist')).toEqual({ live: false, label: 'startovní listina', variant: 'default' });
    expect(eventCardState('finished')).toEqual({ live: false, label: 'dokončeno', variant: 'info' });
    expect(eventCardState('official')).toEqual({ live: false, label: 'dokončeno', variant: 'info' });
  });
});

describe('formatEventDate', () => {
  it('formats a single day and a range in Czech', () => {
    expect(formatEventDate('2026-05-05', null)).toBe('5. května 2026');
    expect(formatEventDate('2026-05-05', '2026-05-05')).toBe('5. května 2026');
    expect(formatEventDate('2026-05-01', '2026-05-03')).toBe('1. května – 3. května 2026');
  });

  it('falls back to the start date for an invalid end and hides an invalid start', () => {
    expect(formatEventDate('2026-05-05', 'nope')).toBe('5. května 2026');
    expect(formatEventDate(null, '2026-05-05')).toBeNull();
    expect(formatEventDate('nope', null)).toBeNull();
  });
});
