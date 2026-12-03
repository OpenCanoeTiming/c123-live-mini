/**
 * Canoe123 race status → the closed set of CONTRACTS §3.1 `Phase.status`.
 *
 * Interim on today's data layer: the contract has the server collapse the
 * status, never a client. Until the M5 contract delivers `Phase.status`, the
 * client reads the raw value through this one table; M5 deletes it and reads
 * the delivered value instead.
 */

export type PhaseStatus =
  | 'scheduled'
  | 'running'
  | 'paused'
  | 'unofficial'
  | 'official'
  | 'revised'
  | 'protested'
  | 'postponed'
  | 'cancelled'
  | 'other';

const PHASE_STATUS: Record<number, PhaseStatus> = {
  0: 'scheduled',
  1: 'scheduled',
  2: 'paused',
  3: 'running',
  4: 'unofficial',
  5: 'official',
  6: 'revised',
  7: 'cancelled',
  8: 'scheduled',
  9: 'unofficial',
  10: 'protested',
  11: 'paused',
  12: 'scheduled',
  13: 'postponed',
};

/** `null` without a status; `other` for a value outside the 14. */
export function phaseStatus(raceStatus: number | null | undefined): PhaseStatus | null {
  if (raceStatus == null) return null;
  return PHASE_STATUS[raceStatus] ?? 'other';
}
