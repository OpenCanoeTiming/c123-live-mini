/**
 * The instant a running value arrived. The transport notes it when the message comes in, and the
 * receipt book (view/runningTime) reads it when the value reaches the page, however long the page
 * held the message (a step, a hidden tab's half second, a read that was out): the running time
 * ticks from the receipt, never from the moment it was applied.
 */
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';

const arrivals = new WeakMap<object, number>();

/** Notes `at` for the `outcome` of every Attempt a message carries: one update, or a replaced scope. */
export function noteArrival(message: PublicStreamMessage, at: number): void {
  const note = (outcome: unknown) => {
    if (typeof outcome === 'object' && outcome !== null) arrivals.set(outcome, at);
  };
  if (message.type === 'attempt.updated') note((message.fields as { outcome?: unknown }).outcome);
  else if (message.type === 'scope.replaced') for (const a of message.attempts) note(a.outcome);
}

/** The instant the message that carried `outcome` arrived; `undefined` = not from a message. */
export function arrivalOf(outcome: object): number | undefined {
  return arrivals.get(outcome);
}
