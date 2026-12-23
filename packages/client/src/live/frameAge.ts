import type { Clock, ClockHandle } from '@czechcanoe/rvp-design-system';
import type { FrameAgeSource } from '../components/FrameAge';
import type { Transport } from '../transport/handshake';
import { frameTimeOf } from '../view/selectEventView';
import { FRAME_AGE_STEP_MS } from '../view/livePolicy';

/**
 * The frame time of the transport. What it reads is always the last frame's; what is throttled is
 * the telling: the data ages are told of a change at most every `FRAME_AGE_STEP_MS`, and a burst
 * that ends inside a step is told of at the end of that step, so the age is never computed from an
 * older frame than the last one for longer than that. A connection that gains, loses or ends its
 * frame time (not opened, read once, stale) is told at once. A listener is on the transport, and a
 * timer on the Clock, only while something listens.
 */
export function createFrameAgeSource(transport: Pick<Transport, 'getState' | 'subscribe'>, clock: Pick<Clock, 'now' | 'setTimeout' | 'clearTimeout'>): FrameAgeSource {
  const listeners = new Set<() => void>();
  let off: (() => void) | null = null;
  let pending: ClockHandle | null = null;
  let toldAt = Number.NEGATIVE_INFINITY;
  let toldStatus = '';

  const tell = () => {
    if (pending !== null) clock.clearTimeout(pending);
    pending = null;
    toldAt = clock.now();
    for (const l of [...listeners]) l();
  };
  const changed = () => {
    const status = transport.getState().status;
    const sameKind = status === toldStatus;
    toldStatus = status;
    const since = clock.now() - toldAt;
    if (!sameKind || status !== 'live' || since >= FRAME_AGE_STEP_MS) tell();
    else if (pending === null) {
      pending = clock.setTimeout(() => {
        pending = null;
        tell();
      }, FRAME_AGE_STEP_MS - since);
    }
  };

  return {
    get: () => frameTimeOf(transport.getState()),
    subscribe(listener) {
      listeners.add(listener);
      if (off === null) {
        toldStatus = transport.getState().status;
        off = transport.subscribe(changed);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && off !== null) {
          off();
          off = null;
          if (pending !== null) clock.clearTimeout(pending);
          pending = null;
        }
      };
    },
  };
}
