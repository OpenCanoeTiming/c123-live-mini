/**
 * @vitest-environment node
 *
 * The public reads (CONTRACTS §8.4) and their errors (§1.4), with a fake
 * `fetch` typed by the contract package.
 */
import { describe, expect, it } from 'vitest';
import type { ErrorEnvelope, PublicEventsResponse, PublicEventSummary } from '@opencanoetiming/c123-contract';
import { createTestClock } from '@czechcanoe/rvp-design-system';
import { READ_TIMEOUT_MS } from '../view/livePolicy';
import { createPublicApi, type FetchLike, type FetchResponse } from './api';

function summary(eventId: string): PublicEventSummary {
  return { eventId, organiserName: 'TJ Test', name: eventId, subtitle: null, venue: null, dateRange: null, status: 'upcoming', receiving: false, imageUrl: null };
}

function respond(status: number, body: PublicEventsResponse | ErrorEnvelope | null, headers: Record<string, string> = {}): FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  };
}

/** An error envelope whose `message` records every read (§1.4: only `code` is read). */
function envelope(code: 'event-not-found' | 'class-not-found' | 'phase-not-found' | 'rate-limited', reads: string[]): ErrorEnvelope {
  const error = { code } as { code: typeof code; message: string };
  Object.defineProperty(error, 'message', {
    enumerable: true,
    get() {
      reads.push(code);
      return 'reworded at any time';
    },
  });
  return { error };
}

function fakeFetch(answer: (url: string) => FetchResponse | Promise<FetchResponse>) {
  const urls: string[] = [];
  const fetch: FetchLike = async (url) => {
    urls.push(url);
    return answer(url);
  };
  return { fetch, urls };
}

describe('calendar: listEvents pages with cursor until nextCursor is null (§8.4; CO L311)', () => {
  const pages: Record<string, PublicEventsResponse> = {
    '': { asOfSeq: 10, events: [summary('e1'), summary('e2')], nextCursor: 'c1' },
    c1: { asOfSeq: 11, events: [summary('e3')], nextCursor: 'c2' },
    c2: { asOfSeq: 12, events: [summary('e4')], nextCursor: null },
  };
  const server = () =>
    fakeFetch((url) => {
      const query = new URL(url, 'http://x').searchParams;
      return respond(200, pages[query.get('cursor') ?? '']!);
    });

  it('follows nextCursor to the last page and asks no further', async () => {
    const { fetch, urls } = server();
    const result = await createPublicApi({ fetch }).listEvents({ status: 'live', limit: 2 });
    expect(result).toEqual({ kind: 'ok', body: ['e1', 'e2', 'e3', 'e4'].map(summary) });
    expect(urls).toHaveLength(3);
    const queries = urls.map((u) => {
      const url = new URL(u, 'http://x');
      return [url.pathname, url.searchParams.get('status'), url.searchParams.get('limit'), url.searchParams.get('cursor')];
    });
    expect(queries).toEqual([
      ['/public/events', 'live', '2', null],
      ['/public/events', 'live', '2', 'c1'],
      ['/public/events', 'live', '2', 'c2'],
    ]);
  });

  it('starts at the given cursor', async () => {
    const { fetch, urls } = server();
    const result = await createPublicApi({ fetch }).listEvents({ cursor: 'c2' });
    expect(result).toEqual({ kind: 'ok', body: [summary('e4')] });
    expect(urls).toEqual(['/public/events?cursor=c2']);
  });

  it('an empty list is an answer, not an error', async () => {
    const { fetch } = fakeFetch(() => respond(200, { asOfSeq: 1, events: [], nextCursor: null }));
    expect(await createPublicApi({ fetch }).listEvents()).toEqual({ kind: 'ok', body: [] });
  });

  it('prefixes the base URL', async () => {
    const { fetch, urls } = fakeFetch(() => respond(200, { asOfSeq: 1, events: [], nextCursor: null }));
    await createPublicApi({ fetch, baseUrl: 'https://live.example' }).listEvents();
    expect(urls).toEqual(['https://live.example/public/events']);
  });
});

