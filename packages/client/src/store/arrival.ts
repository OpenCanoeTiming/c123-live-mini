/**
 * The instant a running value arrived. The transport notes it when the message comes in, and the
 * receipt book (view/runningTime) reads it when the value reaches the page, however long the page
 * held the message (a step, a hidden tab's half second, a read that was out): the running time
 * ticks from the receipt, never from the moment it was applied.
 */
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';

const arrivals = new WeakMap<object, number>();

/** Notes `at` for the `outcome` a message carries, if it carries one. */
export function noteArrival(message: PublicStreamMessage, at: number): void {
  if (message.type !== 'attempt.updated') return;
  const outcome = (message.fields as { outcome?: unknown }).outcome;
  if (typeof outcome === 'object' && outcome !== null) arrivals.set(outcome, at);
}

/** The instant the message that carried `outcome` arrived; `undefined` = not from a message. */
export function arrivalOf(outcome: object): number | undefined {
  return arrivals.get(outcome);
}
