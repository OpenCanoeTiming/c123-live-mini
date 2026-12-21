/**
 * The master routes of live-mini (CONTRACTS 8.1, 8.3) over an injected `fetch`.
 *
 * The password is asked for at each call: while there is none, nothing leaves (`no-password`).
 * Every call resolves to a result, never throws; of an error body `error.code`, `message` and `details` are read.
 */
import type { Clock } from '@czechcanoe/rvp-design-system';
import { withReadLimit } from '../transport/readLimit';
import type {
  AdminEventCreate,
  AdminEventCreateResponse,
  AdminEventPatch,
  AdminEventResponse,
  AdminEventsResponse,
  AdminKey,
  ErrorCode,
} from '@opencanoetiming/c123-contract';

export type AdminFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string | Blob; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type AdminResult<T> =
  | { kind: 'ok'; body: T }
  /** A `401`: the password is not one of the service's. */
  | { kind: 'unauthorized' }
  | { kind: 'not-found' }
  | { kind: 'failed'; status: number; code: ErrorCode | null; reason: string | null }
  | { kind: 'network' }
  /** No password was entered; nothing was sent. */
  | { kind: 'no-password' };

export interface AdminApi {
  list(): Promise<AdminResult<AdminEventsResponse>>;
  create(body: AdminEventCreate): Promise<AdminResult<AdminEventCreateResponse>>;
  patch(eventId: string, body: AdminEventPatch): Promise<AdminResult<AdminEventResponse>>;
  remove(eventId: string): Promise<AdminResult<null>>;
  issueKey(eventId: string): Promise<AdminResult<AdminKey>>;
  revokeKey(eventId: string, keyId: string): Promise<AdminResult<null>>;
  setImage(eventId: string, image: Blob): Promise<AdminResult<{ imageUrl: string }>>;
  removeImage(eventId: string): Promise<AdminResult<null>>;
}

/** The API's own words for a refusal: its message and the fields it names, as it answered them. */
function errorReason(body: unknown): string | null {
  const error = (body as { error?: { message?: unknown; details?: unknown } } | null)?.error;
  if (!error) return null;
  const parts: string[] = [];
  if (typeof error.message === 'string' && error.message) parts.push(error.message);
  if (Array.isArray(error.details)) {
    const fields = error.details
      .filter((d): d is { field: string; issue: string } => typeof d?.field === 'string' && typeof d?.issue === 'string')
      .map((d) => `${d.field}: ${d.issue}`);
    if (fields.length) parts.push(`(${fields.join(', ')})`);
  }
  return parts.length ? parts.join(' ') : null;
}

function errorCode(body: unknown): ErrorCode | null {
  const code = ((body as { error?: { code?: unknown } } | null)?.error ?? {}).code;
  return typeof code === 'string' ? (code as ErrorCode) : null;
}

/**
 * With a `clock`, the list read has the time limit of the public reads (`READ_TIMEOUT_MS`): one that
 * passes it is aborted and is a `network` result. Writes have none: one that is slow may still land.
 */
export function createAdminApi(options: { fetch: AdminFetch; password: () => string | null; baseUrl?: string; clock?: Clock }): AdminApi {
  const { fetch, password, baseUrl = '', clock } = options;

  function call<T>(method: string, path: string, payload?: { json: unknown } | { image: Blob }): Promise<AdminResult<T>> {
    if (!clock || method !== 'GET') return send<T>(method, path, payload);
    return withReadLimit<AdminResult<T>>(clock, undefined, { kind: 'network' }, (signal) => send<T>(method, path, payload, signal));
  }

  async function send<T>(method: string, path: string, payload?: { json: unknown } | { image: Blob }, signal?: AbortSignal): Promise<AdminResult<T>> {
    const key = password();
    if (!key) return { kind: 'no-password' };
    const headers: Record<string, string> = { 'X-Master-Key': key, Accept: 'application/json' };
    let body: string | Blob | undefined;
    if (payload && 'json' in payload) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(payload.json);
    } else if (payload) {
      headers['Content-Type'] = payload.image.type;
      body = payload.image;
    }
    let response;
    let answer: unknown;
    try {
      response = await fetch(baseUrl + path, { method, headers, body, signal });
      answer = await response.json().catch(() => null);
    } catch {
      return { kind: 'network' };
    }
    if (response.ok) return { kind: 'ok', body: answer as T };
    if (response.status === 401) return { kind: 'unauthorized' };
    const code = errorCode(answer);
    if (response.status === 404 && code === 'event-not-found') return { kind: 'not-found' };
    return { kind: 'failed', status: response.status, code, reason: errorReason(answer) };
  }

  const event = (eventId: string): string => `/admin/v1/events/${encodeURIComponent(eventId)}`;
  return {
    list: () => call('GET', '/admin/v1/events'),
    create: (json) => call('POST', '/admin/v1/events', { json }),
    patch: (eventId, json) => call('PATCH', event(eventId), { json }),
    remove: (eventId) => call('DELETE', event(eventId)),
    issueKey: (eventId) => call('POST', `${event(eventId)}/keys`),
    revokeKey: (eventId, keyId) => call('DELETE', `${event(eventId)}/keys/${encodeURIComponent(keyId)}`),
    setImage: (eventId, image) => call('PUT', `${event(eventId)}/image`, { image }),
    removeImage: (eventId) => call('DELETE', `${event(eventId)}/image`),
  };
}
