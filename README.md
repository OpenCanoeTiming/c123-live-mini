# c123-live-mini

Public live results for canoe slalom races timed with Canoe123: a small cloud service and a mobile-first web page for spectators at the venue and for anyone following the race remotely. It shows start lists, the athletes on course and results by class and age category, in a simple view for the public and a detailed one (gate penalties) for insiders. The organiser's on-site server pushes the data to it; the service stores it and serves the page.

> **Status: work in progress.** The production site runs the previous, race-proven line (tag [`legacy-2026`](https://github.com/OpenCanoeTiming/c123-live-mini/tree/legacy-2026) = v0.13.0, branch `legacy/2026`) and gets its data from the legacy c123-server releases. `main` has a new client look on the CSK design system, but has not yet moved to the rebuilt server: that migration is the next step of the rebuild, aimed at the spring 2027 season. Progress: [milestones](https://github.com/OpenCanoeTiming/c123-live-mini/milestones). Design: [c123-server `docs/arch`](https://github.com/OpenCanoeTiming/c123-server/tree/main/docs/arch); target contract: [c123-server `docs/arch/CONTRACTS.md`](https://github.com/OpenCanoeTiming/c123-server/blob/main/docs/arch/CONTRACTS.md) section 8.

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

- **live-mini server** (`packages/server`): Fastify, SQLite (Kysely). Takes the event data pushed by the on-site server (`/api/v1/ingest/...`, authorised by a per-event API key), keeps it, and serves the public REST API and a WebSocket under `/api/v1/events/...`. Events are created with a master password (`/api/v1/admin/...`); it has no admin page of its own.
- **live-mini client** (`packages/client`): React and Vite, styled with the CSK public design system [rvp-design-system](https://github.com/CzechCanoe/rvp-design-system) in its standalone ("satellite") variant.
- **shared** (`packages/shared`): types used by both.

In production one Node.js process serves the API, the WebSocket and the page from the same origin. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Development

Needs Node.js 20.19 or a newer 20.x (`.nvmrc`). The client depends on `@czechcanoe/rvp-design-system` from GitHub Packages: set `NODE_AUTH_TOKEN` (a token with `read:packages`) before `npm install`; see [`.npmrc.example`](.npmrc.example).

```bash
npm install
npm run dev        # shared (watch), server on http://localhost:3000, client on http://localhost:5173
npm run build
npm test
```

One package alone: `npm run dev -w @c123-live-mini/server` or `npm run dev -w @c123-live-mini/client`. Sample data: `npm run seed`.

### The new line locally

The page reads the public API (`/public/...`) and its Server-Sent Events stream from the same origin; it lists only events of the new store (events of the legacy tables are not shown). To see an event:

1. Provision it on the local database; this prints its `eventId` and its key:
   ```bash
   npm run live:provision -w @c123-live-mini/server -- --organiser "TJ Example" --name "Example slalom"
   ```
2. Start everything with `npm run dev` (the client proxies `/public` and `/ingest` to the server).
3. Point a bridge (c123-server) at `http://localhost:3000` with that event's key; it pushes to `/ingest/v2`. The event appears on http://localhost:5173 once something is pushed.

Without a bridge, `?source=fixture&fixture=<name>` runs the page on a bundled fixture (`packages/client/src/fixture/fixtures`), e.g. http://localhost:5173/?source=fixture&fixture=slalom-two-day-two-classes.

## Environment variables

| Variable | Default | Scope | Description |
|----------|---------|-------|-------------|
| `NODE_ENV` | *(empty)* | runtime | `production` turns on single-origin serving of the page and the admin safety checks. |
| `PORT` | `3000` | runtime | Server port. Railway sets it. |
| `DATABASE_PATH` | `./data/live-mini.db` | runtime | SQLite database path. On Railway, point it at the mounted volume (`/data/live-mini.db`), otherwise data is lost on redeploy. |
| `MASTER_PASSWORDS` | *(empty)* | runtime | Comma-separated admin passwords. Required in production: the server refuses to start without it. |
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
curl http://localhost:3000/api/v1/events   # {"events":[]}
```

**First event.** With `MASTER_PASSWORDS` set, create an event with the master key; the response contains the `apiKey` the on-site server uses to push data:

```bash
curl -X POST https://<your-service>/api/v1/admin/events \
  -H "Content-Type: application/json" \
  -H "X-Master-Key: <password>" \
  -d '{"eventId":"bootstrap","mainTitle":"Bootstrap"}'
```

The same call without `X-Master-Key` must return `401`.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) - design, data flow, authentication
- [docs/data-model.md](docs/data-model.md) - database schema
- [docs/api/client-api.md](docs/api/client-api.md) - the public API the page uses
- [docs/RUNBOOK.md](docs/RUNBOOK.md) - operating the service on Railway
- [packages/server/README.md](packages/server/README.md) - the server package

## Where this is going

In the rebuild, the on-site server delivers ready results and the live service only stores and relays them instead of merging Canoe123 data itself: the live-ingest contract of c123-server (`docs/arch/CONTRACTS.md` section 8). The page stays a light, public view for spectators. Kayak Cross is a later goal and not part of the current rebuild.

## License

MIT, as declared in `package.json`.
