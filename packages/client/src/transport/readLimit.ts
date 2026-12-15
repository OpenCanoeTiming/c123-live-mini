import type { Clock } from '@czechcanoe/rvp-design-system';
import { READ_TIMEOUT_MS } from '../view/livePolicy';

/**
 * Runs a read under the time limit of the policy (`READ_TIMEOUT_MS`): one that passes it is
 * aborted and settles as `expired`. Aborting `signal` aborts the read too.
 */
export function withReadLimit<T>(
  clock: Clock,
  signal: AbortSignal | undefined,
  expired: T,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const limit = new AbortController();
  const forward = () => limit.abort();
  if (signal?.aborted) forward();
  signal?.addEventListener('abort', forward);
  let timer: ReturnType<Clock['setTimeout']> | undefined;
  const timedOut = new Promise<T>((resolve) => {
    timer = clock.setTimeout(() => {
      limit.abort();
      resolve(expired);
    }, READ_TIMEOUT_MS);
  });
  return Promise.race([run(limit.signal), timedOut]).finally(() => {
    if (timer !== undefined) clock.clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  });
}
