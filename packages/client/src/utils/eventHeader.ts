/**
 * Event header mapping (the M5 seam): event data and connection state → the
 * props of the DS EventHeader, StatusBadge and DataAge. The component that draws
 * them stays presentational; M5 rewrites this file against CONTRACTS §8.
 */
import type { DataAgeConnection, StatusBadgeState } from '@czechcanoe/rvp-design-system';
import type { EventDetail } from '../services/api';
import type { ConnectionState } from '../hooks/useEventWebSocket';
import { formatEventDate } from './eventList';

export interface EventStatusBadge {
  state: StatusBadgeState;
  /** Czech label; omitted = the DS default for the state ("Live", "Zastaveno"). */
  label?: string;
}

/**
 * Header badge of the event status. `stale` (no live connection) turns a running
 * event into "Zastaveno"; the other states keep their badge.
 */
export function eventStatusBadge(status: EventDetail['status'], stale: boolean): EventStatusBadge | null {
  if (stale && status === 'running') return { state: 'stale' };
  switch (status) {
    case 'running':
      return { state: 'live' };
    case 'finished':
      // Finished, not yet official; the label of the old badge is kept.
      return { state: 'provisional', label: 'Dokončeno' };
    case 'official':
      return { state: 'official', label: 'Oficiální výsledky' };
    case 'startlist':
      // The DS has no neutral "start list" state; `unknown` with a label is the nearest.
      return { state: 'unknown', label: 'Startovní listina' };
    default:
      return null;
  }
}

export interface LiveConnection {
  /** DataAge connection dot; undefined = no dot (first connect still running). */
  connection?: DataAgeConnection;
  /** No live data is arriving: the running badge turns stale. */
  stale: boolean;
}

/**
 * Socket state → DataAge connection and staleness.
 *
 * The socket hook starts as `disconnected` and passes `connecting` on every
 * load and wake-up; neither may flash "Zastaveno" or an offline dot, so both
 * show the normal badge without a dot until the socket has opened once
 * (`hasConnected`). A drop after that is `reconnecting`, a close is `offline`.
 */
export function liveConnection(state: ConnectionState, hasConnected: boolean): LiveConnection {
  switch (state) {
    case 'connected':
      return { connection: 'ok', stale: false };
    case 'reconnecting':
      return { connection: 'reconnecting', stale: true };
    case 'disconnected':
      return hasConnected ? { connection: 'offline', stale: true } : { connection: undefined, stale: false };
    case 'connecting':
    default:
      return { connection: undefined, stale: false };
  }
}

/**
 * Subtitle line: subtitle · place · discipline · dates, empty parts dropped.
 * The facility is left out on purpose (it repeats the place, #100).
 */
export function eventSubtitle(event: EventDetail): string | undefined {
  const parts = [
    event.subTitle,
    event.location,
    event.discipline,
    formatEventDate(event.startDate, event.endDate),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/**
 * Initials for the logo fallback: the first letters of the first two words,
 * or the first two characters of a one-word title. Passed to Avatar explicitly,
 * because the DS derivation takes the first and the last word.
 */
export function eventInitials(title: string): string {
  const words = title.trim().split(/\s+/);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return title.trim().slice(0, 2).toUpperCase();
}
