# Architecture

live-mini is the live tier of the c123 ecosystem: the venue's on-site server (c123-server) pushes ready results to it, resource by resource, and it stores them and serves them to the public. It reads no Canoe123 XML or TCP, ranks nothing and merges no sources. The contract it implements is c123-server `docs/arch/CONTRACTS.md` §8 (live ingest §8.3, public reads and stream §8.4, credentials §8.1, organiser corrections §8.5); its definition of done is `CLIENT-OBLIGATIONS.md` Common, "live-mini-server" and "live-mini-client". This page says where each of those lives in this repository; it does not restate the contract.

## System overview

```mermaid
flowchart LR
    C123[Canoe123<br/>timing PC] -->|TCP + XML| ONSITE[c123-server<br/>venue laptop]
    ONSITE -->|bridge: PUT/DELETE /ingest/v2<br/>X-API-Key| LIVE[live-mini server<br/>cloud]
    OP[organiser or operator] -->|/admin/v1, X-Master-Key<br/>/ingest/v2/event, X-API-Key| LIVE
    LIVE -->|GET /public + SSE stream| PAGE[live-mini client<br/>browser]
```

| Component | Where | Role |
|---|---|---|
| Canoe123 | timing PC | The timing software, unchanged |
| c123-server | venue | The one interpreter of Canoe123's data; its bridge (`src/bridge`) pushes each changed resource to live |
| live-mini server (`packages/server`) | Railway | Stores what is pushed, per event; serves the public reads, the stream and the page |
| live-mini client (`packages/client`) | the spectator's browser | Hydrates from the reads, follows the stream, renders with the CSK design system |

## The server (`packages/server`)

Fastify on SQLite (Kysely, better-sqlite3). `src/app.ts` registers the security headers, `/health`, the live tier (`src/live/plugin.ts`) and, in production, the built page. Everything of the live tier is in `src/live`; its tables are the `live_*` tables (migrations 014 to 019). The tables of the previous line stay in the database untouched and are read by nothing.

