/**
 * @vitest-environment jsdom
 *
 * The calendar's periodic re-read keeps its own pace and gives way to a refusal:
 * after a `429` the next read is not sooner than `Retry-After` and is spread,
 * so a crowd refused together does not return together (CONTRACTS §8.4).
 */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { ClockProvider, createTestClock, type TestClock } from '@czechcanoe/rvp-design-system';
import type { ReadResult } from '../transport/api';
import { CALENDAR_REFRESH_MS } from '../view/livePolicy';
import { useCalendarRefresh } from './useCalendarRefresh';

afterEach(cleanup);

const refused = (retryAfter: number): ReadResult<unknown> => ({ kind: 'failed', status: 429, code: 'rate-limited', retryAfter });
const served: ReadResult<unknown> = { kind: 'ok', body: [] };

function mount(answers: ReadResult<unknown>[], random: () => number) {
  const clock: TestClock = createTestClock({ now: 1_000 });
  const reads: number[] = [];
  const wrapper = ({ children }: { children: ReactNode }) => <ClockProvider clock={clock}>{children}</ClockProvider>;
  renderHook(
    () =>
      useCalendarRefresh(() => {
        reads.push(clock.now());
        return Promise.resolve(answers[Math.min(reads.length - 1, answers.length - 1)]);
      }, random),
    { wrapper },
  );
  const run = async (ms: number) => {
    await act(async () => {
      clock.advance(ms);
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });
  };
  return { reads, run, start: 1_000 };
}

describe('the calendar re-read', () => {
  it('reads again after each period when the service answers', async () => {
    const m = mount([served], () => 0);
    await m.run(CALENDAR_REFRESH_MS);
    await m.run(CALENDAR_REFRESH_MS);
    expect(m.reads).toEqual([m.start + CALENDAR_REFRESH_MS, m.start + 2 * CALENDAR_REFRESH_MS]);
  });

  it('after a 429 waits as long as Retry-After asks when that is longer than the period', async () => {
    const m = mount([refused(150), served], () => 0);
    await m.run(CALENDAR_REFRESH_MS);
    expect(m.reads).toHaveLength(1);
    await m.run(150_000 - 1);
    expect(m.reads).toHaveLength(1);
    await m.run(1);
    expect(m.reads).toHaveLength(2);
  });

  it('after a 429 adds a random share of half a period, so a refused crowd does not return in step', async () => {
    const m = mount([refused(5), served], () => 0.5);
    await m.run(CALENDAR_REFRESH_MS);
    expect(m.reads).toHaveLength(1);
    await m.run(CALENDAR_REFRESH_MS + CALENDAR_REFRESH_MS / 4 - 1);
    expect(m.reads).toHaveLength(1);
    await m.run(1);
    expect(m.reads).toHaveLength(2);
  });

  it('keeps its period when the read fails for another reason', async () => {
    const m = mount([{ kind: 'network' }, served], () => 0.5);
    await m.run(CALENDAR_REFRESH_MS);
    await m.run(CALENDAR_REFRESH_MS);
    expect(m.reads).toHaveLength(2);
  });
});
