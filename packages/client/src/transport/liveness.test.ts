/**
 * @vitest-environment node
 *
 * The silence watch of the stream: a frame every few hundred milliseconds must not cost a timer
 * each, and the watch must still fire exactly one stale interval after the last frame.
 */
import { describe, expect, it } from 'vitest';
import { createTestClock } from '@czechcanoe/rvp-design-system';
import { STALE_AFTER_MS, watchLiveness } from './liveness';

/** A test clock that counts the timers installed on it. */
function countingClock() {
  const clock = createTestClock({ now: 1_000 });
  const installed = { count: 0 };
  const setTimeout = clock.setTimeout.bind(clock);
  clock.setTimeout = (callback, ms) => {
    installed.count += 1;
    return setTimeout(callback, ms);
  };
  return { clock, installed };
}

describe('the silence watch', () => {
  it('installs one timer for a minute of frames ten times a second, not one for each frame', () => {
    const { clock, installed } = countingClock();
    const watch = watchLiveness(clock, () => {});
    for (let i = 0; i < 600; i += 1) {
      clock.advance(100);
      watch.frame();
    }
    expect(installed.count).toBeLessThanOrEqual(3);
  });

  it('fires once, exactly one stale interval after the last frame', () => {
    const { clock } = countingClock();
    let silent = 0;
    const watch = watchLiveness(clock, () => (silent += 1));
    for (let i = 0; i < 100; i += 1) {
      clock.advance(100);
      watch.frame();
    }
    clock.advance(STALE_AFTER_MS - 1);
    expect(silent).toBe(0);
    clock.advance(1);
    expect(silent).toBe(1);
    clock.advance(STALE_AFTER_MS * 3);
    expect(silent).toBe(1);
  });

  it('fires nothing after it is stopped, and leaves no timer', () => {
    const { clock } = countingClock();
    let silent = 0;
    const watch = watchLiveness(clock, () => (silent += 1));
    watch.frame();
    watch.stop();
    clock.advance(STALE_AFTER_MS * 2);
    expect(silent).toBe(0);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('watches again after a frame that comes once the silence was already reported', () => {
    const { clock } = countingClock();
    let silent = 0;
    const watch = watchLiveness(clock, () => (silent += 1));
    clock.advance(STALE_AFTER_MS);
    expect(silent).toBe(1);
    watch.frame();
    clock.advance(STALE_AFTER_MS);
    expect(silent).toBe(2);
  });
});
