/**
 * The public reads of live-mini (CONTRACTS §8.4) over an injected `fetch`.
 *
 * Every read resolves to a result, never throws: the three not-found codes are
 * typed results, a network error is its own kind. Of an error body only
 * `error.code` is read (§1.4).
 */
import type { Clock } from '@czechcanoe/rvp-design-system';
import { withReadLimit } from './readLimit';
import type {
  ErrorCode,
  PublicAttemptsResponse,
  PublicEntriesResponse,
  PublicEventResponse,
  PublicEventsQuery,
  PublicEventsResponse,
  PublicEventSummary,
  PublicOnCourseResponse,
  PublicStandingsResponse,
} from '@opencanoetiming/c123-contract';

export type FetchResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  /** Read only for `Retry-After` on a `429`. */
  headers?: { get(name: string): string | null };
};
export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<FetchResponse>;

export type NotFoundCode = 'event-not-found' | 'class-not-found' | 'phase-not-found';

export type ReadResult<T> =
  | { kind: 'ok'; body: T }
  /** The event is gone, or that class or Phase is (§8.4). */
  | { kind: 'not-found'; code: NotFoundCode }
  /** Any other HTTP error; `code` is `null` when the body carries no envelope. `retryAfter`: seconds, from a `429`'s `Retry-After`. */
  | { kind: 'failed'; status: number; code: ErrorCode | null; retryAfter?: number }
  /** No answer: the network, or the read was cancelled. */
  | { kind: 'network' };

export interface PublicApi {
  event(eventId: string, signal?: AbortSignal): Promise<ReadResult<PublicEventResponse>>;
  entries(eventId: string, classId: string, signal?: AbortSignal): Promise<ReadResult<PublicEntriesResponse>>;
  standings(eventId: string, classId: string, signal?: AbortSignal): Promise<ReadResult<PublicStandingsResponse>>;
  attempts(eventId: string, phaseId: string, signal?: AbortSignal): Promise<ReadResult<PublicAttemptsResponse>>;
  onCourse(eventId: string, signal?: AbortSignal): Promise<ReadResult<PublicOnCourseResponse>>;
  /** The calendar: every page from `cursor` on, following `nextCursor` until it is `null`. */
  listEvents(query?: PublicEventsQuery, signal?: AbortSignal): Promise<ReadResult<PublicEventSummary[]>>;
}

const NOT_FOUND: ReadonlySet<string> = new Set<NotFoundCode>(['event-not-found', 'class-not-found', 'phase-not-found']);

/** `error.code` of an error body, and nothing else of it. */
function errorCode(body: unknown): ErrorCode | null {
  if (typeof body !== 'object' || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? (code as ErrorCode) : null;
}

/** `Retry-After` of a response in whole seconds, when it is one (§1.4 sends seconds). */
function retryAfterSeconds(response: FetchResponse): number | undefined {
  const value = response.headers?.get('Retry-After');
  if (value == null || !/^\d+$/.test(value.trim())) return undefined;
  return Number(value.trim());
}

export function eventPath(eventId: string): string {
  return `/public/events/${encodeURIComponent(eventId)}`;
}

/**
 * With a `clock`, every read has a time limit (`READ_TIMEOUT_MS`): one that passes it is aborted
 * and is a `network` result, like any read that gets no answer.
 */
export function createPublicApi(options: { fetch: FetchLike; baseUrl?: string; clock?: Clock }): PublicApi {
  const { fetch, baseUrl = '', clock } = options;

  function read<T>(path: string, signal?: AbortSignal): Promise<ReadResult<T>> {
    if (!clock) return readOnce<T>(path, signal);
    return withReadLimit<ReadResult<T>>(clock, signal, { kind: 'network' }, (limited) => readOnce<T>(path, limited));
  }

  async function readOnce<T>(path: string, signal?: AbortSignal): Promise<ReadResult<T>> {
    let response: FetchResponse;
    let body: unknown;
    let json = true;
    try {
      response = await fetch(baseUrl + path, { signal, headers: { Accept: 'application/json' } });
      body = await response.json().catch(() => {
        json = false;
        return null;
      });
    } catch {
      return { kind: 'network' };
    }
    // A 2xx whose body is not JSON (a proxy's page) is a failed read, not a success with nothing in it.
    if (response.ok) return json ? { kind: 'ok', body: body as T } : { kind: 'failed', status: response.status, code: null };
    const code = errorCode(body);
    if (response.status === 404 && code !== null && NOT_FOUND.has(code)) {
      return { kind: 'not-found', code: code as NotFoundCode };
    }
    const failed: ReadResult<T> = { kind: 'failed', status: response.status, code };
    const retryAfter = response.status === 429 ? retryAfterSeconds(response) : undefined;
    if (retryAfter !== undefined) failed.retryAfter = retryAfter;
    return failed;
  }

  const id = encodeURIComponent;

  return {
    event: (eventId, signal) => read(eventPath(eventId), signal),
    entries: (eventId, classId, signal) => read(`${eventPath(eventId)}/classes/${id(classId)}/entries`, signal),
    standings: (eventId, classId, signal) => read(`${eventPath(eventId)}/classes/${id(classId)}/standings`, signal),
    attempts: (eventId, phaseId, signal) => read(`${eventPath(eventId)}/phases/${id(phaseId)}/attempts`, signal),
    onCourse: (eventId, signal) => read(`${eventPath(eventId)}/oncourse`, signal),

    async listEvents(query = {}, signal) {
      const events: PublicEventSummary[] = [];
      const seen = new Set(events.map((e) => e.eventId));
      const asked = new Set<string>();
      let cursor: string | null | undefined = query.cursor;
      do {
        const params = new URLSearchParams();
        if (query.status !== undefined) params.set('status', query.status);
        if (cursor !== undefined) params.set('cursor', cursor);
        if (query.limit !== undefined) params.set('limit', String(query.limit));
        const search = params.toString();
        const page = await read<PublicEventsResponse>(`/public/events${search ? `?${search}` : ''}`, signal);
        if (page.kind !== 'ok') return page;
        const fresh = page.body.events.filter((e) => !seen.has(e.eventId));
        for (const e of fresh) seen.add(e.eventId);
        events.push(...fresh);
        if (cursor !== undefined) asked.add(cursor);
        // The paging ends at `null`; a missing or repeated cursor, or a page with nothing new, ends it too.
        const next: unknown = page.body.nextCursor;
        cursor = typeof next === 'string' && !asked.has(next) && fresh.length > 0 ? next : null;
      } while (cursor !== null);
      return { kind: 'ok', body: events };
    },
  };
}
