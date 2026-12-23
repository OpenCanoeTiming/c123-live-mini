/**
 * @vitest-environment jsdom
 *
 * The live site writes the running times of all riders in one frame per step (the maintainer's
 * ruling): the provider of the page's Clock carries the design system's opt-in for it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createTestClock, RunningTime } from '@czechcanoe/rvp-design-system';
import { Providers } from './Providers';

const seen = vi.hoisted(() => ({ props: [] as { alignRunningTimes?: boolean }[] }));

vi.mock('@czechcanoe/rvp-design-system', async (original) => {
  const actual = await original<typeof import('@czechcanoe/rvp-design-system')>();
  return {
    ...actual,
    ClockProvider: (props: Parameters<typeof actual.ClockProvider>[0]) => {
      seen.props.push(props);
      return <actual.ClockProvider {...props} />;
    },
  };
});

afterEach(() => {
  cleanup();
  seen.props = [];
});

describe('the providers of the page', () => {
  it('give the running times of all riders one tick', () => {
    render(
      <Providers clock={createTestClock()}>
        <p>page</p>
      </Providers>,
    );
    expect(seen.props.at(-1)?.alignRunningTimes).toBe(true);
  });

  it('writes the digits of three riders at different phases in the same frames, each showing the value of that instant', () => {
    const start = 1_000_000;
    const clock = createTestClock({ now: start });
    const { container } = render(
      <Providers clock={clock}>
        {[0, 30, 60].map((late) => (
          <RunningTime key={late} elapsedSeconds={10} receivedAt={start + late} />
        ))}
      </Providers>,
    );
    const digits = () => [...container.querySelectorAll('[role=timer]')].map((e) => e.textContent);
    const changedAt: number[][] = [[], [], []];
    let before = digits();
    for (let passed = 25; passed <= 300; passed += 25) {
      act(() => {
        clock.advance(25);
        clock.flushFrames();
      });
      const now = digits();
      now.forEach((text, rider) => {
        if (text !== before[rider]) changedAt[rider]!.push(passed);
      });
      before = now;
    }
    // Every rider changes on the steps of a tenth of a second of the Clock, none at its own instant.
    for (const instants of changedAt) expect(instants.every((at) => at % 100 === 0)).toBe(true);
    expect(changedAt.map((instants) => instants.length)).toEqual([3, 2, 2]);
    // The value is that of the step's instant: the rider that came 60 ms late has run 0.14 s at 200 ms.
    expect(digits()).toEqual(['10.3', '10.2', '10.2']);
  });
});