describe('calendar: paging ends where the server stops giving anything new (#365)', () => {
  const page = (events: string[], nextCursor: string | null | undefined) => ({ asOfSeq: 1, events: events.map(summary), nextCursor });
  const serve = (answer: (cursor: string | null) => unknown) => {
    let reads = 0;
    const { fetch, urls } = fakeFetch((url) => {
      // A paging that does not end would never return: fail the read instead of hanging the suite.
      if (++reads > 20) throw new Error('paged for ever');
      return respond(200, answer(new URL(url, 'http://x').searchParams.get('cursor')));
    });
    return { fetch, urls };
  };

  it.each([
    ['a cursor that repeats', (c: string | null) => (c === null ? page(['e1'], 'c1') : c === 'c1' ? page(['e2'], 'c1') : page(['e9'], null)), ['e1', 'e2']],
    ['a page with nothing new', (c: string | null) => (c === null ? page(['e1', 'e2'], 'c1') : page(['e1', 'e2'], 'c2')), ['e1', 'e2']],
    ['a page without nextCursor', (c: string | null) => (c === null ? page(['e1'], 'c1') : page(['e2'], undefined)), ['e1', 'e2']],
  ])('%s ends the paging with what was read', async (_name, answer, ids) => {
    const { fetch, urls } = serve(answer);
    const result = await createPublicApi({ fetch }).listEvents();
    expect(result).toEqual({ kind: 'ok', body: ids.map(summary) });
    expect(urls.length).toBeLessThanOrEqual(3);
  });
});

describe('errors: only error.code is read (§1.4; CO L32, L310)', () => {
  it('turns the three not-found codes into typed results', async () => {
    const reads: string[] = [];
    const { fetch } = fakeFetch((url) => {
      if (url.endsWith('/attempts')) return respond(404, envelope('phase-not-found', reads));
      if (url.endsWith('/entries') || url.endsWith('/standings')) return respond(404, envelope('class-not-found', reads));
      return respond(404, envelope('event-not-found', reads));
    });
    const api = createPublicApi({ fetch });
    expect(await api.event('e1')).toEqual({ kind: 'not-found', code: 'event-not-found' });
    expect(await api.onCourse('e1')).toEqual({ kind: 'not-found', code: 'event-not-found' });
    expect(await api.entries('e1', 'K1M')).toEqual({ kind: 'not-found', code: 'class-not-found' });
    expect(await api.standings('e1', 'K1M')).toEqual({ kind: 'not-found', code: 'class-not-found' });
    expect(await api.attempts('e1', 'K1M_BR1')).toEqual({ kind: 'not-found', code: 'phase-not-found' });
    expect(reads).toEqual([]);
  });

  it('another code is a failed read carrying the code, and its message is not read', async () => {
    const reads: string[] = [];
    const { fetch } = fakeFetch(() => respond(429, envelope('rate-limited', reads)));
    expect(await createPublicApi({ fetch }).event('e1')).toEqual({ kind: 'failed', status: 429, code: 'rate-limited' });
    expect(reads).toEqual([]);
  });

  it('a body without an envelope is a failed read with no code', async () => {
    const { fetch } = fakeFetch(() => respond(502, null));
    expect(await createPublicApi({ fetch }).event('e1')).toEqual({ kind: 'failed', status: 502, code: null });
  });

  it('a network error is a result, not an exception', async () => {
    const fetch: FetchLike = () => Promise.reject(new TypeError('Failed to fetch'));
    const api = createPublicApi({ fetch });
    await expect(api.event('e1')).resolves.toEqual({ kind: 'network' });
    await expect(api.listEvents()).resolves.toEqual({ kind: 'network' });
  });

  it('a calendar page that fails ends the paging with that result', async () => {
    const reads: string[] = [];
    let n = 0;
    const { fetch, urls } = fakeFetch(() =>
      n++ === 0
        ? respond(200, { asOfSeq: 1, events: [summary('e1')], nextCursor: 'c1' })
        : respond(429, envelope('rate-limited', reads)),
    );
    expect(await createPublicApi({ fetch }).listEvents()).toEqual({ kind: 'failed', status: 429, code: 'rate-limited' });
    expect(urls).toHaveLength(2);
    expect(reads).toEqual([]);
  });
});

