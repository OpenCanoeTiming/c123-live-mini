/**
 * @vitest-environment node
 *
 * The frame time the data age shows, read from the transport: it is told on at most two changes a
 * second however many frames come, and never lags the last frame by more than the step, so the
 * shown age is the same as long as frames come within it.
 */
import { describe, expect, it } from 'vitest';
import type { ConnectionState, Transport } from '../transport/handshake';
import { FRAME_AGE_STEP_MS } from '../view/livePolicy';
import { createFrameAgeSource } from './frameAge';

function fakeTransport(initial: ConnectionState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const transport = {
    getState: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as Pick<Transport, 'getState' | 'subscribe'>;
  return {
    transport,
    set(next: ConnectionState) {
      state = next;
      for (const l of [...listeners]) l();
    },
    listeners: () => listeners.size,
  };
}

const live = (lastFrameAt: number): ConnectionState => ({ status: 'live', eventId: 'e', lastFrameAt });

describe('the frame time of the data age', () => {
  it('is told on at most twice a second for frames four times a second, and never lags the last frame by more than the step', () => {
    const t = fakeTransport(live(0));
    const source = createFrameAgeSource(t.transport);
    let told = 0;
    source.subscribe(() => (told += 1));
    let worstLag = 0;
    for (let at = 250; at <= 10_000; at += 250) {
      t.set(live(at));
      worstLag = Math.max(worstLag, at - (source.get() ?? 0));
    }
    expect(told).toBeLessThanOrEqual(20);
    expect(told).toBeGreaterThan(0);
    expect(worstLag).toBeLessThan(FRAME_AGE_STEP_MS);
  });

  it('gives the same value until it is told of a change', () => {
    const t = fakeTransport(live(0));
    const source = createFrameAgeSource(t.transport);
    source.subscribe(() => {});
    t.set(live(100));
    expect(source.get()).toBe(source.get());
  });

  it('follows a connection that has no frame time at once, and holds the last one when it goes stale', () => {
    const t = fakeTransport(live(5_000));
    const source = createFrameAgeSource(t.transport);
    source.subscribe(() => {});
    t.set({ status: 'stale', eventId: 'e', lastFrameAt: 5_100 });
    expect(source.get()).toBe(5_100);
    t.set({ status: 'idle' });
    expect(source.get()).toBeNull();
  });

  it('holds no listener on the transport once nobody listens', () => {
    const t = fakeTransport(live(0));
    const source = createFrameAgeSource(t.transport);
    const off = source.subscribe(() => {});
    expect(t.listeners()).toBe(1);
    off();
    expect(t.listeners()).toBe(0);
  });
});
