import { useCallback, useSyncExternalStore } from 'react';

/**
 * Whether a CSS media query matches, following changes. The DS exports no such
 * hook; props that depend on the width (Tabs `overflow`) are chosen here, never
 * by restyling the component. Without `matchMedia` (jsdom) it reports `false`,
 * the phone layout.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query]
  );
  const getSnapshot = () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/** Desktop navigation band: the view switch moves from the BottomBar into the band. */
export const DESKTOP_QUERY = '(min-width: 768px)';
/** Wide enough for the class tabs to sit inline between the day and the view switch. */
export const WIDE_QUERY = '(min-width: 1024px)';
