import {
  OnCoursePanel as DsOnCoursePanel,
  type OnCourseRiderData,
} from '@czechcanoe/rvp-design-system';
import type { OnCourseRiderView } from '../view/types';
import { RUNNING_STALE_AFTER_MS } from '../view/livePolicy';

interface OnCoursePanelProps {
  riders: OnCourseRiderView[];
  /** Race of the riders, e.g. "K1 men · 2nd run". */
  phaseLabel?: string;
  isOpen: boolean;
  onToggle: () => void;
  /**
   * `clock.now()` of the last frame at the last change of the connection's state (not of every
   * frame): what a rider without a receipt of its own and the stale header start from.
   */
  receivedAt: number | null;
  /** No live data: the riders stay, the header says since when. */
  stale?: boolean;
}

/**
 * A rider of the view as the DS draws it: on the water the time and the total tick from
 * the receipt and freeze `RUNNING_STALE_AFTER_MS` after it (livePolicy); after the finish they stand until the result arrives. The total and the
 * live rank are passed as delivered ("time +pen = total" and "#N").
 */
function toRiderData(rider: OnCourseRiderView, receivedAt: number | null): OnCourseRiderData {
  const base = {
    riderKey: rider.key,
    bib: rider.bib,
    name: rider.name,
    categoryTag: rider.mark ?? rider.tag,
    secondary: rider.club,
    gates: rider.gates,
    rank: rider.rank,
    total: rider.total ?? undefined,
    featured: rider.featured,
  };
  // The rider's own receipt of its running value when the view carries one.
  const received = rider.receivedAt !== undefined ? rider.receivedAt : receivedAt;
  if (rider.running) {
    // A value from a read is frozen and stale from the first frame (RULINGS R-31).
    const fromRead = rider.receivedAt === null && rider.shown !== undefined;
    const time =
      rider.time === null
        ? undefined
        : fromRead && receivedAt !== null
          ? { elapsedSeconds: rider.time, receivedAt, staleAfterSeconds: 0, showAge: false }
          : received !== null
            ? { elapsedSeconds: rider.time, receivedAt: received, staleAfterSeconds: RUNNING_STALE_AFTER_MS / 1000 }
            : undefined;
    return {
      ...base,
      status: 'running',
      time,
      penalty: rider.penalty,
    };
  }
  return { ...base, status: 'finished-pending', finish: { time: rider.time, penalty: rider.penalty } };
}

/** Athletes on the water, event-wide, between the navigation and the results (DS OnCoursePanel). */
export function OnCoursePanel({ riders, phaseLabel, isOpen, onToggle, receivedAt, stale = false }: OnCoursePanelProps) {
  return (
    <DsOnCoursePanel
      riders={riders.map((r) => toRiderData(r, receivedAt))}
      phaseLabel={phaseLabel}
      collapsed={!isOpen}
      onCollapsedChange={onToggle}
      stale={stale}
      receivedAt={receivedAt}
    />
  );
}
