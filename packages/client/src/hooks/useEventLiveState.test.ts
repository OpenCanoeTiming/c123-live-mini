/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { PublicOnCourseEntry } from '@c123-live-mini/shared';
import { useEventLiveState } from './useEventLiveState';

function entry(bib: number): PublicOnCourseEntry {
  return {
    raceId: 'K1M_ST_BR2_6', bib, name: `Rider ${bib}`, club: '', position: 1, gates: [],
    completed: false, dtStart: 'x', dtFinish: null, time: 1000, pen: 0, total: 1000,
    rank: null, ttbDiff: null, ttbName: null,
  };
}

// The receipt time of the on-course list travels with the list in one state update, so a
// running time never pairs a new value with the previous receipt (RunningTime receivedAt).
describe('useEventLiveState — on-course receipt time', () => {
  it('starts without a receipt time', () => {
    const { result } = renderHook(() => useEventLiveState());
    expect(result.current[0].oncourseReceivedAt).toBeNull();
  });

  it('stamps the receipt time with a REST on-course list', () => {
    const { result } = renderHook(() => useEventLiveState());
    act(() => result.current[1]({ type: 'SET_ONCOURSE', payload: [entry(1)], receivedAt: 5_000 }));
    expect(result.current[0].oncourse).toHaveLength(1);
    expect(result.current[0].oncourseReceivedAt).toBe(5_000);
  });

  it('stamps the receipt time when a diff replaces the on-course list, and only then', () => {
    const { result } = renderHook(() => useEventLiveState());
    act(() => result.current[1]({ type: 'WS_DIFF', payload: { oncourse: [entry(1)] }, receivedAt: 7_000 }));
    expect(result.current[0].oncourseReceivedAt).toBe(7_000);
    act(() => result.current[1]({ type: 'WS_DIFF', payload: { raceId: 'R', results: [] }, receivedAt: 9_000 }));
    expect(result.current[0].oncourseReceivedAt).toBe(7_000);
  });
});
