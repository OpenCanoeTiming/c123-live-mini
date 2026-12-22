/**
 * Event header mapping (the seam between the data and the header): event data and connection state → the
 * props of the DS EventHeader, StatusBadge and DataAge. The component that draws
 * them stays presentational.
 */
import type { DataAgeConnection, StatusBadgeState } from '@czechcanoe/rvp-design-system';
import type { I18n } from '../i18n';
import type { ConnectionStateView, EventStatusView } from '../view/types';

export interface EventStatusBadge {
  state: StatusBadgeState;
  /** Label in the language of the page; omitted = the DS default for the state ("Live", "Zastaveno"). */
  label?: string;
}

/**
 * Header badge of the event status. `stale` (no live connection) turns a running
 * event into "Zastaveno"; the other states keep their badge.
 */
export function eventStatusBadge(status: EventStatusView, stale: boolean, { t }: I18n): EventStatusBadge | null {
  if (stale && status === 'running') return { state: 'stale' };
  switch (status) {
    case 'running':
      return { state: 'live' };
    case 'finished':
      // Finished, not yet official; the label of the old badge is kept.
      return { state: 'provisional', label: t('eventStatus.finished') };
    case 'official':
      return { state: 'official', label: t('eventStatus.official') };
    case 'startlist':
      // The DS has no neutral "start list" state; `unknown` with a label is the nearest.
      return { state: 'unknown', label: t('eventStatus.startlist') };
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
export function liveConnection(state: ConnectionStateView, hasConnected: boolean): LiveConnection {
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

