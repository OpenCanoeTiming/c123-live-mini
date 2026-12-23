/**
 * @vitest-environment node
 *
 * The frame time the data age shows, read from the transport: always the last frame's, with no
 * timer of its own (the design system's data age keeps the timer to the next change of its text),
 * and a listener on the transport only while a data age is on the page.
 */
import { describe, expect, it } from 'vitest';
import { createTestClock } from '@czechcanoe/rvp-design-system';
import type { ConnectionState, Transport } from '../transport/handshake';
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
  it('reads the last frame at every read and tells of every change', () => {
    const t = fakeTransport(live(0));
    const source = createFrameAgeSource(t.transport);
    let told = 0;
    source.subscribe(() => (told += 1));
    for (let at = 250; at <= 1_000; at += 250) {
      t.set(live(at));
      expect(source.get()).toBe(at);
    }
    expect(told).toBe(4);
  });

  it('is null for a connection with no frame time and exact when it goes stale', () => {
    const t = fakeTransport(live(5_000));
    const source = createFrameAgeSource(t.transport);
    source.subscribe(() => {});
    t.set({ status: 'stale', eventId: 'e', lastFrameAt: 5_100 });
    expect(source.get()).toBe(5_100);
    t.set({ status: 'idle' });
    expect(source.get()).toBeNull();
  });

  it('holds no listener on the transport and no timer on the Clock once nobody listens', () => {
    const clock = createTestClock({ now: 0 });
    const t = fakeTransport(live(0));
    const source = createFrameAgeSource(t.transport);
    const off = source.subscribe(() => {});
    t.set(live(10));
    t.set(live(20));
    expect(t.listeners()).toBe(1);
    expect(clock.pendingTimers()).toBe(0);
    off();
    expect(t.listeners()).toBe(0);
  });
});
