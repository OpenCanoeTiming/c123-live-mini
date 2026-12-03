/**
 * The public stream (CONTRACTS §8.4): Server-Sent Events, every frame a
 * default `message` event whose `data` is one JSON object carrying `type`.
 */
import type { PublicStreamMessage } from '@opencanoetiming/c123-contract';
import { eventPath } from './api';

/** What the transport uses of an `EventSource`; the browser's satisfies it. */
export interface EventSourceLike {
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  close(): void;
}

export type OpenStream = (url: string) => EventSourceLike;

/** The browser's `EventSource`. */
export const browserStream: OpenStream = (url) => new EventSource(url);

export function streamPath(eventId: string): string {
  return `${eventPath(eventId)}/stream`;
}

const TYPES: ReadonlySet<string> = new Set<PublicStreamMessage['type']>([
  'attempt.updated',
  'attempt.deleted',
  'phase.updated',
  'phase.deleted',
  'entry.updated',
  'class.updated',
  'course.updated',
  'standing.updated',
  'oncourse.updated',
  'scope.replaced',
  'heartbeat',
]);

/**
 * One frame's message, or `null` for a frame to ignore: not JSON, an unknown
 * `type` (CO L323), or a state message without a numeric `seq`.
 */
export function parseFrame(data: unknown): PublicStreamMessage | null {
  if (typeof data !== 'string') return null;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { type, seq } = value as { type?: unknown; seq?: unknown };
  if (typeof type !== 'string' || !TYPES.has(type)) return null;
  if (type !== 'heartbeat' && typeof seq !== 'number') return null;
  return value as PublicStreamMessage;
}
