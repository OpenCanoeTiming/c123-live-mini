import type { FrameAgeSource } from '../components/FrameAge';
import type { Transport } from '../transport/handshake';
import { frameTimeOf } from '../view/selectEventView';
import { FRAME_AGE_STEP_MS } from '../view/livePolicy';

/**
 * The frame time of the transport, told on at most every `FRAME_AGE_STEP_MS`: a connection with no
 * frame time (not opened, read once) is followed at once. A listener is on the transport only while
 * something listens.
 */
export function createFrameAgeSource(transport: Pick<Transport, 'getState' | 'subscribe'>): FrameAgeSource {
  let held: number | null = null;
  let heldLive = false;
  const listeners = new Set<() => void>();
  let off: (() => void) | null = null;

  /** Takes the transport's frame time when it is a step newer, or has gone; true when the value changed. */
  const follow = (): boolean => {
    const state = transport.getState();
    const now = frameTimeOf(state);
    const live = state.status === 'live';
    if (now === held) return false;
    // Only a live connection is followed in steps; once it is stale the time shown is the last one exactly.
    if (live && heldLive && now !== null && held !== null && now > held && now - held < FRAME_AGE_STEP_MS) return false;
    held = now;
    heldLive = live;
    return true;
  };

  return {
    get() {
      follow();
      return held;
    },
    subscribe(listener) {
      listeners.add(listener);
      if (off === null) {
        follow();
        off = transport.subscribe(() => {
          if (follow()) for (const l of [...listeners]) l();
        });
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && off !== null) {
          off();
          off = null;
        }
      };
    },
  };
}
