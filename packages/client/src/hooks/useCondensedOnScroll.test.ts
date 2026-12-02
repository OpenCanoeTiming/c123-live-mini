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

const noHeader = { current: null };

afterEach(() => {
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
});

describe('useCondensedOnScroll', () => {
  it('starts expanded at the top of the page', () => {
    const { result } = renderHook(() => useCondensedOnScroll(noHeader));
    expect(result.current).toBe(false);
  });

  it('condenses only past the enter threshold', () => {
    const { result } = renderHook(() => useCondensedOnScroll(noHeader));
    scrollTo(100);
    expect(result.current).toBe(false);
    scrollTo(121);
    expect(result.current).toBe(true);
  });

  it('stays condensed between the thresholds (hysteresis) and expands near the top', () => {
    const { result } = renderHook(() => useCondensedOnScroll(noHeader));
    scrollTo(200);
    expect(result.current).toBe(true);
    // The header shrinking moves the scroll position a little: no flicker back.
    scrollTo(80);
    expect(result.current).toBe(true);
    scrollTo(39);
    expect(result.current).toBe(false);
  });

  it('does not flip back when the browser moves the scroll position by the header shrinking (scroll anchoring)', () => {
    // A two-line title on a phone: 133 px expanded, 36 px condensed, a drop wider
    // than the gap between the thresholds.
    const header = document.createElement('header');
    let condensed = false;
    Object.defineProperty(header, 'offsetHeight', { get: () => (condensed ? 36 : 133), configurable: true });
    const ref = { current: header };
    const { result, rerender } = renderHook(() => useCondensedOnScroll(ref));
    const sync = () => {
      rerender();
      condensed = result.current;
    };

    scrollTo(200);
    sync();
    expect(result.current).toBe(true);
    // Anchoring keeps the content in place: the scroll position drops by 97 px.
    scrollTo(200 - 97);
    sync();
    expect(result.current).toBe(true);

    scrollTo(30);
    sync();
    expect(result.current).toBe(false);
    // Expanding adds the 97 px back.
    scrollTo(30 + 97);
    sync();
    expect(result.current).toBe(false);
  });

  it('starts condensed when the page is already scrolled (reload mid-page)', () => {
    Object.defineProperty(window, 'scrollY', { value: 500, configurable: true });
    const { result } = renderHook(() => useCondensedOnScroll(noHeader));
    expect(result.current).toBe(true);
  });
});
