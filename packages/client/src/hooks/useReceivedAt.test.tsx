/**
 * @vitest-environment jsdom
 */
import type { ReactNode } from 'react';
import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ClockProvider, createTestClock } from '@czechcanoe/rvp-design-system';
import { useReceivedAt } from './useReceivedAt';
import { useHasConnected } from './useHasConnected';
import type { ConnectionState } from './useEventWebSocket';

describe('useReceivedAt', () => {
  it('has no receipt until data arrives, then stamps the time of the injected clock', () => {
    const clock = createTestClock({ now: 1_000_000 });
    const wrapper = ({ children }: { children: ReactNode }) => <ClockProvider clock={clock}>{children}</ClockProvider>;
    const { result } = renderHook(() => useReceivedAt(), { wrapper });
    expect(result.current[0]).toBeNull();

    act(() => result.current[1]());
    expect(result.current[0]).toBe(1_000_000);

    act(() => clock.advance(5_000));
    act(() => result.current[1]());
    expect(result.current[0]).toBe(1_005_000);
  });
});

describe('useHasConnected', () => {
  it('is false before the first open socket and stays true after it closes', () => {
    const { result, rerender } = renderHook(({ state }: { state: ConnectionState }) => useHasConnected(state), {
      initialProps: { state: 'disconnected' as ConnectionState },
    });
    expect(result.current).toBe(false);
    rerender({ state: 'connecting' });
    expect(result.current).toBe(false);
    rerender({ state: 'connected' });
    expect(result.current).toBe(true);
    rerender({ state: 'disconnected' });
    expect(result.current).toBe(true);
  });
});
