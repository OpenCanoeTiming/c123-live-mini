import { useEffect, useState } from 'react';

/** Scroll position (px) past which the header condenses. */
const ENTER_AT = 120;
/** Scroll position (px) below which it expands again. */
const LEAVE_AT = 40;

function scrolledPast(condensed: boolean): boolean {
  return condensed ? window.scrollY > LEAVE_AT : window.scrollY > ENTER_AT;
}

/**
 * Whether the sticky EventHeader is drawn condensed (one row).
 *
 * The two thresholds are a hysteresis: condensing shrinks the header and moves
 * the content, which would otherwise flip the state back and forth around a
 * single threshold.
 */
export function useCondensedOnScroll(): boolean {
  const [condensed, setCondensed] = useState(() => scrolledPast(false));

  useEffect(() => {
    const onScroll = () => setCondensed(scrolledPast);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return condensed;
}
