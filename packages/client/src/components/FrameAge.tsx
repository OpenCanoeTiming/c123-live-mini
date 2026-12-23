import { createContext, useContext } from 'react';
import { DataAge } from '@czechcanoe/rvp-design-system';
import type { ComponentProps } from 'react';

/**
 * `clock.now()` at the last data receipt of the page (`null` = none yet). It travels by context
 * and not as a prop: it changes with every stream frame, and a prop of the header or of the results
 * panel would draw them, and the table inside, again for each frame. Only the data age that shows
 * it is drawn again.
 */
export const FrameAgeContext = createContext<number | null>(null);

/** The design system's data age of the page: since the last receipt of the page. */
export function FrameDataAge(props: Omit<ComponentProps<typeof DataAge>, 'receivedAt'>) {
  return <DataAge receivedAt={useContext(FrameAgeContext)} {...props} />;
}
