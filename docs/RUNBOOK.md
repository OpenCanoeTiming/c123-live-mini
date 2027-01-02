# Operations Runbook

Operating c123-live-mini on Railway: environments, the first deploy to production, smoke tests, events and keys, troubleshooting. It describes live-mini 1.x, which goes with c123-server 2.x. The legacy line (live-mini up to 0.13.0, tag `legacy-2026`, branch `legacy/2026`) is described only where moving from it matters.

For architecture see [ARCHITECTURE.md](ARCHITECTURE.md). For debugging stories see [../DEVLOG.md](../DEVLOG.md).

---

## Environments

| Environment | Branch watched | URL | Railway env name |
|---|---|---|---|
| **staging** | `staging` | https://c123-live-mini-staging.up.railway.app | `staging` |
| **production** | `production` | https://c123-live-mini.up.railway.app | `production` |

**Auto-deploy flow:** a push to `staging` deploys staging at once. GitHub Actions CI (`.github/workflows/ci.yml`) runs on pushes and pull requests to `main` and `production` only, so no check runs on `staging` and nothing waits for one: bring to `staging` only a commit whose CI run on `main` is green. `main` is the clean PR-merged trunk and does **not** trigger any deploy. Production deploys from the `production` branch only. Promotion path: feature branch → PR → `main` → release PR → fast-forward to `production`. Nothing on `staging` is authoritative, and it is never force-pushed: bring it to `main` by a merge (see "Hosted check of the new line on staging").

Railway has **Wait for CI = ON** (`checkSuites`) on both environments. On `production` CI runs, so a failed CI check blocks the deploy; on `staging` there is no check to wait for.

**Serverless sleep:** enabled. After ~10 min of no traffic, the container sleeps. First request after sleep has cold-start latency ~5–10 s (Nixpacks wake + Node boot + SQLite open). During a live race this is a non-issue because traffic is continuous.

---

## Deploy to production

The first deploy of live-mini 1.x onto a production database that the legacy line wrote. A later deploy of 1.x onto a 1.x database needs none of the backup steps: check the variables, push the fast-forward, run the smoke test.

**What the first start does.** Before anything else, the server applies the migrations the database lacks. A legacy database has 001 to 013; 1.x applies 014 to 019: 014 creates the `live_*` tables, 015 to 019 add columns and the image table to them. The legacy tables (`events`, `results`, ...) keep their data and 1.x never reads them, so events of the legacy line do not appear on the page.

**The legacy build does not start on the migrated database.** It stops at start with `Migration failed: Error: corrupted migrations: previously executed migration 014_live_store is missing`. After the first start of 1.x, redeploying the old version or moving the `production` branch back leaves the service down, whatever the branch holds. The way back is a copy of the database made before the push (step 2).

This was tried on a scratch database with the legacy build (tag `legacy-2026`) and the 1.x build: the legacy build created it (13 migrations, one event); 1.x applied 014 to 019 and kept the event; the legacy build then failed with the line above. Two more findings from the same run: the database runs in WAL mode, so its newest writes are in `live-mini.db-wal`, and a copy of `live-mini.db` alone held no tables at all; and a copy made with SQLite's backup function while the database was in use passed `integrity_check` and started the legacy build again.

**1. Variables on `production`** (Railway dashboard, service variables):

- `MASTER_PASSWORDS`: set, mandatory, and **deployed**: Railway stages a variable change until you review and deploy it in the Dashboard, so a value typed in but not deployed is not set. Deploy it before the push of step 4. The server checks it **before** it opens and migrates the database, so a start without it exits with `[FATAL] NODE_ENV=production requires MASTER_PASSWORDS to be set.` and leaves the database as it was; the service is down until the variable is deployed. Generate one with `openssl rand -base64 24`; several are separated by commas.
- `NODE_AUTH_TOKEN`: valid at build time, or the build stops with `401` at `npm ci` (that changes nothing in the database).
- Already set for the legacy line and kept: `NODE_ENV=production`, `DATABASE_PATH=/data/live-mini.db`, `NPM_CONFIG_INCLUDE=dev,optional`.