describe('read paths (§8.4)', () => {
  it('reads each resource of an event at its public path', async () => {
    const { fetch, urls } = fakeFetch(() => respond(404, { error: { code: 'event-not-found', message: '' } }));
    const api = createPublicApi({ fetch });
    await api.event('evt 1');
    await api.entries('evt 1', 'K1M');
    await api.standings('evt 1', 'K1M');
    await api.attempts('evt 1', 'K1M_BR1');
    await api.onCourse('evt 1');
    expect(urls).toEqual([
      '/public/events/evt%201',
      '/public/events/evt%201/classes/K1M/entries',
      '/public/events/evt%201/classes/K1M/standings',
      '/public/events/evt%201/phases/K1M_BR1/attempts',
      '/public/events/evt%201/oncourse',
    ]);
  });
});

describe('a 2xx whose body is not JSON is a failed read (#364)', () => {
  const html = (): FetchResponse => ({
    ok: true,
    status: 200,
    json: async () => Promise.reject(new SyntaxError('Unexpected token <')),
  });

  it('on the event read', async () => {
    const { fetch } = fakeFetch(() => html());
    expect(await createPublicApi({ fetch }).event('e1')).toEqual({ kind: 'failed', status: 200, code: null });
  });

  it('on the calendar read, the first page', async () => {
    const { fetch } = fakeFetch(() => html());
    expect(await createPublicApi({ fetch }).listEvents()).toEqual({ kind: 'failed', status: 200, code: null });
  });
});

describe('a read that never answers has a time limit (#364)', () => {
  const hang: FetchLike = () => new Promise(() => {});

  it('the calendar read is a network failure after READ_TIMEOUT_MS on the Clock', async () => {
    const clock = createTestClock({ now: 0 });
    const result = createPublicApi({ fetch: hang, clock }).listEvents();
    clock.advance(READ_TIMEOUT_MS - 1);
    let settled = false;
    void result.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    clock.advance(1);
    expect(await result).toEqual({ kind: 'network' });
  });

  it('aborts the request it gave up on', async () => {
    const clock = createTestClock({ now: 0 });
    let signal: AbortSignal | undefined;
    const fetch: FetchLike = (_url, init) => {
      signal = init?.signal;
      return new Promise(() => {});
    };
    const result = createPublicApi({ fetch, clock }).event('e1');
    clock.advance(READ_TIMEOUT_MS);
    await result;
    expect(signal?.aborted).toBe(true);
  });
});

describe('a 429 carries Retry-After in seconds (CONTRACTS §1.4, §8.4; CO R-39)', () => {
  const answer = (headers: Record<string, string>) => fakeFetch(() => respond(429, envelope('rate-limited', []), headers));

  it('the read is failed with the wait in seconds', async () => {
    const { fetch } = answer({ 'retry-after': '7' });
    expect(await createPublicApi({ fetch }).event('e1')).toEqual({ kind: 'failed', status: 429, code: 'rate-limited', retryAfter: 7 });
  });

  it('the calendar read carries it too', async () => {
    const { fetch } = answer({ 'retry-after': '3' });
    expect(await createPublicApi({ fetch }).listEvents()).toEqual({ kind: 'failed', status: 429, code: 'rate-limited', retryAfter: 3 });
  });

  it('a missing or unusable header carries no wait', async () => {
    for (const headers of [{}, { 'retry-after': 'soon' }, { 'retry-after': '-4' }]) {
      const result = await createPublicApi({ fetch: answer(headers).fetch }).event('e1');
      expect(result).toEqual({ kind: 'failed', status: 429, code: 'rate-limited' });
      expect('retryAfter' in result).toBe(false);
    }
  });
});
