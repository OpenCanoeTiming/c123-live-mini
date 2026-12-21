import { describe, it, expect } from 'vitest';
import { CZECH } from '../i18n';
import { eventStatusBadge, liveConnection } from './eventHeader';

describe('eventStatusBadge', () => {
  it('maps each event status to a badge with the Czech label kept from before', () => {
    expect(eventStatusBadge('running', false, CZECH)).toEqual({ state: 'live' });
    expect(eventStatusBadge('finished', false, CZECH)).toEqual({ state: 'provisional', label: 'Dokončeno' });
    expect(eventStatusBadge('official', false, CZECH)).toEqual({ state: 'official', label: 'Oficiální výsledky' });
    expect(eventStatusBadge('startlist', false, CZECH)).toEqual({ state: 'unknown', label: 'Startovní listina' });
  });

  it('shows a running event without a live connection as stale', () => {
    expect(eventStatusBadge('running', true, CZECH)).toEqual({ state: 'stale' });
  });

  it('keeps the start-list badge when the connection drops', () => {
    expect(eventStatusBadge('startlist', true, CZECH)).toEqual({ state: 'unknown', label: 'Startovní listina' });
  });

  it('follows a status change delivered live (running → official)', () => {
    expect(eventStatusBadge('running', false, CZECH)?.state).toBe('live');
    expect(eventStatusBadge('official', false, CZECH)?.state).toBe('official');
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
