/**
 * @vitest-environment node
 *
 * The frame time the data age shows, read from the transport: it is told of a change at most every
 * step however many frames come, but the time it reads is always the last frame's, and a burst that
 * ends inside a step is told of at the end of that step, so the shown age is never computed from an
 * older frame than the last.
 */
import { describe, expect, it } from 'vitest';
import { createTestClock } from '@czechcanoe/rvp-design-system';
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
  it('is told on at most once a step for frames four times a second, and always reads the last frame', () => {
    const clock = createTestClock({ now: 0 });
    const t = fakeTransport(live(0));
    const source = createFrameAgeSource(t.transport, clock);
    let told = 0;
    source.subscribe(() => (told += 1));
    for (let at = 250; at <= 10_000; at += 250) {
      clock.advance(250);
      t.set(live(at));
      expect(source.get()).toBe(at);
    }
    expect(told).toBeLessThanOrEqual(10_000 / FRAME_AGE_STEP_MS + 1);
    expect(told).toBeGreaterThan(0);
  });

  it('tells of the last frame of a burst at the end of the step, though that frame was held back', () => {
    const clock = createTestClock({ now: 0 });
    const t = fakeTransport(live(0));
    const source = createFrameAgeSource(t.transport, clock);
    let told = 0;
    source.subscribe(() => (told += 1));
    clock.advance(100);
    t.set(live(100));
    const afterFirst = told;
    clock.advance(100);
    t.set(live(200));
    expect(told).toBe(afterFirst);
    clock.advance(FRAME_AGE_STEP_MS);
    expect(told).toBe(afterFirst + 1);
    expect(source.get()).toBe(200);
  });

  it('follows a connection that has no frame time, or goes stale, at once', () => {
    const clock = createTestClock({ now: 0 });
    const t = fakeTransport(live(5_000));
    const source = createFrameAgeSource(t.transport, clock);
    let told = 0;
    source.subscribe(() => (told += 1));
    t.set({ status: 'stale', eventId: 'e', lastFrameAt: 5_100 });
    expect(told).toBe(1);
    expect(source.get()).toBe(5_100);
    t.set({ status: 'idle' });
    expect(told).toBe(2);
    expect(source.get()).toBeNull();
  });

  it('holds no listener on the transport and no timer once nobody listens', () => {
    const clock = createTestClock({ now: 0 });
    const t = fakeTransport(live(0));
    const source = createFrameAgeSource(t.transport, clock);
    const off = source.subscribe(() => {});
    clock.advance(10);
    t.set(live(10));
    t.set(live(20));
    expect(t.listeners()).toBe(1);
    off();
    expect(t.listeners()).toBe(0);
    expect(clock.pendingTimers()).toBe(0);
  });
});