**2. Make the copies, while the legacy service still runs, at a time when no race is running.** Writes made after the copies are lost on the way back. Make two, from the file that `DATABASE_PATH` names: one dated and never written to again, and one that the way back runs on (the legacy build writes into the file it runs on). They are made inside the container, so `railway ssh` needs a running service, which is why this comes before the push; if the service sleeps, wake it first with `curl https://c123-live-mini.up.railway.app/health`. The volume needs room for both: free space of at least twice the size of the database with its `-wal` file, and the same again for every further attempt (`railway ssh --service c123-live-mini --environment production -- 'du -sh /data && df -h /data'`). The script uses SQLite's backup function, which is safe while the service runs and yields one complete file (a plain `cp` of `live-mini.db` alone is no backup), and it refuses a target that exists, so no copy is ever overwritten.

```bash
SCRIPT=$(cat <<'EOF'
const D = require('better-sqlite3');
const fs = require('fs');
const src = process.env.DATABASE_PATH;
const dst = process.argv[2];
if (!src || !dst) { console.error('DATABASE_PATH and a target are needed'); process.exit(2); }
if (fs.existsSync(dst)) { console.error('refusing, the target exists: ' + dst); process.exit(1); }
fs.mkdirSync(require('path').dirname(dst), { recursive: true });
new D(src, { readonly: true }).backup(dst).then(() => {
  const b = new D(dst, { readonly: true });
  console.log('integrity:', b.pragma('integrity_check', { simple: true }), '| events:', b.prepare('SELECT COUNT(*) AS c FROM events').get().c, '|', dst);
});
EOF
)
B64=$(echo "$SCRIPT" | base64 -w0)
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
for T in kept run; do
  railway ssh --service c123-live-mini --environment production -- "cd /app && echo $B64 | base64 -d | node - /data/backup/$STAMP-$T.db"
done
```