| Part | Files | Contract |
|---|---|---|
| Store | `store.ts`, `seq.ts` | Every entity keyed by `(eventId, localId)`; one persisted `seq` per server, never regressing |
| Ingest v2 | `ingest-entities.ts` (classes, courses, Phases, entries), `ingest-attempts.ts` (Attempts, both `DELETE`s, the Phase replace, the classification, the on-course set), `schemas.ts`, `wrap.ts` | §8.3: idempotent `PUT`s, partial Attempt pushes, explicit `not-yet`, bare values wrapped as `known` |
| Merge | `merge.ts`, `merge.vectors.test.ts` | The invariants §8.3 lists for the live tier, nothing else; later-ingested wins; `run` never lowered; organiser corrections (§8.5) |
| Ingest unit | `unit.ts`, `standings.ts` | One request is one unit: it applies, assembles the affected Standings from the pushed `placement` (ranking nothing) and emits the stream messages of §8.3 |
| The event's state | `event-status.ts`, `calendar-status.ts` | §8.3: below |
| Event resource | `ingest-event.ts` | `PUT /ingest/v2/event` under the event's key: `name`, `details`, `status`; emits nothing |
| Image | `image.ts` | `PUT`/`DELETE` `/ingest/v2/event/image` and `/admin/v1/events/{eventId}/image`; served at `/public/events/{eventId}/image` |
| Master routes | `admin.ts`, `master-auth.ts`, `provision.ts` | §8.1: create, list, read, change and delete events; issue and revoke keys |
| Credentials | `auth.ts` (the event's key, rate limit), `master-auth.ts` | below |
| Public reads | `public-reads.ts`, `calendar.ts`, `serialise.ts` | §8.4: the calendar, the event, entries, standings, attempts, on-course; no `anomalies`, birth data by the event's setting |
| Stream | `stream.ts`, `bus.ts` | §8.4: SSE, one JSON object per default `message` event, a `heartbeat` at least every 15 s |
| Clock | `clock.ts` | Every "now" of the tier is injected |

### The two credentials

| Credential | Header | Is | May write |
|---|---|---|---|
| Master | `X-Master-Key` | One of the service's `MASTER_PASSWORDS`; no event's key | The master routes under `/admin/v1`: create, list, read, `PATCH` (name, details, state, organiser name, birth-date publication) and delete events, issue and revoke keys, the event's image. Never a results push. With no `MASTER_PASSWORDS` every master route answers `401`. |
| The event's key | `X-API-Key` | Minted with the event or issued later; shown in clear only in the answer that issues it | Everything under `/ingest/v2` for its own event, which it names by itself: the results pushes (the bridge), the event resource (name, details, state) and the image. Never a master route. A revoked key answers `403`. |

The public reads and the stream need no credential. `X-API-Key` is rate limited per key (`429` with `Retry-After`), sized for the bridge's cold-start burst.

### The event's state

An event is `upcoming`, `live`, `finished` or `official`, with the time it last changed; it starts `upcoming`. Without a person only three rules move it, applied inside the push that triggers them (`event-status.ts`): the first accepted results push makes `upcoming` `live`; a push that ends the last held race makes `live` `finished` (never a push that only creates Phases); a race running again makes `finished` `live`. Nothing moves `official` except a request. A request with either credential (`PATCH /admin/v1/events/{eventId}` or `PUT /ingest/v2/event`) sets any of the four states at any time. Pushes are accepted in every state. The calendar serves the stored state as `status` and, beside it, `receiving`: whether a results push was accepted in the last 5 minutes.

## The client (`packages/client`)

React and Vite with `@czechcanoe/rvp-design-system` in its satellite variant; wouter for routes. It owns presentation only.

| Part | Folder | Does |
|---|---|---|
| Transport | `src/transport` | `api.ts`: the public reads over an injected `fetch`, branching on `error.code` only; `handshake.ts`: open the stream, buffer by `seq`, read the event and the on-course set, discard what they already hold, apply the rest, and read a class or a Phase when the page asks for it (`want`), merging the frames that arrived meanwhile; `liveness.ts`: two missed heartbeats mark the display stale and repeat the handshake |
| Store | `src/store` | The event's resources as delivered, those of a class or Phase once read (a message for one not read, and not held, is not applied: the read made later shows it): per-field deltas, whole replaces of Standings, Courses and the on-course set, `scope.replaced`, `attempt.deleted` and `phase.deleted` |
| View-models | `src/view` | Pure selectors from the store to what the page shows (`needs.ts` says what the open view needs of the event, and so what is read): calendar, navigation and programme, results and start lists, on course with the running time, favourites. Labels by lookup, ranks only as delivered. The display-lifetime policy is `livePolicy.ts` |
| Pages | `src/live` (containers), `src/shell` and `src/components` (presentation) | The calendar and the event page; the containers wire store and view-models, the shells and components render view types and never reach the wire |
| Fixtures | `src/fixture` | The tier-3 harness and the bundled synthetic fixtures; `?source=fixture&fixture=<name>` plays one into the page |
| Clock | `src/clock.ts` | The one production `Clock`; every timer of the client goes through it |

A changed name, details, state or image comes from re-reading the calendar or the event (every 60 s); the stream carries none of them.

## Production deployment model

In production one Fastify process serves the public reads, the stream, the ingest, the master routes and the built page from the same origin. In development Vite's dev server runs on port 5173 and proxies `/public` and `/ingest` (and the legacy `/api`, which now answers `404`) to Fastify on port 3000.

```mermaid
flowchart LR
    subgraph DEV[Development: two processes]
        VITE[Vite dev :5173] -->|proxy /public /ingest| FASTIFY_DEV[Fastify :3000]
    end

    subgraph PROD[Production: single origin]
        CLIENT_PROD[Client browser] -->|HTTP + SSE| FASTIFY_PROD[Fastify PORT]
        FASTIFY_PROD --> STATIC[packages/client/dist<br/>SPA assets]
        FASTIFY_PROD --> PUBLIC[/public/*/]
        FASTIFY_PROD --> INGEST[/ingest/v2/*/]
        FASTIFY_PROD --> ADMIN[/admin/v1/*/]
    end
```

### Why single-origin

- **No CORS configuration needed**: client and server share the origin.
- **One Railway service**: one volume, one healthcheck, one billing line.
- **Relative paths**: the client reads `/public/...` with no environment-based base URL.

### Static file serving implementation

Production SPA hosting is registered in `packages/server/src/registerProductionSpa.ts`. It is only active when `NODE_ENV=production`, and only when the client `dist` directory is resolvable (default: `packages/client/dist` relative to the server package; overridable via `CLIENT_DIST_PATH`).

The registration happens inside a nested `app.register(async instance => ...)` plugin so cache headers and the 404 handler stay encapsulated from the API context. Three configuration choices:

1. **`wildcard: false`** on `@fastify/static`: the default catch-all `GET /*` handler would conflict with the API routes.
2. **`index: false`**: disables auto-serving `index.html` on `/`; the `setNotFoundHandler` handles it centrally so the SPA fallback logic is in one place.
3. **`setNotFoundHandler`** in the nested scope, for unknown paths:
   - If the URL is under `/api`, `/public` or `/ingest`, return a **JSON 404** (so client-side API error handling is predictable).
   - If the method is not GET/HEAD, return a JSON 404.
   - If the request does not accept `text/html` (a stale hashed asset fetched by the page, for example), return a JSON 404.
   - Otherwise, serve `index.html` so the client-side router can handle the route.

Cache headers:

- `index.html` → `no-store, max-age=0` (the SPA shell should always be fresh)
- Hashed assets (`index-X3H2G8hJ.js` etc.) → `public, max-age=31536000, immutable`

### Security headers

`@fastify/helmet` is registered first in `createApp` (`securityHeaders.ts`), so every route carries the headers:

- `Content-Security-Policy`: `default-src`, `script-src`, `style-src`, `font-src`, `img-src` and `connect-src` are `'self'`. `connect-src 'self'` covers the public reads and the event stream (same origin); there is no WebSocket source. `object-src 'none'`, `base-uri` and `form-action` `'self'`, `frame-ancestors 'none'`.
- No inline style or script is allowed. The built client was checked: `index.html` has one external module script and no `style` attribute; the design system sets styles through the CSSOM (`element.style`), which `style-src` does not restrict.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and helmet's other defaults.
- `Strict-Transport-Security` (`max-age=15552000; includeSubDomains`) only when `NODE_ENV=production`.

The public stream hijacks its reply and writes its head itself, so hooks do not reach it: it copies the headers set on the reply before the hijack into its own `writeHead`. `tests/live/security-headers.test.ts` fails when the page, a hashed asset, a public read or the stream lacks a header.

### Master routes in production

When `NODE_ENV=production`, the server **refuses to start** if `MASTER_PASSWORDS` is empty, so a public URL is never deployed without its master credential. In development an empty list leaves every master route answering `401`; events are then provisioned with the local CLI (`npm run live:provision -w @c123-live-mini/server`).

The same app factory (`createApp` in `app.ts`) is used in both modes; in development `registerProductionSpa` is a no-op.

## Testing

How the tiers of `TEST-ARCHITECTURE.md` are met here, the guards and the two local checks against a recording: [TESTING.md](TESTING.md).

## History

The previous line (tag `legacy-2026`, branch `legacy/2026`) parsed Canoe123's XML itself, merged it with the TCP feed, ranked, judged the event's lifecycle and served a WebSocket under `/api/v1`. Live-mini 1.x deleted it from `main`. Its design is kept in `docs/data-model.md` and `docs/api/client-api.md`, as history, and its specifications (`specs/`) in the tag `legacy-2026`.
