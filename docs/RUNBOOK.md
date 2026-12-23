# Operations Runbook

Quick-reference operations guide for running c123-live-mini on Railway. Read this first when you come back to the project after a break, or when something is broken in production.

For deep architecture see [ARCHITECTURE.md](ARCHITECTURE.md). For historical debugging stories see [../DEVLOG.md](../DEVLOG.md).

---

## Environments

| Environment | Branch watched | URL | Railway env name | Status |
|---|---|---|---|---|
| **staging** | `staging` | https://c123-live-mini-staging.up.railway.app | `staging` | ✅ live |
| **production** | `production` | https://c123-live-mini.up.railway.app | `production` | ✅ live |

**Auto-deploy flow:** a push to `staging` deploys staging at once: GitHub Actions CI (`.github/workflows/ci.yml`) runs on pushes and pull requests to `main` and `production` only, so no check runs on `staging` and nothing waits for one (seen on 2026-12-04, #303). Run CI where it runs: bring to `staging` only a commit whose CI run on `main` is green. `main` is the clean PR-merged trunk and does **not** trigger any deploy. Production deploys from the `production` branch only. Standard promotion path: feature branch → PR → `main` → fast-forward to `production` (release PR or direct ff). Nothing on `staging` is considered authoritative; during the rebuild it is never force-pushed (bring it to `main` by a merge, see "Hosted check of the new line on staging").

Railway has **Wait for CI = ON** (`checkSuites`) on both environments. On `production` CI runs, so a failed CI check blocks the deploy; on `staging` there is no check to wait for.

**Serverless sleep:** enabled. After ~10 min of no traffic, the container sleeps. First request after sleep has cold-start latency ~5–10 s (Nixpacks wake + Node boot + SQLite open). During a live race this is a non-issue because traffic is continuous.

---

## Smoke test checklist

Copy-paste to verify staging after any deploy:

```bash
URL="https://c123-live-mini-staging.up.railway.app"

# 1. Health
curl -sS -w "\nHTTP %{http_code}\n" "$URL/health"
# expect: {"status":"ok"} + HTTP 200

# 2. SPA shell (browser-like)
curl -sS -H 'Accept: text/html' -I "$URL/" | grep -iE "HTTP|cache-control|content-type"
# expect: HTTP 200, content-type text/html, cache-control: no-store, max-age=0

# 3. SPA client-side route fallback
curl -sS -H 'Accept: text/html' -I "$URL/events/live-mini" | grep -i "HTTP"
# expect: HTTP 200

# 4. Public calendar
curl -sS -w "\nHTTP %{http_code}\n" "$URL/public/events"
# expect: {"asOfSeq":…,"events":[…],"nextCursor":…} + HTTP 200

# 5. Unknown API route → JSON 404
curl -sS -w "\nHTTP %{http_code}\n" "$URL/public/nonexistent"
# expect: a JSON error body + HTTP 404

# 6. Stale asset fallback guard (regression test for #121 review)
curl -sS -H 'Accept: */*' -w "\nHTTP %{http_code}\n" "$URL/assets/index-STALE123.js"
# expect: JSON 404, NOT HTML

# 7. Master credential enforcement
curl -sS -X POST -H "Content-Type: application/json" \
  -d '{"organiserName":"Test","name":"Test"}' \
  -w "\nHTTP %{http_code}\n" "$URL/admin/v1/events"
# expect: {"error":{"code":"unauthorized",…}} + HTTP 401 (no X-Master-Key header)
```

---

## Hosted check of the new line on staging

How the rebuild's line gets onto `staging`, how an event is created there and how the tier-4 checks run against the hosted service (#303). It never touches `production`, a Railway setting, variable, volume or domain, and changes no Railway state by command: the only deploy is the one the host starts by itself after the push of step 1.

**1. Bring `staging` to `main`.** `staging` is not an ancestor of `main`, so merge `main` into it with `main`'s tree, without force:

```bash
git fetch origin
C=$(git commit-tree 'origin/main^{tree}' -p origin/staging -p origin/main -m "chore: bring staging to main")
git diff --stat $C origin/main   # prints nothing: the merge has main's tree
git push origin $C:refs/heads/staging
```

Only a `main` commit whose CI run is green (no CI runs on `staging`, see "Environments"). Railway deploys the push by itself. Watch it read-only: the build log has no `401`/`403` at `npm ci` (the project variable `NODE_AUTH_TOKEN` reads `@opencanoetiming` and `@czechcanoe`), the deploy log lists the migrations it applied and `Server listening`, and `/health` answers 200. The legacy tables stay in the database untouched; since #301 nothing reads them.

**2. Provision one event** in the service's shell (Railway CLI logged in, `railway link` to project `skvs-live-mini`, environment `staging`). It runs the same command as locally on the service's own database (`DATABASE_PATH=/data/live-mini.db` is set there) and prints `eventId`, `organiserId` and the key:

```bash
railway ssh --service c123-live-mini --environment staging -- \
  "cd /app && npm run -s live:provision -w @c123-live-mini/server -- --organiser 'TEST <issue>' --name 'TEST <what it checks>'" > <tmp>/provision.txt
```

Name a test event so that it reads as a test. Keep the key out of GitHub (issue comments, PRs, logs you paste, files in the repository): it is the event's write credential, so the output goes to a temporary directory outside the checkout. `live:provision` runs `tsx`, a dev dependency; it works because the built image keeps dev dependencies. If the build ever prunes them, run the compiled CLI instead: `node packages/server/dist/live/provision-cli.js --organiser … --name …`. The service may be asleep (serverless sleep); `curl $URL/health` wakes it.

Or provision it over HTTP with the service's master credential (one of its `MASTER_PASSWORDS`, sent as `X-Master-Key`; CONTRACTS 8.1). The answer carries the event and its first key in clear, this once; it goes to the same temporary directory:

```bash
curl -s -X POST "$URL/admin/v1/events" -H "X-Master-Key: $MASTER" -H 'Content-Type: application/json' \
  -d '{"organiserName":"TEST <issue>","name":"TEST <what it checks>"}' > <tmp>/provision.json
```

`event.eventId` and `key.apiKey` are the `eventId` and the key. `GET $URL/admin/v1/events` lists the events with their keys by `keyId`, never a key in clear; `DELETE $URL/admin/v1/events/<eventId>` removes a test event with everything stored under it. Keep the master credential out of GitHub like the key; a service with no `MASTER_PASSWORDS` answers `401` on every master route.

**3. Feed it and check it.** The recipes of CLAUDE.md ("Check against a recording", "Check on a recording with the client open") with the staging address in place of the local service; nothing else changes. One event serves both checks: start `check:race` on the empty event, then the replay, then `check:live` with the replay's on-site and player ports:

```bash
URL=https://c123-live-mini-staging.up.railway.app
npm run check:race -- --live $URL --event <eventId> --state-dir <tmp>/state                                  # own terminal
(cd ../c123-server && node scripts/dev-env.mjs --recording 2026-04-18-jarni-so-odp --speed 15 --state-dir <tmp>/state --live-url $URL --live-key <key>)
npm run check:live -- --onsite http://127.0.0.1:<onsite port> --live $URL --event <eventId> --player http://127.0.0.1:<control port>
```

**4. The stream through the host.** A heartbeat frame comes every 15 s and carries `serverTime`; through the host's proxy each one must arrive within about 2 s of it, also through long idle stretches (a proxy that buffers or cuts idle connections shows here; `date +%3N` is GNU, on macOS use `gdate`):

```bash
curl -sN -H 'Accept: text/event-stream' "$URL/public/events/<eventId>/stream" \
  | while IFS= read -r l; do [ -n "$l" ] && printf '%s %s\n' "$(date -u +%H:%M:%S.%3N)" "$l"; done
```

The JSON read (`$URL/public/events/<eventId>`) answers once and closes: it is no stream, and a measurement taken against it must fail.

The host closes every HTTP request after 15 minutes, also one that keeps transferring data (Railway, Public Networking "Specs & Limits"), so a stream ends about 15 minutes after it was opened. An open page notices the end at once, opens the stream again and reads the event again (CONTRACTS 8.4); measured on 2026-12-04 the on-course panel was marked stale for about 2 s and the page was back after 3 s, without a reload (#303). A measurement of idle stretches therefore opens its own stream at the start of the stretch and keeps it shorter than 15 minutes. The route sends the stream whatever the `Accept` header says.

---

## Railway access & secrets

### Where the Railway token lives

> ⚠️ **Verified 2026-09-15 — the token is a WORKSPACE API token, not a project token.** Earlier
> versions of this doc were wrong on several points; the facts below are confirmed against the live API.

The token is a **workspace API token** (workspace `jakubbican's Projects`), full read/write to that
workspace's projects. Treat it like a password — do **not** commit it. How to use it:

| Aspect | Value |
|---|---|
| Env var | `RAILWAY_API_TOKEN` (NOT `RAILWAY_TOKEN` — that's for project-scoped tokens, which this isn't) |
| HTTP header | `Authorization: Bearer <token>` |
| GraphQL endpoint | `https://backboard.railway.com/graphql/v2` — **`.com`, not `.app`** |
| Probe that WORKS | `{ projects { edges { node { id name } } } }` |
| Probe that FAILS (by design) | `{ me { email } }` → `Not Authorized`. A workspace token has no user — **this is not an invalid token.** Don't diagnose "expired" from a failing `me`. |

Persistence:

| Location | What for |
|---|---|
| `~/.config/c123-live-mini/railway.env` | Token **and** project/env/service IDs, `source`-able. This is the source of truth in the container. |
| `~/.bashrc` — `export RAILWAY_API_TOKEN=...` | Optional, for interactive shells. |
| A password manager entry (recommended) | Long-term recovery — Railway masks the token after creation, so if it's lost everywhere it's unrecoverable and must be regenerated. |

Current IDs (skvs-live-mini): project `97408870-7b9e-4aa5-b3b1-5b546e4d1f34`, staging env
`b1c8ea80-c260-4819-bc9e-54de1a27fd62`, production env `67189b9a-82ce-435f-931b-525053f50e36`,
service `aadf519a-48b5-4da9-9259-21b9178a2619`.

### Regenerating the token (if lost or compromised)

1. https://railway.com/ → avatar → **Account Settings** → **Tokens**
2. **New Token** → pick workspace `jakubbican's Projects` → **Create** → copy the value immediately (shown once)
3. Delete any stale token from the same page
4. Update `~/.config/c123-live-mini/railway.env` (and `~/.bashrc` if used) with the new value

### Where the GitHub Packages token lives

Separate token, used at build time to pull `@czechcanoe/rvp-design-system`. Scope: `read:packages`. Stored in:

- `~/.bashrc` → `export NODE_AUTH_TOKEN=...` (for local `npm install`)
- **GitHub Actions repo secret** `NODE_AUTH_TOKEN` (for CI)
- **Railway project variable** `NODE_AUTH_TOKEN` (for Nixpacks build phase)

Project-committed `.npmrc` uses `${NODE_AUTH_TOKEN}` variable expansion, so the token must be in the environment when `npm install` / `npm ci` runs.

---

## Runtime operations

All three paths below work from this box (token already exported in `~/.bashrc`).

### Quick reference: which tool to reach for

| You want to… | Prefer | Fallback |
|---|---|---|
| List deployments / read logs / read or set env vars / redeploy | **Railway MCP** (if invoked from Claude Code) | `railway` CLI |
| One-off script or cron | `railway` CLI | Raw GraphQL curl |
| Anything not exposed by MCP or CLI (rare) | Raw GraphQL curl | — |

**For Claude Code sessions:** the Railway MCP server is wired up via committed `.mcp.json` (uses `@railway/mcp-server` over stdio, `npx -y`). Reach for MCP tools **first** — they're faster, type-safe, and don't require memorizing project/service/env IDs. Only fall back to `railway` CLI when the MCP tool doesn't exist (e.g. `railway ssh`).

### Railway CLI & MCP setup

> ⚠️ **Container reality (verified 2026-09-15).** In the Claude Code containers the CLI binary is
> **not on PATH by default** and the `railway login` session lives in the `~/.railway` volume, which
> **survives restart but NOT a container rebuild** — after a rebuild you must re-auth. The Railway
> **MCP server may be absent** from a given session's tool set (it was in ours), so don't assume it.
> The **research container has no firewall**; the dev container's `init-firewall.sh` allowlists
> `backboard.railway.com` (again: `.com`, not `.app`).

Most reliable path in-container (no interactive login needed — uses the workspace API token):

- **Raw GraphQL curl** with `Authorization: Bearer $RAILWAY_API_TOKEN` against
  `https://backboard.railway.com/graphql/v2`. Deployments: `deployments(input:{projectId,environmentId})`;
  build logs: `buildLogs(deploymentId, limit)`; deploy logs: `deploymentLogs(deploymentId, limit)`.
- **CLI** (install once: `curl -fsSL https://railway.com/install.sh | sh` → binary at `~/.railway/bin/railway`;
  `export PATH="$HOME/.railway/bin:$PATH"`). With `RAILWAY_API_TOKEN` exported it can list/act on the
  workspace. `railway whoami` will say unauthorized (workspace token, no user) — that's expected.
- **`railway login --browserless`** — only if you need the interactive login session (persists in the
  `~/.railway` volume). Not required when the API token is set.

`source ~/.config/c123-live-mini/railway.env` loads the token + all IDs in one step.

### Common MCP tool calls (from Claude Code)

| Tool | What it does | Key args |
|---|---|---|
| `mcp__Railway__check-railway-status` | Verify CLI installed + logged in | — |
| `mcp__Railway__list-services` | List services in linked project | `workspacePath` |
| `mcp__Railway__list-deployments` | Recent deployments + statuses (SUCCESS/SLEEPING/FAILED/REMOVED) | `workspacePath`, `environment`, `service`, `limit`, `json` |
| `mcp__Railway__list-variables` | Env vars for an env (values **not** redacted — do not paste output verbatim into chat) | `workspacePath`, `environment`, `service` |
| `mcp__Railway__set-variables` | Upsert env vars | `workspacePath`, `environment`, `service`, `variables` |
| `mcp__Railway__get-logs` | Build or deploy logs; supports `filter` and `lines` on CLI ≥ 4.9 | `workspacePath`, `logType` (`build`\|`deploy`), `environment`, `service`, `lines`, `filter`, `json` |
| `mcp__Railway__deploy` / redeploy | Trigger a deploy | `workspacePath`, `environment`, `service` |
| `mcp__Railway__list-variables` + `mcp__Railway__set-variables` | Read-modify-write env config without touching dashboard | — |

`workspacePath` is always the project root (`/workspace/timing/c123-live-mini` on the RPi5). `environment` defaults to whatever `railway link` points at — pass it explicitly (`staging` or `production`) for clarity.

**Gotchas:**
- `list-variables` prints plaintext secrets (`MASTER_PASSWORDS`, `NODE_AUTH_TOKEN`). Do not paste its raw output anywhere public — summarize instead.
- MCP tools run the underlying `railway` CLI, so CLI version matters (`lines`/`filter` need CLI ≥ 4.9).
- The `sleepApplication` flag in deployment metadata tells you if Serverless sleep is on; status `SLEEPING` means the container is currently asleep.

### Fetching runtime logs

**Via Railway Dashboard** — Project → service `c123-live-mini` → Deployments → click active deployment → View Logs panel. Real-time streaming, filter by severity, timestamp scroll.

**Via Railway CLI (`railway ssh`)** — interactive:
```bash
railway ssh --service c123-live-mini --environment staging
# you're now inside the container
```

**Via GraphQL API (for scripting / ad-hoc queries)** — wrapper one-liner with the env IDs:
```bash
DEP_ID=$(curl -sS -X POST https://backboard.railway.com/graphql/v2 \
  -H "Project-Access-Token: $RAILWAY_TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"query { deployments(first: 10, input: { projectId: \"97408870-7b9e-4aa5-b3b1-5b546e4d1f34\", environmentId: \"b1c8ea80-c260-4819-bc9e-54de1a27fd62\", serviceId: \"aadf519a-48b5-4da9-9259-21b9178a2619\" }) { edges { node { id status } } } }"}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin); [print(e['node']['id']) or exit() for e in d['data']['deployments']['edges'] if e['node']['status']=='SUCCESS']")

curl -sS -X POST https://backboard.railway.com/graphql/v2 \
  -H "Project-Access-Token: $RAILWAY_TOKEN" -H "Content-Type: application/json" \
  -d "{\"query\":\"query { deploymentLogs(deploymentId: \\\"$DEP_ID\\\", limit: 50) { message severity timestamp } }\"}" \
  | python3 -c "import json,sys,d=json.load(sys.stdin); [print(l['timestamp'][:19], l.get('severity','info')[:4], l['message'].rstrip()) for l in d['data']['deploymentLogs']]"
```

For build-time logs (Nixpacks build output), use `buildLogs(deploymentId:...)` instead of `deploymentLogs`.

### Inspecting the `/data` volume (SQLite DB)

Volume is mounted at `/data`. Single file `live-mini.db`.

**Size and file listing:**
```bash
railway ssh --service c123-live-mini --environment staging -- 'du -sh /data && ls -lah /data/'
```

**SQLite schema / row counts / per-table disk usage** via better-sqlite3 in the container (sqlite3 CLI is not installed in the Nixpacks image):
```bash
SCRIPT=$(cat <<'EOF'
const db = require('better-sqlite3')('/data/live-mini.db', { readonly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
console.log('=== Tables ===');
let total = 0;
for (const t of tables) {
  const c = db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}"`).get().c;
  total += c;
  console.log(t.name.padEnd(30), String(c).padStart(8), 'rows');
}
console.log('Total rows:', total);
// Per-table disk usage via dbstat vtab
const rows = db.prepare("SELECT name, SUM(payload) AS b FROM dbstat WHERE name IN (SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%') GROUP BY name ORDER BY b DESC").all();
console.log('=== Per-table disk bytes ===');
for (const r of rows) console.log(r.name.padEnd(30), String(Math.round(r.b/1024)).padStart(6), 'KB');
db.close();
EOF
)
B64=$(echo "$SCRIPT" | base64 -w0)
railway ssh --service c123-live-mini --environment staging -- "cd /app && echo $B64 | base64 -d | node"
```

Why base64: it avoids quote-escaping hell when passing a multiline JS snippet through two shell layers (local shell → Railway SSH → container shell).

### Forcing a redeploy

From CLI:
```bash
railway redeploy --service c123-live-mini --environment staging --yes
```

Or via GraphQL mutation (bypasses CLI quirks with project-token service resolution):
```bash
curl -sS -X POST https://backboard.railway.com/graphql/v2 \
  -H "Project-Access-Token: $RAILWAY_TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"mutation { serviceInstanceDeployV2(serviceId: \"aadf519a-48b5-4da9-9259-21b9178a2619\", environmentId: \"b1c8ea80-c260-4819-bc9e-54de1a27fd62\") }"}'
```

Or the lazy way: push an empty commit to the branch the environment watches (`staging` for staging, see "Environments"); Railway deploys it (on `production` once CI is green; on `staging` at once, no CI runs there). A push to `main` deploys nothing.

### Inspecting / updating env vars

List (values of tokens/passwords are real but not redacted by the API — review output carefully before pasting anywhere):
```bash
curl -sS -X POST https://backboard.railway.com/graphql/v2 \
  -H "Project-Access-Token: $RAILWAY_TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"query { variables(projectId: \"97408870-7b9e-4aa5-b3b1-5b546e4d1f34\", environmentId: \"b1c8ea80-c260-4819-bc9e-54de1a27fd62\", serviceId: \"aadf519a-48b5-4da9-9259-21b9178a2619\") }"}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin)['data']['variables']; [print(k,'=', ('<REDACTED>' if any(s in k.upper() for s in ['TOKEN','PASSWORD','KEY','SECRET','AUTH']) else v)) for k,v in sorted(d.items())]"
```

Set / update a variable:
```bash
NAME=MY_VAR VALUE=hello
curl -sS -X POST https://backboard.railway.com/graphql/v2 \
  -H "Project-Access-Token: $RAILWAY_TOKEN" -H "Content-Type: application/json" \
  -d "{\"query\":\"mutation { variableUpsert(input: { projectId: \\\"97408870-7b9e-4aa5-b3b1-5b546e4d1f34\\\", environmentId: \\\"b1c8ea80-c260-4819-bc9e-54de1a27fd62\\\", serviceId: \\\"aadf519a-48b5-4da9-9259-21b9178a2619\\\", name: \\\"$NAME\\\", value: \\\"$VALUE\\\" }) }\"}"
```

Delete:
```bash
curl -sS -X POST https://backboard.railway.com/graphql/v2 \
  -H "Project-Access-Token: $RAILWAY_TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"mutation { variableDelete(input: { projectId: \"97408870-7b9e-4aa5-b3b1-5b546e4d1f34\", environmentId: \"b1c8ea80-c260-4819-bc9e-54de1a27fd62\", serviceId: \"aadf519a-48b5-4da9-9259-21b9178a2619\", name: \"MY_VAR\" }) }"}'
```

---

## Railway IDs

Useful for scripting — these are not secret:

| What | Value |
|---|---|
| Project name | `skvs-live-mini` |
| Project ID | `97408870-7b9e-4aa5-b3b1-5b546e4d1f34` |
| Service name | `c123-live-mini` |
| Service ID | `aadf519a-48b5-4da9-9259-21b9178a2619` |

| Env | Env ID | Branch | Volume mount | Public domain |
|---|---|---|---|---|
| `staging` | `b1c8ea80-c260-4819-bc9e-54de1a27fd62` | `staging` | `/data` | `c123-live-mini-staging.up.railway.app` |
| `production` | `67189b9a-82ce-435f-931b-525053f50e36` | `production` | `/data` | `c123-live-mini.up.railway.app` |

Both environments have **separate `MASTER_PASSWORDS`** and **separate `/data` volumes** (verified — staging volume `c123-live-mini-volume`, production volume `c123-live-mini-volume-prod`, no shared volume instances).

Project tokens: each environment has its own scoped Project Access Token, both stored in `~/.config/c123-live-mini/railway.env` as `RAILWAY_TOKEN` (staging) and `RAILWAY_PROD_TOKEN` (production). To target production with a GraphQL call, replace the staging token in the `Project-Access-Token` header with the production one and the staging env ID with `RAILWAY_PROD_ENV_ID`.

---

## Environment variables currently set on Railway

Both staging and production share the same set; values differ only for `MASTER_PASSWORDS`.

| Variable | Purpose | Source |
|---|---|---|
| `NODE_ENV=production` | Activates SPA serving + admin safety check | Manual |
| `DATABASE_PATH=/data/live-mini.db` | SQLite on mounted volume | Manual |
| `MASTER_PASSWORDS=<strong-password>` | Admin API auth, required in prod. **Different value per environment.** | Manual (generated with `openssl rand -base64 24`) |
| `NODE_AUTH_TOKEN=<GH PAT>` | Build-phase GitHub Packages auth for `@czechcanoe/rvp-design-system`. Same value across environments. | Manual |
| `NPM_CONFIG_INCLUDE=dev,optional` | Forces `npm ci` to install devDependencies (TypeScript, Vite, etc.) during the Nixpacks build phase even with `NODE_ENV=production`. Required since Railway's V3 build environment (rolled out 2026-04-29) strictly honours NODE_ENV during install. | Manual |
| `LOG_LEVEL=info` | Fastify logger level | Manual |
| `TRUST_PROXY_HOPS` (default `1`) | Proxies in front of the process whose `X-Forwarded-For` is trusted, so the client address is the visitor's and not the host proxy's; the per-address limits depend on it. `0` trusts none. Not set on Railway: the default is the host's one proxy. | Code default |
| `PUBLIC_RATE_BURST`, `PUBLIC_RATE_PER_SECOND` (defaults `20000`, `300`) | Public reads and stream opening per client address; `429 rate-limited` with `Retry-After` beyond it (CONTRACTS 8.4). The burst carries 300 phones of one venue repeating a page of 55 reads after a restart (16,500 reads; today's page is 5 to 17 reads); see "A crowd behind one address" below for what the numbers rest on. | Code default |
| `STREAM_CAP_TOTAL`, `STREAM_CAP_PER_ADDRESS` (defaults `5000`, `600`) | Open public streams in total and per client address (a venue shares one address; the cap is twice a 300-phone venue). A stream over a cap is answered `429 rate-limited` with `Retry-After: 10` before it opens; the client keeps what it shows and repeats the handshake (CONTRACTS 8.4). Log: `public stream refused: too many open streams ...` (one line per refused request). | Code default |
| `STREAM_MAX_PENDING_BYTES`, `STREAM_MAX_BLOCKED_MS` (defaults `1048576`, `30000`) | A reader that does not take its messages is dropped: its unsent bytes pass the size, or a write stays blocked longer than the time. While a write is blocked no heartbeat is queued. The client sees an ended stream and repeats the handshake. Log: `public stream dropped: unsent bytes over the limit` or `blocked for too long` (one line per dropped stream, never per message). | Code default |
| `BAD_KEY_BURST`, `BAD_KEY_PER_SECOND` (defaults `20`, `1`) | Requests with an unknown or revoked ingest key per client address, answered `429` before the key lookup once spent. | Code default |
| `RAILWAY_*` | Service metadata (private domain, volume mount, etc.) | Railway-injected, read-only |

Note: `NIXPACKS_NODE_VERSION` was tried during the Railway debugging session and **removed** — the vite override fix made it unnecessary. `NPM_CONFIG_INCLUDE=dev,optional` was added back on 2026-04-29 after Railway rolled the build environment onto V3, which strictly honours `NODE_ENV=production` during `npm ci` and skips devDependencies (including TypeScript). See DEVLOG 2026-04-10 (rolldown bundler) and 2026-04-29 (V3 buildEnvironment / devDeps).

### Build-time client branding (`VITE_*`)

These variables are read by Vite **during the Nixpacks build phase** (`vite build` step) and baked into the JS bundle. Changing a value requires a **redeploy** for the SPA to pick it up — they are NOT runtime config. All have safe defaults baked into the source so unsetting them reproduces the original ČSK Live deployment exactly.

| Variable | Default | What it controls |
|---|---|---|
| `VITE_APP_NAME` | `ČSK Live` | Header title (satellite breadcrumb) |
| `VITE_APP_SUBTITLE` | `Živé výsledky kanoistického slalomu` | Heading of the event list page (one colour; the DS 2 page title has no accent, so `VITE_APP_SUBTITLE_ACCENT` is no longer read) |
| `VITE_HOME_LINK` | `https://kanoe.cz` | Satellite header back-link URL |
| `VITE_HOME_LINK_LABEL` | `Zpět na kanoe.cz` | Satellite header back-link text |

To change branding for an environment:

1. Edit the variable in Railway dashboard (Project → service → Variables → select environment).
2. Trigger a redeploy (`railway redeploy --service c123-live-mini --environment <env>` or push an empty commit; see "Forcing a redeploy" above).
3. Verify the new value at the public URL.

Local-dev override: copy `packages/client/.env.example` → `packages/client/.env.local` and edit, or pass inline like `VITE_APP_NAME="Foo" npx vite`.

---

## A crowd behind one address

Spectators at a venue share one address (the venue's Wi-Fi, or a mobile operator's shared address), and the public reads and streams are limited per address (CONTRACTS 8.4, R-39). A page load was 55 reads for the larger event measured here (the event, the entries and standings of every class, the Attempts of every Phase, the on-course set). Since the page reads only what it shows, a load is 5 to 7 reads with somebody on course or a deep link to a race, and 16 to 17 otherwise; after a restart of the service every connected phone repeats it. The limits below were sized for the former 55 reads, so today's page, which asks far fewer, finds them generous: 300 phones need about 1,500 to 5,000 reads at once, not 16,500.

**What the defaults rest on.** `scripts/crowd-check.mjs` runs N simulated pages behind one address against a local service (`node scripts/crowd-check.mjs --clients 100,300 --runs 3 --min-idle 60 --probe`; run it under the machine's lock). Each page does what the client does: the stream, the reads of what the open view shows (`--race P0` for a deep link), the same reads together again after a lost stream, the calendar on open and every 60 s, and the client's time limits (a read 20 s, the event read after a stream error 10 s, 30 s of silence on the stream). **The limits were sized for the page of that time: the larger event (12 classes, 29 Phases) at 55 reads a handshake, 56 with the calendar, so 300 phones need 16,800 reads.** Today's page asks far fewer (above), so the numbers measured for the 55-read page are an upper bound for it. The April 2026 spring race (5 classes, 20 Phases) is 32 reads a handshake and is measured beside it. The numbers are from a Raspberry Pi 5 (the machine of the load runs) and three runs of each case, each started at 60 % idle or more; the tables, with the idle of the machine named per case, are in the description of pull request #409.

- **Before** (the 55-read page; burst 3,000, refill 100 a second): 100 phones of the larger event took 62 to 87 s to be live after a restart or a cold start (3,200 to 7,400 reads refused), and 300 phones did not converge in 90 s in either event size (12,000 to 33,000 reads refused): a refused handshake wastes the reads it had made and the phones retry. 100 phones of the spring-race size fit in the burst and were fine (5 to 8 s).
- **After** (the 55-read page; burst 20,000, refill 300 a second): no read is refused. 100 phones are live in 7 to 12 s (spring race 4 to 8 s) and 300 phones in 25 to 79 s (spring race 10 to 28 s): the time is the service's own speed, one core at about 1 CPU-ms per read, plus the backoff step the phones had reached while it was down. A 300-phone cold start asks for 16,800 reads at once and the service answers them one core at a time, so some wait past the client's 20 s read limit (up to 11,700 reads in one run) and are asked again.
- **Today's page** (5 to 7 reads on a deep link or with somebody on course, 16 to 17 otherwise), on the limits above, three runs of each case, each started at 60 % idle or more: no read is refused. 100 phones are live in 3.8 to 7 s after a restart (3.6 to 5.0 s cold, 16 reads), 300 phones in 12 to 18 s after a restart with no race named and 6 to 10.8 s with a deep link (cold 300: 11.4 to 12.2 s with no race named and 3.9 to 5.1 s with a deep link); the service takes 1.7 to 10.8 s of one core (the deep-link rows the least), about a third of what the 55-read page took. The slowest ingest request answered after 0.05 to 4.5 s (one 300-phone restart run had 4.5 s; the others up to 1.3 s). The tables of today's page are in the comment of pull request #407, which made the simulated page follow the client.
- **Ingest while a crowd is served.** Reads and ingest share one core and one SQLite connection, so an ingest request waits in the same queue. Idle it is answered in 6 ms; during the crowd the median stays under 45 ms but the **slowest request of a run was answered after 0.1 to 6.7 s** (the 300-phone cases of the larger event 1.1 to 6.7 s; before the change 0.1 to 4.1 s; in a later sweep of the 55-read page with 300 phones on a cold start, 7.2 to 10.6 s, up to the timeout), against the bridge's request timeout of 10 s. When the bridge's request times out it sends it again (the requests are idempotent upserts), so no timing data is lost; the data arrives late.
- **The production host's share of CPU is not known here.** The repository does not say what the hosted plan gives the service; the numbers are from one Raspberry Pi 5 core, and the hosted plan's share is to be read from the host before the figures are carried over. The CPU cost per read (about 1 ms) and the delay of ingest are the numbers that carry over.
- **Memory of the streams.** A stream is dropped when more than 1 MiB of what it was sent is still unread *before* the next write (a frame is delivered whatever its size: a re-baseline of the largest recorded Phase, 117 boats and 23 gates, is 372 KiB, and the cap carries two), or when a write stays blocked for 30 s. So one stream holds at most 1 MiB plus the frame being written, about 1.4 MiB, and if every reader of one address stopped reading at once, the 600 streams of the address would hold about 0.8 GiB, and the whole service (5,000 streams) about 6.9 GiB; that is the worst case, not an expected one, and the 30 s rule ends it. A re-baseline sent to 600 healthy streams of one address puts 600 x 372 KiB = 223 MiB into their sockets for a moment, each socket buffering its own copy. A cap on the unread bytes summed over an address is not built: it could not tell those healthy copies from a backlog, so it would have to sit above 223 MiB and would not lower the worst case by much. What the hosted plan's memory allows is not known here; if it is less than the worst case, lower `STREAM_CAP_PER_ADDRESS` or `STREAM_CAP_TOTAL`.

The refill (300 a second) is a third of what the service serves, so one address that hammers cannot take the service after its burst.

**How the service learns a visitor's address.** `request.ip` is taken from `X-Forwarded-For` through `TRUST_PROXY_HOPS` trusted proxies (default `1`: the host's one proxy). Every per-address limit keys on it. What would put every visitor into one bucket: a second proxy or a CDN in front of the host (the service would then see that proxy's address, or the CDN's, as the visitor's), `TRUST_PROXY_HOPS` set to `0` (the host proxy's own address is then the client), or a host that does not set `X-Forwarded-For`. Then the whole public would share one burst and one stream cap.

**Check it on the production host (one request, one log line).** From a machine whose public IPv4 address you know (`curl -4 -s https://ifconfig.me`; `-4` keeps the request on IPv4, so there is one address to look for):

```bash
curl -4 -s -o /dev/null https://c123-live-mini.up.railway.app/public/events
```

Then read the deployment log (`railway logs --service c123-live-mini --environment production`, or the Dashboard's View Logs) and find the request line of that call: `incoming request` with `"url":"/public/events"` and `"remoteAddress":"<address>"`. The check passes when `remoteAddress` is your own public address. If it is an address inside the host's network (a private `10.`, `100.64.` or `172.16-31.` address) or the same for requests from different machines, the service sees the proxy, not the visitor: `TRUST_PROXY_HOPS` does not match what is in front of the service, and the limits are shared by everyone.

**The largest `Retry-After` the service sends.** A refused public read answers `Retry-After: 1`; a stream over a cap answers `10`. The client waits a `Retry-After` up to 60 s on the handshake and 5 min on the calendar re-read, so both caps are above anything the service sends; a larger value here (a refill below one read a second, or a longer stream wait) must come with raising those caps in `packages/client`. A test keeps the service's values below them.

**Cheaper than a higher limit: fewer reads per page.** The 55 reads were the multiplier, and the page now reads only what it shows (CONTRACTS 1.6: "every snapshot the client needs"), 5 to 17 reads. Event-wide reads (all entries, all standings, all Attempts of an event, 3 reads instead of 53) would be new routes, an additive change of CONTRACTS 8.4. They are not built.

## Running the new line

What whoever runs a race on the new line does with the service: events, their keys and details, and the bridge. The routes are CONTRACTS 8.1 and 8.3 of c123-server `docs/arch`; the two credentials and what each may write are in [ARCHITECTURE.md](ARCHITECTURE.md#the-two-credentials).

```bash
URL="https://<the service>"
MK="<one of the service's MASTER_PASSWORDS>"   # the master credential
KEY="<the event's key>"                        # the event's write credential
```

Keep both out of GitHub (issues, PRs, pasted logs, files in a checkout). The server refuses to start in production without `MASTER_PASSWORDS`; with none, every master route answers `401`.

**Create an event and read its key.** Live mints the `eventId`; the event starts `upcoming`. The answer carries the event and its first key; `key.apiKey` is in clear in this answer only. Without `organiserId` a new organiser is created; pass the `organiserId` of an earlier event to put it under the same organiser. `birthDatePublication` is `year` by default (`none`, `year` or `full`).

```bash
curl -sS -X POST "$URL/admin/v1/events" -H "X-Master-Key: $MK" -H 'Content-Type: application/json' \
  -d '{"organiserName":"TJ Example","name":"Example slalom","details":{"venue":"Example canal","startDate":"2027-04-03","endDate":"2027-04-04"}}'
# 201 {"event":{"eventId":"evt_…",…},"key":{"keyId":"key_…","apiKey":"…"}}
```

Without network access to the master routes, the service's shell does the same on its own database: `npm run -s live:provision -w @c123-live-mini/server -- --organiser "TJ Example" --name "Example slalom"` (see "Hosted check of the new line on staging", step 2). `GET $URL/admin/v1/events` and `GET $URL/admin/v1/events/<eventId>` list and read events with their keys by `keyId`, never a key in clear.

**Set its details, name and state.** With the master credential, any non-empty subset of `name`, `details`, `status`, `organiserName` (renames the organiser for all its events) and `birthDatePublication`:

```bash
curl -sS -X PATCH "$URL/admin/v1/events/<eventId>" -H "X-Master-Key: $MK" -H 'Content-Type: application/json' \
  -d '{"details":{"subtitle":"Czech Cup","venue":"Example canal","startDate":"2027-04-03","endDate":"2027-04-04"}}'
```

Or with the event's key, which names its event by itself: any non-empty subset of `name`, `details` and `status`:

```bash
curl -sS -X PUT "$URL/ingest/v2/event" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' -d '{"status":"official"}'
# 200 {"event":{…},"status":"official"}
```

`details` is set whole: `startDate` and `endDate` are required, `subtitle`, `venue` and `facility` optional. The state moves by itself from the race states the venue sends: `upcoming` to `live` with the first results, `live` to `finished` when the races are over, `finished` back to `live` when a race runs again. `official` is set only by a request and left only by a request; a request may set any of the four states at any time. The page picks up a changed name, details, state or image within about a minute.

**Set its image.** PNG, JPEG or WebP of at most 512 KiB (524,288 bytes), sent as the body with its type; `DELETE` on the same path removes it:

```bash
curl -sS -X PUT "$URL/admin/v1/events/<eventId>/image" -H "X-Master-Key: $MK" -H 'Content-Type: image/png' --data-binary @logo.png
curl -sS -X PUT "$URL/ingest/v2/event/image" -H "X-API-Key: $KEY" -H 'Content-Type: image/webp' --data-binary @logo.webp
```

It is served at `$URL/public/events/<eventId>/image`.

**Issue and revoke a key.** An event may have several keys; a revoked key answers `403` from then on. Issue a new key before revoking the one a bridge uses, and save the new one in the bridge first.

```bash
curl -sS -X POST "$URL/admin/v1/events/<eventId>/keys" -H "X-Master-Key: $MK"
# 201 {"keyId":"key_…","apiKey":"…"}  (in clear this once)
curl -sS -X DELETE "$URL/admin/v1/events/<eventId>/keys/<keyId>" -H "X-Master-Key: $MK"   # 204
```

**Delete an event.** `DELETE $URL/admin/v1/events/<eventId>` with the master credential removes everything stored under it and its keys, ends its open streams, and its public reads answer `404`.

**Create an event on the page.** The same steps as above, without `curl`: open `$URL/#/admin`. No public page links to it, and it is loaded on demand, so the spectators' bundle does not carry it. It asks for the master credential (one of the service's `MASTER_PASSWORDS`); the password is kept in the memory of that tab only, sent as `X-Master-Key`, and gone on reload. A `401` shows "wrong password" and nothing of the page.

1. "Create event": organiser, name, and optionally subtitle, venue, facility, start and end date (`YYYY-MM-DD`, both or none; without both dates the subtitle, venue and facility are not saved, and the page says so and does not send them) and the birth-date setting; "Create".
2. The dialog that opens shows the event's key once, with a "Copy" button. Save it in the bridge before closing the dialog: closing it removes the key from the page, and the list shows keys by `keyId` only. A lost key is replaced with "Issue key" and "Revoke" on the old one.
3. On the event's card: change the name and details ("Save changes"), set the state ("Set state"; `official` asks for a confirmation), pick an image (PNG, JPEG or WebP, at most 512 KiB; checked in the page and again by the service) or "Remove image".
4. "Revoke" on a key and "Delete event" each ask for a confirmation that names the event.

The page adds no route: it calls the master routes above, and the `curl` forms stay the way to script them.

**Point a bridge at the service.** On the venue's c123-server, in the admin page's Live panel: the address of the service (`$URL`) and the event's key, then "Send to live". Its state shows there (`pending`, last accepted push, last error); a `401` or `403` means a wrong or revoked key. The bridge pushes race data, race states and each Course's layout; it sends nothing about the event itself (name, details, state, image are set as above). When it was offline it pushes the current state again on its own; nothing on live expires meanwhile.

**A weekend run as several timing files.** Each file is its own event on site ("Start a new event") and its own live event with its own key, created ahead; the bridge gets the key of the file it runs. The calendar shows one entry per file. A weekend kept in one file is one event with both days (#268).

## Load a finished event from its final XML

How an agent turns one final Canoe123 XML into one finished event on the hosted service (#378; the maintainer's ruling of 2026-12-03 in #304). The on-site process of `../c123-server` (a checkout next to this one, dependencies installed) reads the file alone, with no TCP source (c123-server#557), and its bridge pushes the whole event to the service. Run it against `production` only when that service runs the new line and the maintainer has handed over the file.

**What the maintainer gives per file:** the file; which event it becomes (name, dates, organiser, and the state: `finished`, or `official` on request); for a file with several races or days, which part becomes which event. The script loads a whole file as one event and cuts nothing. A file that holds several races of a day as sub-classes (`K1M-HO`, `K1M-ST`, ...) becomes several classes of the one event, each with its own runs, no grouping under the base class (c123-server#514, [map and recommendation](https://github.com/OpenCanoeTiming/c123-server/issues/514#issuecomment-7917113389)); cutting a file into several events is the job of c123-xml-tools, when a real file asks for it.

**The command.** With the master credential the script first creates the event (name, organiser, dates as given, state `upcoming`) and uses the key it gets; with the key of an event created earlier it loads into that event. Pass the credentials in the environment so that they stay out of the shell history:

```bash
URL="https://<the service>"
LIVE_MASTER_KEY="<one of the service's MASTER_PASSWORDS>" \
  npm run load:event -- --xml <file> --live $URL --name "<name>" --organiser "<organiser>" --start 2026-09-19 --end 2026-09-20 [--status official]
# or into an existing event:
LIVE_KEY="<the event's key>" npm run load:event -- --xml <file> --live $URL [--status official]
```

It starts the on-site process on a fresh data directory, waits until the bridge reports nothing left to send (`pendingResources` 0, something accepted, nothing new for `--settle` seconds, default 10; gives up with a reason after `--timeout` minutes, default 30), sets the state, stops the process and removes the directory, and prints (as it goes) the on-site address, then the public address (`$URL/#/events/<eventId>`) and `pushed: N classes, N phases, N attempts` read back from the service, then `N refused` with each refused push (method, path, status, code). It deletes nothing on the service. Exit 0 means loaded and nothing refused; 1 means it did not load or something was refused (the state is then left as it is); 2 is a usage error. `--hold <seconds>` keeps the process running that long after delivery and before the state is set, for `npm run check:live -- --onsite http://127.0.0.1:<port> --live $URL --event <eventId>` (the first line printed names the on-site address; start the check from a second terminal). The on-site process reports its TCP source as `reconnecting`; with no TCP source configured that is expected (c123-server#571).

**The check.** Open the printed address: the calendar entry has the name, dates and organiser given and the state asked for; open a class, a result page of a single-run class and of a two-run class, and the run detail of one athlete.

**What the loaded event shows that a live one does not.** The "as of" of its results is the time of the load, not of the race, and the event reads as "receiving" for a short while after the load (seen on staging, #378). Nothing is on course. Event ids and addresses of any earlier live event are not kept: the loaded event has a new id and a new address, and an old address is not redirected.

**A file that does not load cleanly** (a refused push, a failure, or a page that looks wrong): leave the event out, note the file and the output in #304, spend no effort on repairing it. A test event loaded by mistake is removed with `DELETE $URL/admin/v1/events/<eventId>` (see "Delete an event"); a partly loaded one is loaded again into a new event.

## Troubleshooting

### Deploy failing in CI / Railway build with rolldown / native binding error

Check `node_modules/rolldown/` was not re-introduced. The CI regression guard in `.github/workflows/ci.yml` should catch this automatically, but if you hit it locally:
- Look at `package.json` root `overrides.vite` — it should still pin `~7.1.9`
- `npm ls vite` should report exactly one resolved version

Full story: [DEVLOG 2026-04-10](../DEVLOG.md).

### Deploy showing as FAILED in Railway but no obvious error in the log

Pull the full build log via GraphQL (the Dashboard sometimes truncates):
```bash
railway logs --deployment <id>
# or via GraphQL buildLogs query (see "Fetching runtime logs" above)
```

If the build phase is clean and healthcheck times out, the server is probably crashing at start. Check runtime logs:
```bash
# Latest failed deployment ID from GraphQL
curl -sS -X POST https://backboard.railway.com/graphql/v2 \
  -H "Project-Access-Token: $RAILWAY_TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"query { deployments(first: 3, input: { projectId: \"97408870-7b9e-4aa5-b3b1-5b546e4d1f34\", environmentId: \"b1c8ea80-c260-4819-bc9e-54de1a27fd62\", serviceId: \"aadf519a-48b5-4da9-9259-21b9178a2619\" }) { edges { node { id status createdAt } } } }"}' \
  | python3 -m json.tool
```

Most common crashes:
- `[FATAL] NODE_ENV=production requires MASTER_PASSWORDS` → env var missing / misspelled
- `EACCES /data/...` → volume not mounted or misconfigured
- `ENOENT packages/client/dist/...` → build didn't produce SPA assets (typically a vite error upstream in the same deploy)

### Service not waking up after Serverless sleep

The first request after sleep takes 5–10 s. If you need to force a wake (e.g. before a race), just hit `/health` once and ignore the result.

### Volume near the Free plan limit (500 MB)

Unlikely for the foreseeable future — see DEVLOG 2026-04-10 estimates (~60 days of continuous racing to fill it). But if it happens:
- The `results` table dominates (~95 %) — archiving old events (move `results`/`races` rows out) would reclaim most of it
- `ingest_records` is small (metadata only, no payloads) — no meaningful savings there
- A SQL `VACUUM` on the live DB will compact freelist pages, but note it locks the DB briefly

### GitHub Actions CI failing with 401 on `npm ci`

`NODE_AUTH_TOKEN` repo secret is missing, expired, or not SSO-authorized for the `CzechCanoe` organization. See [.npmrc.example](../.npmrc.example) for setup.

---

## Links

- Issue: [#117 Deployment configuration](https://github.com/OpenCanoeTiming/c123-live-mini/issues/117)
- Architecture: [ARCHITECTURE.md § Production Deployment Model](ARCHITECTURE.md#production-deployment-model)
- Post-mortem: [DEVLOG 2026-04-10](../DEVLOG.md)
- Railway docs: https://docs.railway.com/
- Railway status: https://status.railway.com/
