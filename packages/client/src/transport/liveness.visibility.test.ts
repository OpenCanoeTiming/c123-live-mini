/**
 * @vitest-environment jsdom
 *
 * A tab that has been hidden for minutes runs its timers late or not at all. The silence watch looks
 * at its deadline at once when the page is visible again: a stream that fell silent while the tab was
 * hidden is stale on return, one that did not is left alone.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createTestClock, type Clock } from '@czechcanoe/rvp-design-system';
import { STALE_AFTER_MS, watchLiveness } from './liveness';

/** A Clock whose timers never fire, as those of a tab the browser has put to sleep. */
function sleepingClock(): { clock: Clock; pass: (ms: number) => void } {
  const base = createTestClock({ now: 1_000 });
  const clock: Clock = { ...base, now: () => base.now(), setTimeout: () => 0 as never, clearTimeout: () => {} };
  return { clock, pass: (ms) => base.advance(ms) };
}

function showPage() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});

describe('the silence watch of a tab that was hidden', () => {
  it('reports the silence at once on return when its deadline has passed', () => {
    const { clock, pass } = sleepingClock();
    let silent = 0;
    const watch = watchLiveness(clock, () => (silent += 1));
    pass(STALE_AFTER_MS * 12);
    expect(silent).toBe(0);
    showPage();
    expect(silent).toBe(1);
    watch.stop();
  });

  it('leaves a stream that did not fall silent alone', () => {
    const { clock, pass } = sleepingClock();
    let silent = 0;
    const watch = watchLiveness(clock, () => (silent += 1));
    pass(STALE_AFTER_MS - 1_000);
    showPage();
    expect(silent).toBe(0);
    watch.stop();
  });

  it('listens to the page no more once it is stopped', () => {
    const { clock, pass } = sleepingClock();
    let silent = 0;
    const watch = watchLiveness(clock, () => (silent += 1));
    watch.stop();
    pass(STALE_AFTER_MS * 2);
    showPage();
    expect(silent).toBe(0);
  });
});
