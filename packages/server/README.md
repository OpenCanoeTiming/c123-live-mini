# @c123-live-mini/server

The live-mini server: the live tier of the c123 contract (c123-server `docs/arch/CONTRACTS.md` §8). It stores what the on-site server's bridge pushes under `/ingest/v2`, serves the public reads under `/public` and a Server-Sent Events stream per event, and offers the master routes under `/admin/v1`. Everything of the tier is in `src/live`.

```bash
npm run dev -w @c123-live-mini/server         # tsx watch on src/index.ts
npm run build -w @c123-live-mini/server
npm run typecheck -w @c123-live-mini/server
npm run test -w @c123-live-mini/server
npm run live:provision -w @c123-live-mini/server -- --organiser "<name>" --name "<event name>" [--birth-date-publication none|year|full]
```

Environment variables, the routes and the two credentials: the root [README](../../README.md), [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) and [docs/RUNBOOK.md](../../docs/RUNBOOK.md).
