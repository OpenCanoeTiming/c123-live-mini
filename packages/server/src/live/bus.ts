import type { PublicHeartbeat, PublicStreamMessage } from '@opencanoetiming/c123-contract'

/** A stream message stamped with its `seq`; the heartbeat is not one (CONTRACTS §1.6). */
export type StampedMessage = Exclude<PublicStreamMessage, PublicHeartbeat>
export type BusListener = (message: StampedMessage) => void

/**
 * In-process fan-out of stamped messages per event: the ingest publishes,
 * the stream subscribes.
 */
export interface LiveBus {
  publish(eventId: string, message: StampedMessage): void
  /** Returns the function that unsubscribes. */
  subscribe(eventId: string, listener: BusListener): () => void
}

export function createLiveBus(): LiveBus {
  const listeners = new Map<string, Set<BusListener>>()
  return {
    publish(eventId, message) {
      for (const listener of listeners.get(eventId) ?? []) listener(message)
    },
    subscribe(eventId, listener) {
      let set = listeners.get(eventId)
      if (!set) {
        set = new Set()
        listeners.set(eventId, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0) listeners.delete(eventId)
      }
    },
  }
}
