import { useCallback, useState } from 'react';
import { useClock } from '@czechcanoe/rvp-design-system';

/**
 * When the page last received data, on the injected Clock (DataAge `receivedAt`).
 *
 * Approximation until the contract heartbeat (MIGRATION note e, #270): the page
 * calls `markReceived()` on every WebSocket message and on every successful REST
 * load, refetch or poll, whichever came last. An open socket alone is not fresh
 * data, so the connection itself never stamps.
 */
export function useReceivedAt(): [receivedAt: number | null, markReceived: () => void] {
  const clock = useClock();
  const [receivedAt, setReceivedAt] = useState<number | null>(null);
  const markReceived = useCallback(() => setReceivedAt(clock.now()), [clock]);
  return [receivedAt, markReceived];
}
