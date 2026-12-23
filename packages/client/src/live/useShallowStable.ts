import { useRef } from 'react';

/** The same array while its values are the same: a dependency that stands for them. */
export function useShallowStable<T extends readonly unknown[]>(values: T): T {
  const held = useRef(values);
  if (held.current.length !== values.length || held.current.some((v, i) => v !== values[i])) held.current = values;
  return held.current;
}
