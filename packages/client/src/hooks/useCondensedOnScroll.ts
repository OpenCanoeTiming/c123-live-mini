import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Scroll position (px) past which the header condenses, at the least. */
const ENTER_AT = 120;
/** Scroll position (px) below which it expands again. */
const LEAVE_AT = 40;
/** Room left between the thresholds beyond the header's own height change. */
const MARGIN = 16;

/** DS token of the condensed EventHeader height, before the header was measured condensed. */
function condensedTokenHeight(): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--csk-event-header-condensed-h');
  return Number.parseFloat(value) || 0;
}

/**
 * Whether the header is condensed after a scroll to `scrollY`.
 *
 * `drop` is how much shorter the condensed header is. The browser's scroll
 * anchoring keeps the content in place when the sticky header shrinks or grows,
 * so condensing lowers `scrollY` by `drop` and expanding raises it by `drop`.
 * The gap between the thresholds is therefore kept wider than `drop`, or a tall
 * (two-line) header would flip back and forth on its own.
 */
export function nextCondensed(condensed: boolean, scrollY: number, drop: number): boolean {
  if (condensed) return scrollY > LEAVE_AT;
  return scrollY > Math.max(ENTER_AT, LEAVE_AT + drop + MARGIN);
}

/**
 * Whether the sticky EventHeader is drawn condensed (one row). `header` is the
 * EventHeader element, measured in both states for the height it loses.
 */
export function useCondensedOnScroll(header: RefObject<HTMLElement | null>): boolean {
  const [condensed, setCondensed] = useState(() => window.scrollY > ENTER_AT);
  const state = useRef(condensed);
  const heights = useRef({ expanded: 0, condensed: 0 });

  // Measure the header in the state just drawn.
  useLayoutEffect(() => {
    state.current = condensed;
    const el = header.current;
    if (el) heights.current[condensed ? 'condensed' : 'expanded'] = el.offsetHeight;
  }, [condensed, header]);

  useEffect(() => {
    const onScroll = () => {
      const el = header.current;
      // The expanded height changes with the viewport (title wrapping): re-measure.
      if (el) heights.current[state.current ? 'condensed' : 'expanded'] = el.offsetHeight;
      const { expanded, condensed: small } = heights.current;
      const drop = expanded > 0 ? Math.max(0, expanded - (small || condensedTokenHeight())) : 0;
      const next = nextCondensed(state.current, window.scrollY, drop);
      if (next !== state.current) {
        state.current = next;
        setCondensed(next);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [header]);

  return condensed;
}
