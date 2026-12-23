import { createContext, useContext, useSyncExternalStore } from 'react';
import { DataAge } from '@czechcanoe/rvp-design-system';
import type { ComponentProps } from 'react';

/** Where the data age reads the time of the last frame of the page: a store it subscribes to. */
export type FrameAgeSource = {
  subscribe(listener: () => void): () => void;
  get(): number | null;
};

/**
 * The live page's source. It is one object for the life of the page and only the data ages that
 * show it subscribe, so a new frame time draws them and nothing around them, and React does not
 * walk the page for a changed context value.
 */
export const FrameAgeSourceContext = createContext<FrameAgeSource | null>(null);

/** The frame time of a page with no source (a static page, a test of the shell): a value of the view. */
export const FrameAgeContext = createContext<number | null>(null);

const never = () => () => {};

/** The design system's data age of the page: since the last receipt of the page. */
export function FrameDataAge(props: Omit<ComponentProps<typeof DataAge>, 'receivedAt'>) {
  const source = useContext(FrameAgeSourceContext);
  const given = useContext(FrameAgeContext);
  const receivedAt = useSyncExternalStore(source?.subscribe ?? never, source ? source.get : () => given);
  return <DataAge receivedAt={receivedAt} {...props} />;
}
