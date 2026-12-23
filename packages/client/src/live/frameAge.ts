import type { FrameAgeSource } from '../components/FrameAge';
import type { Transport } from '../transport/handshake';
import { frameTimeOf } from '../view/selectEventView';

/**
 * The frame time of the transport, as the data age reads it: always the last frame's. The data age
 * of the design system (2.4.0) keeps its own timer to the next change of its text and does not
 * re-arm it for a newer time that changes nothing, so a time per frame costs it a draw and no timer.
 * A listener is on the transport only while a data age is on the page.
 */
export function createFrameAgeSource(transport: Pick<Transport, 'getState' | 'subscribe'>): FrameAgeSource {
  return {
    get: () => frameTimeOf(transport.getState()),
    subscribe: (listener) => transport.subscribe(listener),
  };
}
