/**
 * A public service for tier-3 tests of the page on its real transport: it answers the §8.4 reads
 * from data a test can change, counts every read, and gives the page a stream the test sends
 * frames on. Test support only.
 */
import type { Attempt, PublicStreamMessage } from '@opencanoetiming/c123-contract';
import type { FetchLike, FetchResponse } from '../transport/api';
import type { EventSourceLike } from '../transport/stream';
import { reads, type Reads } from './builders';

export class FakeStream implements EventSourceLike {
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {}
  open() {
    this.onopen?.(new Event('open'));
  }
  send(message: PublicStreamMessage) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) }));
  }
  fail() {
    this.onerror?.(new Event('error'));
  }
  close() {
    this.closed = true;
  }
}

type Body = { asOfSeq: number } & Record<string, unknown>;

export type PublicServer = ReturnType<typeof createPublicServer>;

export function createPublicServer(data: Reads) {
  const bodies = new Map<string, Body>(Object.entries(reads(data)) as [string, Body][]);
  const paths: string[] = [];
  const refused = new Map<string, string>();
  let held: Map<string, (() => void)[]> | null = null;
  const streams: FakeStream[] = [];

  const answer = (path: string): FetchResponse => {
    const retryAfter = refused.get(path);
    if (retryAfter !== undefined) {
      return { ok: false, status: 429, json: async () => ({ error: { code: 'rate-limited', message: 'slow down' } }), headers: { get: () => retryAfter } };
    }
    const body = bodies.get(path);
    if (!body) return { ok: false, status: 404, json: async () => ({ error: { code: path.includes('/phases/') ? 'phase-not-found' : 'class-not-found', message: 'no' } }) };
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };

  const fetch: FetchLike = (url) => {
    const path = url.split('?')[0]!;
    paths.push(path);
    const holding = held?.get('*') ?? held?.get(path);
    if (held && (held.has('*') || held.has(path))) {
      return new Promise((resolve) => (holding as (() => void)[]).push(() => resolve(answer(path))));
    }
    return Promise.resolve(answer(path));
  };

  return {
    fetch,
    openStream: (url: string) => {
      const s = new FakeStream(url);
      streams.push(s);
      return s;
    },
    streams,
    /** Every path read so far, in order. */
    paths,
    /** The reads of the part of the service the page reads after the event itself. */
    reads: () => paths.filter((p) => !p.endsWith('/stream')),
    clearPaths: () => paths.splice(0),
    /** Changes the body served at `path`. */
    set(path: string, change: (body: Body) => void) {
      const body = bodies.get(path)!;
      change(body);
    },
    body: (path: string) => bodies.get(path)!,
    /** Serves `attempt` in its Phase's read, at `asOfSeq`. */
    putAttempt(base: string, attempt: Attempt, asOfSeq: number) {
      const body = bodies.get(`${base}/phases/${attempt.phaseId}/attempts`)!;
      const list = body.attempts as Attempt[];
      const at = list.findIndex((a) => a.attemptId === attempt.attemptId);
      if (at >= 0) list[at] = attempt;
      else list.push(attempt);
      for (const b of bodies.values()) b.asOfSeq = Math.max(b.asOfSeq, asOfSeq);
    },
    /** Refuses the reads of `path` with 429 and this `Retry-After`; `null` serves it again. */
    refuse(path: string, retryAfter: string | null) {
      if (retryAfter === null) refused.delete(path);
      else refused.set(path, retryAfter);
    },
    /** Holds the answers of `path` (`*`: of every path) until `release`. */
    hold(path = '*') {
      held ??= new Map();
      held.set(path, []);
    },
    release() {
      const queues = held ?? new Map();
      held = null;
      for (const queue of queues.values()) for (const r of queue) r();
    },
  };
}
