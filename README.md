# c123-live-mini

Public live results for canoe slalom races timed with Canoe123: a small cloud service and a mobile-first web page for spectators at the venue and for anyone following the race remotely. It shows start lists, the athletes on course and results by class and age category, in a simple view for the public and a detailed one (gate penalties) for insiders. The organiser's on-site server pushes the data to it; the service stores it and serves the page.

> **Compatibility:** this release receives from the bridge of [c123-server](https://github.com/OpenCanoeTiming/c123-server) 2.x and serves the live tier of the contract package `@opencanoetiming/c123-contract` 0.6.0 ([`CONTRACTS.md`](https://github.com/OpenCanoeTiming/c123-server/blob/main/docs/arch/CONTRACTS.md) section 8). The previous line, fed by the legacy c123-server releases (releases up to v0.13.0, tag [`legacy-2026`](https://github.com/OpenCanoeTiming/c123-live-mini/tree/legacy-2026)), is the branch [`legacy/2026`](https://github.com/OpenCanoeTiming/c123-live-mini/tree/legacy/2026).

## How it fits with the other projects

[OpenCanoeTiming](https://github.com/OpenCanoeTiming) is a set of open-source tools that work alongside Canoe123, the timing software used at canoe slalom races in Czechia.

```text
Canoe123 (timing software on the timing PC)
   │  live TCP feed + XML results file
   ▼
c123-server              venue laptop: the single source of truth for the clients
   ├──► c123-scoreboard      big screens and LED walls at the venue
   ├──► c123-penalty-check   tablets for checking and correcting gate penalties
   └──► c123-live-mini       public live results on the internet

timing-design-system     shared styles for the server's admin page, penalty-check and the XML tools
c123-xml-tools           standalone browser tools for Canoe123 XML files
```

## How it works

- **live-mini server** (`packages/server`): Fastify, SQLite (Kysely). It stores what the on-site server's bridge pushes, one resource at a time (`PUT`/`DELETE /ingest/v2/...`, authorised by the event's key), and serves it: the public reads under `/public/...` and a Server-Sent Events stream per event. It reads no Canoe123 data, ranks nothing and merges nothing: standings are assembled from the placements the venue pushes. Events are created and configured over its API with the master credential (`/admin/v1/...`); name, details, state and image can also be set with the event's key. It has no admin page of its own.
- **live-mini client** (`packages/client`): React and Vite, styled with the CSK public design system [rvp-design-system](https://github.com/CzechCanoe/rvp-design-system) in its standalone ("satellite") variant. It hydrates from the public reads, follows the stream, and renders the calendar, start lists, results by class and age category, and who is on course.

**An event** is one timing file at the venue: one live event with its own key. It is `upcoming` when created, becomes `live` with its first results and `finished` when its races are over, and `official` only when a person says so (CONTRACTS 8.3). A weekend that the timing runs as several files is several live events, each with its own key.

In production one Node.js process serves the API, the stream and the page from the same origin. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); tests and the two local checks against a recording: [docs/TESTING.md](docs/TESTING.md); operating it: [docs/RUNBOOK.md](docs/RUNBOOK.md).

## Development

Needs Node.js 20.19 or a newer 20.x (`.nvmrc`). `@opencanoetiming/c123-contract` and `@czechcanoe/rvp-design-system` come from GitHub Packages: set `NODE_AUTH_TOKEN` (a token with `read:packages`, e.g. `NODE_AUTH_TOKEN=$(gh auth token)`) before `npm ci`; see [`.npmrc.example`](.npmrc.example).

```bash
npm ci
npm run dev        # server on http://localhost:3000, client on http://localhost:5173
npm run build
npm test           # vitest, server and client
npm run lint -w @c123-live-mini/client   # the Clock rule
```

One package alone: `npm run dev -w @c123-live-mini/server` or `npm run dev -w @c123-live-mini/client`.

### The new line locally

The page reads the public API (`/public/...`) and its stream from the same origin. To see an event:

1. Provision it on the local database; this prints its `eventId` and its key:
   ```bash
   npm run live:provision -w @c123-live-mini/server -- --organiser "TJ Example" --name "Example slalom"
   ```
   Or start the server with `MASTER_PASSWORDS=<secret>` and create it over HTTP (`POST http://localhost:3000/admin/v1/events`, see [docs/RUNBOOK.md](docs/RUNBOOK.md)); the dev client does not proxy `/admin`.
2. Start everything with `npm run dev` (the client proxies `/public` and `/ingest` to the server).
3. Point a bridge (c123-server) at `http://localhost:3000` with that event's key; it pushes to `/ingest/v2`. The event is listed on http://localhost:5173 from the start, as `upcoming`, and goes `live` with its first results.

Without a bridge, `?source=fixture&fixture=<name>` runs the page on a bundled fixture (`packages/client/src/fixture/fixtures`), e.g. http://localhost:5173/?source=fixture&fixture=slalom-two-day-two-classes.

### The two local checks

Against a recording replayed through c123-server's dev environment, not in CI (the recordings are not public): `npm run check:live` compares the public reads with the on-site reads, `npm run check:race` compares what the open client shows with the on-site server. Recipes: `CLAUDE.md`.

## Environment variables

| Variable | Default | Scope | Description |
|----------|---------|-------|-------------|
| `NODE_ENV` | *(empty)* | runtime | `production` turns on single-origin serving of the page, HSTS, and the start check of `MASTER_PASSWORDS`. |
| `PORT` | `3000` | runtime | Server port. Railway sets it. |
| `DATABASE_PATH` | `./data/live-mini.db` | runtime | SQLite database path. On Railway, point it at the mounted volume (`/data/live-mini.db`), otherwise data is lost on redeploy. |
| `MASTER_PASSWORDS` | *(empty)* | runtime | Comma-separated master credentials, sent as `X-Master-Key` on `/admin/v1`. Empty: every master route answers `401`. Required in production: the server refuses to start without it. |
| `CLIENT_DIST_PATH` | *(auto)* | runtime | Where the built page is; defaults to `packages/client/dist`. |
| `LOG_LEVEL` | `info` | runtime | Fastify logger level. |
| `NODE_AUTH_TOKEN` | *(empty)* | build | GitHub Packages token with `read:packages`, needed at install and build time (locally, CI, Railway build). |

## Deployment

The service runs on [Railway](https://railway.app/) as one Nixpacks-built Node.js service (`railway.toml`, `nixpacks.toml`). Two environments watch two branches: `staging` (work in progress, may be reset) and `production` (released by fast-forward). `main` deploys nothing. Each environment has its own volume at `/data` and its own `MASTER_PASSWORDS`. Operations, smoke tests and troubleshooting: [docs/RUNBOOK.md](docs/RUNBOOK.md).

**Local production check** before pushing:

```bash
npm run build
NODE_ENV=production MASTER_PASSWORDS=test PORT=3000 node packages/server/dist/index.js
curl http://localhost:3000/health          # {"status":"ok"}
curl http://localhost:3000/public/events   # {"asOfSeq":0,"events":[],"nextCursor":null}
```

**First event.** With `MASTER_PASSWORDS` set, create an event with the master credential; the answer carries the event and its first key (`key.apiKey`, in clear this once), which the on-site server uses to push:

```bash
curl -X POST https://<your-service>/admin/v1/events \
  -H "Content-Type: application/json" \
  -H "X-Master-Key: <password>" \
  -d '{"organiserName":"TJ Example","name":"Example slalom"}'
```

The same call without `X-Master-Key` returns `401`. Everything else about events and keys: [docs/RUNBOOK.md](docs/RUNBOOK.md), "Running the new line".

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) - the parts of the server and the client, the two credentials, the event's state
- [docs/TESTING.md](docs/TESTING.md) - the tiers, the guards, the two local checks
- [docs/RUNBOOK.md](docs/RUNBOOK.md) - operating the service on Railway; creating and configuring events, keys, bridges
- [c123-server `docs/arch`](https://github.com/OpenCanoeTiming/c123-server/tree/main/docs/arch) - the design and the contract (normative)
- History of the previous line: `specs/`, [docs/data-model.md](docs/data-model.md), [docs/api/client-api.md](docs/api/client-api.md)

## Scope

The live site is a light public view for spectators of canoe slalom. Kayak Cross on live is a later goal and not part of the current rebuild.

## License

live-mini is [MIT](LICENSE). The design system it bundles (`@czechcanoe/rvp-design-system`) is MIT from 2.4.2. Its fonts (Barlow Semi Condensed, IBM Plex Sans, IBM Plex Mono) are under the SIL Open Font License 1.1. The logo of the Czech canoe union is covered by neither licence.

The licence texts of what the built client bundles are in [THIRD-PARTY-NOTICES.md](packages/client/public/THIRD-PARTY-NOTICES.md), which the build serves at `/THIRD-PARTY-NOTICES.md`. The design system is read from GitHub Packages, which needs a token (`NODE_AUTH_TOKEN`) even for a public package.
