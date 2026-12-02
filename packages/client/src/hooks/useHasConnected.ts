import { useEffect, useState } from 'react';
import type { ConnectionState } from './useEventWebSocket';

/**
 * Whether the socket has opened at least once on this page. Before that the
 * hook's initial `disconnected` is the first connect, not a lost connection
 * (see `liveConnection`).
 */
export function useHasConnected(state: ConnectionState): boolean {
  const [hasConnected, setHasConnected] = useState(false);
  useEffect(() => {
    if (state === 'connected') setHasConnected(true);
  }, [state]);
  return hasConnected;
}
