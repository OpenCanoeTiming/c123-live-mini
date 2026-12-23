/**
 * The running time of an athlete on course (CO L62-L65; CONTRACTS §2.6):
 * the client's own receipt of each `running` value, and the time shown at a
 * moment of the injected Clock. It ticks from the last value, snaps to every
 * new one, stops the instant `status` leaves `on-course`, and stops
 * `RUNNING_STALE_AFTER_MS` after the receipt, frozen at that value and shown
 * as stale with its age from receipt. On live a read is not a receipt
 * (RULINGS R-31; CONTRACTS §2.6): a value from the hydration or a re-read is
 * frozen and stale from the start, without an age; only a value from a stream
 * message ticks. `observedAt` is never read here.
 */
import type { Clock } from '@czechcanoe/rvp-design-system';
import type { Attempt } from '@opencanoetiming/c123-contract';
import type { EventState } from '../store/eventStore';
import { arrivalOf } from '../store/arrival';
import { RUNNING_STALE_AFTER_MS } from './livePolicy';

export type RunningReceipt = {
  elapsedSeconds: number;
  penaltySeconds: number;
  /** `clock.now()` when the client received the value in a stream message; `null` = from a read. */
  receivedAt: number | null;
};

/** By `attemptId`, every Attempt whose outcome is a `running` value. */
export type RunningReceipts = ReadonlyMap<string, RunningReceipt>;

export type ReceiptBook = {
  /** Stamps every `running` value new in `state` with `clock.now()`; the same state twice changes nothing. */
  observe(state: EventState): RunningReceipts;
  receipts(): RunningReceipts;
};

/**
 * Each applied message gives the Attempt it carries a new `outcome` object
 * when the message has one, so a new object is a newly received value, even
 * an equal one.
 */
export function createReceiptBook(clock: Pick<Clock, 'now'>): ReceiptBook {
  let seen: EventState | null = null;
  let held = new Map<string, RunningReceipt & { outcome: Attempt['outcome'] }>();

  return {
    observe(state) {
      if (state === seen) return held;
      seen = state;
      const next = new Map<string, RunningReceipt & { outcome: Attempt['outcome'] }>();
      for (const a of state.attempts.values()) {
        if (a.outcome.state !== 'known' || a.outcome.value.kind !== 'running') continue;
        const before = held.get(a.attemptId);
        if (before && before.outcome === a.outcome) {
          next.set(a.attemptId, before);
          continue;
        }
        const { elapsedSeconds, penaltySeconds } = a.outcome.value;
        const receivedAt = state.readOutcomes.has(a.outcome) ? null : (arrivalOf(a.outcome) ?? clock.now());
        next.set(a.attemptId, { elapsedSeconds, penaltySeconds, receivedAt, outcome: a.outcome });
      }
      // The same receipts are the same map, so what is built from them is not built again.
      if (next.size !== held.size || [...next].some(([id, r]) => held.get(id) !== r)) held = next;
      return held;
    },
    receipts: () => held,
  };
}

export type ShownRunning = {
  /** The seconds shown at `now`. */
  seconds: number;
  ticking: boolean;
  stale: boolean;
  /** Milliseconds since the receipt, on the client's Clock; `null` for a value from a read. */
  ageMs: number | null;
};

/** The running time shown at `now`; `onCourse` = the Attempt's `status` is `on-course`. */
export function shownRunning(receipt: RunningReceipt, onCourse: boolean, now: number): ShownRunning {
  if (receipt.receivedAt === null) return { seconds: receipt.elapsedSeconds, ticking: false, stale: true, ageMs: null };
  const ageMs = now - receipt.receivedAt;
  const stale = ageMs >= RUNNING_STALE_AFTER_MS;
  const ticking = onCourse && !stale;
  return { seconds: ticking ? receipt.elapsedSeconds + ageMs / 1000 : receipt.elapsedSeconds, ticking, stale, ageMs };
}
