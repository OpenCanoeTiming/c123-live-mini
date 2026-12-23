/**
 * Structural sharing for the view: a value equal to the one of the last view is the last view's
 * object, so a memoised component that gets it as a prop does not render again. Every frame of
 * the stream rebuilds the view from the store, but most of the page (every row of the results
 * table) is what it was a frame ago.
 *
 * Plain data only: arrays, plain objects, Sets of primitives; anything else (a function, a Date)
 * is equal only to itself.
 */

function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** How many values the comparison has looked at: what a frame costs it, for the tests to hold at nothing. */
export const compared = { values: 0 };

/** `next`, with every part equal to the same part of `previous` replaced by that part. */
export function keepIdentity<T>(previous: unknown, next: T): T {
  compared.values += 1;
  if (previous === next) return next;
  if (Array.isArray(next) && Array.isArray(previous)) {
    let same = previous.length === next.length;
    const items = next.map((item, i) => {
      const kept = keepIdentity(previous[i], item);
      if (kept !== previous[i]) same = false;
      return kept;
    });
    return (same ? previous : items) as T;
  }
  if (next instanceof Set && previous instanceof Set) {
    return (previous.size === next.size && [...next].every((item) => previous.has(item)) ? previous : next) as T;
  }
  if (isPlain(next) && isPlain(previous)) {
    const keys = Object.keys(next);
    let same = Object.keys(previous).length === keys.length;
    const fields: Record<string, unknown> = {};
    for (const key of keys) {
      const kept = keepIdentity(previous[key], next[key]);
      if (kept !== previous[key] || !(key in previous)) same = false;
      fields[key] = kept;
    }
    return (same ? previous : fields) as T;
  }
  return next;
}
