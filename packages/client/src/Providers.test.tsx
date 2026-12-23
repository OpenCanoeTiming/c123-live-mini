/**
 * @vitest-environment jsdom
 *
 * The live site writes the running times of all riders in one frame per step (the maintainer's
 * ruling): the provider of the page's Clock carries the design system's opt-in for it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createTestClock } from '@czechcanoe/rvp-design-system';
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
});
