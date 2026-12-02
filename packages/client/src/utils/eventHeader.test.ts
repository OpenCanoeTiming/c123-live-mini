import { describe, it, expect } from 'vitest';
import {
  eventInitials,
  eventStatusBadge,
  eventSubtitle,
  liveConnection,
} from './eventHeader';
import type { EventDetail } from '../services/api';

function makeEvent(overrides: Partial<EventDetail> = {}): EventDetail {
  return {
    eventId: 'e1',
    mainTitle: 'Jarní slalom',
    subTitle: null,
    location: null,
    facility: null,
    startDate: null,
    endDate: null,
    discipline: null,
    status: 'running',
    imageUrl: null,
    ...overrides,
  };
}

describe('eventStatusBadge', () => {
  it('maps each event status to a badge with the Czech label kept from before', () => {
    expect(eventStatusBadge('running', false)).toEqual({ state: 'live' });
    expect(eventStatusBadge('finished', false)).toEqual({ state: 'provisional', label: 'Dokončeno' });
    expect(eventStatusBadge('official', false)).toEqual({ state: 'official', label: 'Oficiální výsledky' });
    expect(eventStatusBadge('startlist', false)).toEqual({ state: 'unknown', label: 'Startovní listina' });
  });

  it('shows a running event without a live connection as stale', () => {
    expect(eventStatusBadge('running', true)).toEqual({ state: 'stale' });
  });

  it('keeps the start-list badge when the connection drops', () => {
    expect(eventStatusBadge('startlist', true)).toEqual({ state: 'unknown', label: 'Startovní listina' });
  });

  it('follows a status change delivered live (running → official)', () => {
    expect(eventStatusBadge('running', false)?.state).toBe('live');
    expect(eventStatusBadge('official', false)?.state).toBe('official');
  });
});

describe('liveConnection', () => {
  it('maps an open socket to ok, not stale', () => {
    expect(liveConnection('connected', true)).toEqual({ connection: 'ok', stale: false });
  });

  it('shows no connection dot and no stale badge while the first connect runs', () => {
    expect(liveConnection('connecting', false)).toEqual({ connection: undefined, stale: false });
  });

  it('treats the initial disconnected state before the first open as connecting', () => {
    expect(liveConnection('disconnected', false)).toEqual({ connection: undefined, stale: false });
  });

  it('marks a dropped socket as reconnecting and stale', () => {
    expect(liveConnection('reconnecting', true)).toEqual({ connection: 'reconnecting', stale: true });
  });

  it('marks a disconnect after a connection as offline and stale', () => {
    expect(liveConnection('disconnected', true)).toEqual({ connection: 'offline', stale: true });
  });
});

describe('eventSubtitle', () => {
  it('joins subtitle, place, discipline and dates with a middle dot, dropping empty parts', () => {
    expect(
      eventSubtitle(
        makeEvent({
          subTitle: 'Český pohár',
          location: 'Praha Troja',
          discipline: 'Slalom',
          startDate: '2026-04-18',
          endDate: '2026-04-19',
        })
      )
    ).toBe('Český pohár · Praha Troja · Slalom · 18. dubna – 19. dubna 2026');
  });

  it('leaves out the facility (#100)', () => {
    expect(eventSubtitle(makeEvent({ location: 'Troja', facility: 'Kanál' }))).toBe('Troja');
  });

  it('returns undefined when nothing is known', () => {
    expect(eventSubtitle(makeEvent())).toBeUndefined();
  });
});

describe('eventInitials', () => {
  it('takes the first letters of the first two words', () => {
    expect(eventInitials('Jarní slalom Troja')).toBe('JS');
  });

  it('takes the first two characters of a one-word title', () => {
    expect(eventInitials('olympic')).toBe('OL');
  });
});
