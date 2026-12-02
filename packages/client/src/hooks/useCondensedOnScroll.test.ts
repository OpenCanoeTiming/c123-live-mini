/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useCondensedOnScroll } from './useCondensedOnScroll';

function scrollTo(y: number) {
  act(() => {
    Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
    window.dispatchEvent(new Event('scroll'));
  });
}

afterEach(() => {
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
});

describe('useCondensedOnScroll', () => {
  it('starts expanded at the top of the page', () => {
    const { result } = renderHook(() => useCondensedOnScroll());
    expect(result.current).toBe(false);
  });

  it('condenses only past the enter threshold', () => {
    const { result } = renderHook(() => useCondensedOnScroll());
    scrollTo(100);
    expect(result.current).toBe(false);
    scrollTo(121);
    expect(result.current).toBe(true);
  });

  it('stays condensed between the thresholds (hysteresis) and expands near the top', () => {
    const { result } = renderHook(() => useCondensedOnScroll());
    scrollTo(200);
    expect(result.current).toBe(true);
    // The header shrinking moves the scroll position a little: no flicker back.
    scrollTo(80);
    expect(result.current).toBe(true);
    scrollTo(39);
    expect(result.current).toBe(false);
  });

  it('starts condensed when the page is already scrolled (reload mid-page)', () => {
    Object.defineProperty(window, 'scrollY', { value: 500, configurable: true });
    const { result } = renderHook(() => useCondensedOnScroll());
    expect(result.current).toBe(true);
  });
});