Expect `integrity: ok` and the number of events you expect, twice. Write down `/data/backup/<stamp>-run.db`: it is the `DATABASE_PATH` of the way back. `<stamp>-kept.db` is never run on. Never clear `/data/backup/` when the volume fills: after a way back the live database is a file in it. The copies lie on the same volume, so keep one elsewhere too (the host's volume backup, or a file taken out of the volume): a lost volume takes all of them.

**3. Choose the commit.** `git fetch origin`, then check that the commit to deploy (the head of `main`, normally the release commit) has a green CI run, that `production` is its ancestor, and keep where `production` points now in `OLD`: this is the way back (in a new shell set it to the noted commit, `OLD=<commit>`; do not run this block again after the push of step 4).

```bash
git merge-base --is-ancestor origin/production origin/main && echo "fast-forward"
OLD=$(git rev-parse origin/production)
echo "${OLD:?}"                      # note it
```

**4. Push.** A fast-forward only; git refuses anything else without `--force`, and no force is needed. `production` has a ruleset on GitHub, so the push needs an account that may bypass it:

```bash
git push origin origin/main:refs/heads/production
```

Railway builds and deploys it once CI is green.

**5. Watch the deploy** (Dashboard → Deployments → View Logs, or `railway logs --latest --deployment --service c123-live-mini --environment production`). The build log (Dashboard, or `railway logs <id> --build`) has no `401` at `npm ci`. The deploy log reads:

```text
Running migrations...
  ✓ 014_live_store
  ✓ 015_live_attempt_bridge_held
  ✓ 016_live_event_last_push
  ✓ 017_live_event_status
  ✓ 018_live_key_id
  ✓ 019_live_event_image
Applied 6 migration(s)
Server running on http://localhost:<port>
Database path: /data/live-mini.db
Master passwords configured: <number of passwords>
```

and a `Server listening at ...` line. A later start prints `No pending migrations`. The line `Production mode: client dist directory not found; SPA static hosting disabled` must not appear: it means the page was not built, the service answers its API but the page answers 404.

**6. Smoke test.** Set `URL=https://c123-live-mini.up.railway.app` first (see "Smoke test checklist"). On a database that the legacy line wrote, `/public/events` answers `{"asOfSeq":0,"events":[],"nextCursor":null}`, `GET /api/v1/events` answers `404` (the legacy routes are gone), and `GET /admin/v1/events` with a master credential answers `200 {"events":[]}`. Then create the first event ("Running the new line") and open `$URL/#/admin`.

**The way back.** Only with the copies of step 2. The legacy build fails once on the migrated database; that is expected.

1. Put the `production` branch back on the legacy build without a force push: a new commit with the old tree on top of the current branch. `OLD` is the commit noted in step 3. `${C:?}` and `${OLD:?}` stop the push when a variable is empty: with an empty `C` the push would delete the branch.

   ```bash
   git fetch origin
   C=$(git commit-tree "${OLD:?}^{tree}" -p origin/production -m "revert: back to the legacy build")
   git push origin "${C:?}:refs/heads/production"
   ```

2. Read the deploy log of the failed deployment (`railway logs --latest --deployment --service c123-live-mini --environment production`): it ends with the migration error. Set `DATABASE_PATH=/data/backup/<stamp>-run.db` on `production`, then review and **deploy** the staged change in the Dashboard: a variable change alone starts no deploy. Check in Deployments that the deploy builds the commit pushed in step 1. If it builds the 1.x commit, it would migrate the run copy: remove that deployment before it starts, and deploy the commit of step 1 again (command palette, "Deploy Latest Commit", on the connected branch), and check in Deployments again which commit it builds. If the 1.x commit has already started on the run copy, that copy is migrated and useless: set `DATABASE_PATH` to the dated copy and deploy (it is then no longer clean, so once the legacy build runs, make a fresh copy of it by step 2). Then check `/health` and the legacy page. The migrated `live-mini.db` and the dated copy stay untouched. From now on the `Database path:` line of step 5 shows the run copy, not `/data/live-mini.db`.
3. What the legacy line received between the copies and the push, and everything 1.x received, is not in the copy: events and keys created on 1.x before the way back have to be created again.

**Going forward again.** `production` is no longer an ancestor of `main`, so the push of step 4 is refused. Before anything else repeat step 2 with a new stamp: it copies the database in use (the run copy, which holds what the legacy line received since), and it cannot overwrite the earlier copies. Keep `DATABASE_PATH` as it is, so that 1.x migrates the run copy; set it to the new `<stamp>-run.db` only for a further way back. Then bring `production` to `main` by a commit with `main`'s tree and both parents, as in "Hosted check of the new line on staging", step 1:

```bash
git fetch origin
C=$(git commit-tree 'origin/main^{tree}' -p origin/production -p origin/main -m "chore: bring production to main")
git diff --stat "${C:?}" origin/main   # prints nothing: the commit has main's tree
git push origin "${C:?}:refs/heads/production"
```

From then on `production` is never an ancestor of a later `main`, so every following deploy uses this commit instead of the fast-forward of step 4.

Setting `DATABASE_PATH` before the push of step 4 on the first deploy would start the 1.x build on the copy and migrate that one too.

---

## Smoke test checklist

Copy-paste to verify an environment after any deploy (`URL` is the staging or the production address from the table above):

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

# 6. Stale asset fallback guard: a request that does not accept HTML gets JSON, never the page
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

How the current `main` gets onto `staging`, how an event is created there and how the tier-4 checks run against the hosted service. It never touches `production`, a Railway setting, variable, volume or domain, and changes no Railway state by command: the only deploy is the one the host starts by itself after the push of step 1.

**1. Bring `staging` to `main`.** `staging` is not an ancestor of `main`, so merge `main` into it with `main`'s tree, without force:

```bash
git fetch origin
C=$(git commit-tree 'origin/main^{tree}' -p origin/staging -p origin/main -m "chore: bring staging to main")
git diff --stat "${C:?}" origin/main   # prints nothing: the merge has main's tree
git push origin "${C:?}:refs/heads/staging"
```

Only a `main` commit whose CI run is green (no CI runs on `staging`, see "Environments"). Railway deploys the push by itself. Watch it read-only: the build log has no `401`/`403` at `npm ci` (the project variable `NODE_AUTH_TOKEN` reads `@opencanoetiming` and `@czechcanoe`), the deploy log lists the migrations it applied and `Server listening`, and `/health` answers 200. The legacy tables stay in the database untouched; nothing reads them.

**2. Provision one event** in the service's shell (Railway CLI logged in and linked to the project, environment `staging`). It runs the same command as locally on the service's own database (`DATABASE_PATH=/data/live-mini.db` is set there) and prints `eventId`, `organiserId` and the key:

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

The host closes every HTTP request after 15 minutes, also one that keeps transferring data (Railway, Public Networking "Specs & Limits"), so a stream ends about 15 minutes after it was opened. An open page notices the end at once, opens the stream again and reads the event again (CONTRACTS 8.4); measured on staging, the on-course panel was marked stale for about 2 s and the page was back after 3 s, without a reload. A measurement of idle stretches therefore opens its own stream at the start of the stretch and keeps it shorter than 15 minutes. The route sends the stream whatever the `Accept` header says.

---

## Access and secrets

Names only; values live in the host's variables and in your password manager, never in the repository.

| Name | Where it is set | What for |
|---|---|---|
| `MASTER_PASSWORDS` | Railway service variable, one value per environment | The master credential of `/admin/v1` and the page `#/admin`. |
| `NODE_AUTH_TOKEN` | GitHub Actions repository secret; Railway service variable (build time); your shell for local installs | A classic GitHub token with `read:packages`, from an account that can read `@czechcanoe/rvp-design-system` and `@opencanoetiming/c123-contract`. See [.npmrc.example](../.npmrc.example). The committed `.npmrc` reads it from the environment. |

Both environments have their own `MASTER_PASSWORDS` and their own volume mounted at `/data`.

To operate the service you need an account on the Railway project, or a token for it. The Railway CLI (`npm i -g @railway/cli`, or the installer on railway.com) works after `railway login` (`railway login --browserless` on a machine without a browser) and `railway link` in the checkout; pass `--environment staging` or `--environment production` explicitly instead of relying on what is linked. For unattended use Railway documents account and project tokens (<https://docs.railway.com/>); which variable a token goes in depends on its kind, so read the page of the kind you create.

---

## Runtime operations

### Fetching logs

**Dashboard:** Project → service `c123-live-mini` → Deployments → the active deployment → View Logs (live stream, severity filter).

**CLI:** `railway logs --latest --deployment --service c123-live-mini --environment staging` reads the deploy log of the newest deployment (without `--latest` it is the last successful one; without `--deployment` a failed deployment shows its build log); `railway logs <id> --build` reads the build log of a given deployment (ids are in the Dashboard's Deployments list). `railway ssh --service c123-live-mini --environment staging` opens a shell in the container.

### Inspecting the `/data` volume (SQLite DB)

The volume is mounted at `/data`. The database is `live-mini.db`, in WAL mode: while the service runs, `live-mini.db-wal` and `live-mini.db-shm` lie beside it, and the newest writes are in the `-wal` file. A copy of `live-mini.db` alone is no backup; see "Deploy to production", step 2.

**Size and file listing:**
```bash
railway ssh --service c123-live-mini --environment staging -- 'du -sh /data && ls -lah /data/; ls -lah /data/backup/ 2>/dev/null || true'
```

**SQLite schema / row counts / per-table disk usage** via better-sqlite3 in the container (the sqlite3 CLI is not installed in the Nixpacks image):
```bash
SCRIPT=$(cat <<'EOF'
const db = require('better-sqlite3')(process.env.DATABASE_PATH || '/data/live-mini.db', { readonly: true });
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

Why base64: it avoids quote-escaping when passing a multiline JS snippet through two shell layers (local shell → Railway SSH → container shell).

### Forcing a redeploy

```bash
railway redeploy --service c123-live-mini --environment staging --yes
```

Or push an empty commit to the branch the environment watches (`staging` for staging; see "Environments"); Railway deploys it (on `production` once CI is green; on `staging` at once, no CI runs there). A push to `main` deploys nothing.

### Inspecting and updating variables

In the Dashboard: Project → service → Variables, select the environment. A change is staged: review and deploy it in the Dashboard for it to apply. The values of tokens and passwords are shown in clear: do not paste a screenshot or a listing anywhere public. A build-time variable (`NODE_AUTH_TOKEN`, `VITE_*`) is read by the next build, not by a restart.

---

## Environment variables on Railway

Both environments carry the same set; `MASTER_PASSWORDS` differs. The full list of what the server and the build read, with defaults, is in the [README](../README.md#environment-variables); the limits are explained in "A crowd behind one address" below.

| Variable | Purpose |
|---|---|
| `NODE_ENV=production` | Activates SPA serving, HSTS and the check that `MASTER_PASSWORDS` is set. |
| `DATABASE_PATH=/data/live-mini.db` | SQLite on the mounted volume. |
| `MASTER_PASSWORDS=<strong-password>` | Master credential, mandatory in production, a different value per environment (`openssl rand -base64 24`). |
| `NODE_AUTH_TOKEN=<token>` | Build-time GitHub Packages token, the same across environments. |
| `NPM_CONFIG_INCLUDE=dev,optional` | Makes `npm ci` install devDependencies (TypeScript, Vite) during the Nixpacks build even with `NODE_ENV=production`; Railway's build environment honours `NODE_ENV` strictly during install. |
| `TRUST_PROXY_HOPS` | Not set on Railway: the default `1` is the host's one proxy. It decides whether per-address limits see the visitor. |
| `RAILWAY_*` | Service metadata injected by Railway, read-only. |

The rate limits and stream caps (`PUBLIC_RATE_*`, `STREAM_*`, `BAD_KEY_*`) are not set on Railway either; the code defaults apply. Their meaning is in the README and below. In the log, a stream over a cap reads `public stream refused: too many open streams ...` (one line per refused request) and a dropped reader `public stream dropped: unsent bytes over the limit` or `blocked for too long` (one line per dropped stream).

### Build-time client branding (`VITE_*`)

These variables are read by Vite **during the build** (`vite build`) and baked into the JS bundle. Changing a value requires a **redeploy**; they are not runtime config. Unset, the page uses its own texts.

| Variable | Default | What it controls |
|---|---|---|
| `VITE_APP_NAME` | `ČSK Live` (the same in every language) | Header title (satellite breadcrumb) |
| `VITE_APP_SUBTITLE` | the language catalogue's text, in the visitor's language (Czech: `Živé výsledky kanoistického slalomu`) | Heading of the event list page (one colour) |
| `VITE_HOME_LINK` | `https://kanoe.cz` | Satellite header back-link URL |
| `VITE_HOME_LINK_LABEL` | the language catalogue's text, in the visitor's language (Czech: `Zpět na kanoe.cz`) | Satellite header back-link text |

The page has five languages (Czech, English, German, Italian, Polish). A set value replaces the text in all of them: the page then shows one fixed text for every visitor. An empty value counts as unset.

To change branding for an environment:

1. Edit the variable in the Dashboard (Project → service → Variables → select environment).
2. Review and deploy the staged change in the Dashboard (a variable edit alone starts no deploy, and a redeploy without it builds the old value).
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

Then read the deployment log (`railway logs --latest --service c123-live-mini --environment production`, or the Dashboard's View Logs) and find the request line of that call: `incoming request` with `"url":"/public/events"` and `"remoteAddress":"<address>"`. The check passes when `remoteAddress` is your own public address. If it is an address inside the host's network (a private `10.`, `100.64.` or `172.16-31.` address) or the same for requests from different machines, the service sees the proxy, not the visitor: `TRUST_PROXY_HOPS` does not match what is in front of the service, and the limits are shared by everyone.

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

1. "Create event": the organiser (type a name, or pick one under "Same organiser as" when it already has an event, so no second organiser is created), the name, and optionally subtitle, venue, facility, start and end date (`YYYY-MM-DD`, both or none; without both dates the subtitle, venue and facility are not saved, and the page says so and does not send them) and the birth-date setting; "Create".
2. The dialog that opens shows the event's key once, with a "Copy" button. Save it in the bridge before closing the dialog: closing it removes the key from the page, and the list shows keys by `keyId` only. A lost key is replaced with "Issue key" and "Revoke" on the old one.
3. On the event's card: change the name, the organiser's name (it renames the organiser for all its events), the birth-date setting and the details ("Save changes"), set the state ("Set state"; `official` asks for a confirmation), pick an image (PNG, JPEG or WebP, at most 512 KiB; checked in the page and again by the service) or "Remove image".
4. "Revoke" on a key and "Delete event" each ask for a confirmation that names the event.

The page adds no route: it calls the master routes above, and the `curl` forms stay the way to script them.

**Point a bridge at the service.** On the venue's c123-server, in the admin page's Live panel: the address of the service (`$URL`) and the event's key, then "Send to live". Its state shows there (`pending`, last accepted push, last error); a `401` or `403` means a wrong or revoked key. The bridge pushes race data, race states and each Course's layout; it sends nothing about the event itself (name, details, state, image are set as above). When it was offline it pushes the current state again on its own; nothing on live expires meanwhile.

**A weekend run as several timing files.** Each file is its own event on site ("Start a new event") and its own live event with its own key, created ahead; the bridge gets the key of the file it runs. The calendar shows one entry per file. A weekend kept in one file is one event with both days.

## Load a finished event from its final XML

How an agent turns one final Canoe123 XML into one finished event on the hosted service. The on-site process of `../c123-server` (a checkout of c123-server 2.x next to this one, dependencies installed) reads the file alone, with no TCP source, and its bridge pushes the whole event to the service. Run it against `production` only when that service runs the new line and the maintainer has handed over the file.

**What the maintainer gives per file:** the file; which event it becomes (name, dates, organiser, and the state: `finished`, or `official` on request); for a file with several races or days, which part becomes which event. The script loads a whole file as one event and cuts nothing. A file that holds several races of a day as sub-classes (`K1M-HO`, `K1M-ST`, ...) becomes several classes of the one event, each with its own runs, no grouping under the base class; cutting a file into several events is the job of c123-xml-tools, when a real file asks for it.

**The command.** With the master credential the script first creates the event (name, organiser, dates as given, state `upcoming`) and uses the key it gets; with the key of an event created earlier it loads into that event. Pass the credentials in the environment so that they stay out of the shell history:

```bash
URL="https://<the service>"
LIVE_MASTER_KEY="<one of the service's MASTER_PASSWORDS>" \
  npm run load:event -- --xml <absolute path of the file> --live $URL --name "<name>" --organiser "<organiser>" --start 2026-09-19 --end 2026-09-20 [--status official]
# or into an existing event:
LIVE_KEY="<the event's key>" npm run load:event -- --xml <absolute path of the file> --live $URL [--status official]
```

Give the file as an **absolute path**: the on-site process is started in the `c123-server` directory and gets the path unchanged, so a relative path is looked for there. With the master credential the empty event has then already been created on the service, and the script waits for a delivery that never comes until its timeout, with a message that does not name the file.

It starts the on-site process on a fresh data directory, waits until the bridge reports nothing left to send (`pendingResources` 0, something accepted, nothing new for `--settle` seconds, default 10; gives up with a reason after `--timeout` minutes, default 30), sets the state, stops the process and removes the directory, and prints (as it goes) the on-site address, then the public address (`$URL/#/events/<eventId>`) and `pushed: N classes, N phases, N attempts` read back from the service, then `N refused` with each refused push (method, path, status, code). It deletes nothing on the service. Exit 0 means loaded and nothing refused; 1 means it did not load or something was refused (the state is then left as it is); 2 is a usage error. `--hold <seconds>` keeps the process running that long after delivery and before the state is set, for `npm run check:live -- --onsite http://127.0.0.1:<port> --live $URL --event <eventId>` (the first line printed names the on-site address; start the check from a second terminal). The on-site process reports its TCP source as `not-configured`, which is expected here.

**The check.** Open the printed address: the calendar entry has the name, dates and organiser given and the state asked for; open a class, a result page of a single-run class and of a two-run class, and the run detail of one athlete.

**What the loaded event shows that a live one does not.** The "as of" of its results is the time of the load, not of the race, and the event reads as "receiving" for a short while after the load (seen on staging). Nothing is on course. Event ids and addresses of any earlier live event are not kept: the loaded event has a new id and a new address, and an old address is not redirected.

**A file that does not load cleanly** (a refused push, a failure, or a page that looks wrong): leave the event out, note the file and the output, spend no effort on repairing it. A test event loaded by mistake is removed with `DELETE $URL/admin/v1/events/<eventId>` (see "Delete an event"); a partly loaded one is loaded again into a new event.

## Troubleshooting

### Deploy failing in CI / Railway build with rolldown / native binding error

Check `node_modules/rolldown/` was not re-introduced. The CI regression guard in `.github/workflows/ci.yml` should catch this automatically, but if you hit it locally:
- Look at `package.json` root `overrides.vite` — it should still pin `~7.1.9`
- `npm ls vite` should report exactly one resolved version

Full story: [DEVLOG 2026-04-10](../DEVLOG.md).

### Deploy showing as FAILED in Railway but no obvious error in the log

Pull the full build log with the CLI (the Dashboard sometimes truncates):
```bash
railway logs <id> --build
```

If the build phase is clean and the healthcheck times out, the server is probably crashing at start. Read the deploy log of the failed deployment (Dashboard → Deployments, or `railway logs --latest --deployment --service c123-live-mini --environment <env>`, which shows the deploy log where a failed deployment would otherwise show its build log).

Most common crashes:
- `[FATAL] NODE_ENV=production requires MASTER_PASSWORDS` → env var missing / misspelled (the server exits before it opens the database, which stays untouched)
- `Migration failed: ... previously executed migration 014_live_store is missing` → the legacy build started on a database that 1.x migrated; see "Deploy to production", the way back
- `EACCES /data/...` → volume not mounted or misconfigured

### Green deploy, but the page answers 404

The server does not crash when the client build is missing: it starts, `/health` answers `200` and the deploy turns green, but the deploy log carries `Production mode: client dist directory not found; SPA static hosting disabled`, and the page answers `404` (the API still works). Look for a vite error in the build log of the same deploy; smoke test 2 catches it.

### Service not waking up after Serverless sleep

The first request after sleep takes 5–10 s. If you need to force a wake (e.g. before a race), just hit `/health` once and ignore the result.

### Volume near the Free plan limit (500 MB)

`du -sh /data` and the per-table listing under "Inspecting the `/data` volume" show where the space is. The 1.x line writes only the `live_*` tables (the legacy tables stay, unread; `ingest_records` is no longer written). If the volume fills:

- Delete old events with `DELETE $URL/admin/v1/events/<eventId>` (master credential); everything stored under an event goes with it.
- On a database that the legacy line wrote, the legacy tables (`events`, `categories`, `classes`, `participants`, `races`, `results`, `courses`, `ingest_records`) hold most of the old data and 1.x never reads them. Drop them only after a backup of the database (see "Deploy to production", step 2), and note that the legacy build cannot run on the database afterwards.
- A SQL `VACUUM` on the live DB compacts freelist pages, but it locks the DB briefly and needs free space for a second copy.

### GitHub Actions CI failing with 401 on `npm ci`

`NODE_AUTH_TOKEN` repo secret is missing, expired, lacks `read:packages`, or is not SSO-authorized for the `CzechCanoe` and `OpenCanoeTiming` organizations. See [.npmrc.example](../.npmrc.example) for setup.

---

## Links

- Architecture: [ARCHITECTURE.md § Production Deployment Model](ARCHITECTURE.md#production-deployment-model)
- Post-mortem: [DEVLOG 2026-04-10](../DEVLOG.md)
- Railway docs: https://docs.railway.com/
- Railway status: https://status.railway.com/
