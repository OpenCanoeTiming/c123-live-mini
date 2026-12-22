# Claude Code Instructions - C123 Live Mini

## Project

C123 Live Mini - minimalistic live results for canoe slalom races timed with Canoe123.

**GitHub:** OpenCanoeTiming/c123-live-mini | **License:** MIT

**Status:** Rebuild 2026/27: `main` is the new line (M5 Live); the production service still runs `legacy-2026` (v0.13.0)

---

## Rebuild 2026/27 — read first

- **Design (normative):** c123-server `main`, `docs/arch/` — start at `README.md` (reading order, implementation sequence); then `CONTRACTS.md`, `DECISIONS/ADR-*`, `TEST-ARCHITECTURE.md`. Point to it, never restate it. A default for a case nobody recorded gets no rule; a maintainer ruling is one row in `docs/arch/RULINGS.md`.
- **Legacy line:** venues run tag `legacy-2026`; branch `legacy/2026` takes `fix:` commits only. `main` is the rebuild, in place: replaced code is deleted, never kept beside the new.
- **Releases:** rebuild releases are 0.x and reach no venue; `Release-As: 1.0.0` only when M6 Release 1.0 closes.
- **Target:** the Jarní slalom, early April 2027, slalom only. Everything runs on the new line, the new live included: no shadow run, the legacy line is the fallback. Order of work: server shell → scoreboard → penalty-check → live-mini.
- **Work items:** one issue each in project "Rebuild 2026/27" (https://github.com/orgs/OpenCanoeTiming/projects/3), milestones M2 Server shell · M3 Scoreboard · M4 Penalty-check · M5 Live · M6 Release 1.0 (Jarní slalom). The milestone `Hardening (after Jarní slalom)` is a parking place: nobody works on it before the race.
- **How a change is made:** c123-server `CONTRIBUTING.md`. The failing test is its own commit before the code that passes it; a review blocks only for a defect; no rule or test for a situation nobody recorded. Tiers and the `Clock` rule: `TEST-ARCHITECTURE.md` §3, §5.
- **Client repos:** definition of done = `CLIENT-OBLIGATIONS.md` Common + "live-mini-server" + "live-mini-client". A wrong obligation is fixed in c123-server `docs/arch` (same PR as the cited section, or label `obligations-unchanged`), never by deviating here.
- **Upstream provenance** stays in the private c123-protocol-docs repo; public repos state behaviour only, never how it was established.
- **Git:** conventional commits; Release Please owns versions and CHANGELOG; squash merges; `git add <file>`, never commit `.claude/` or `.superpowers/`. Czech with the maintainer, English in code, commits and docs.

---

## Architecture

> **Full details:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

```
┌──────────────┐     TCP/XML     ┌──────────────┐  PUT /ingest/v2  ┌──────────────────┐  REST + SSE  ┌─────────────┐
│  Canoe123    │ ──────────────► │  c123-server  │ ───────────────► │ live-mini-server  │ ───────────► │  live-mini   │
│  (timing)    │                 │  (bridge)     │                  │ (cloud/Railway)   │              │  (browser)   │
└──────────────┘                 └──────────────┘                  └──────────────────┘              └─────────────┘
```

CONTRACTS §8: the bridge pushes one resource at a time (§8.3) with the event's key; the client hydrates from `/public` and follows the event's SSE stream (§8.4). live-mini-server applies only the invariants §8.3 lists and recomputes nothing (ADR-005, ADR-012): it stores, assembles standings from pushed placements, moves the event's state by the three rules of §8.3, and serves. Events, keys, details, image and state: the master routes `/admin/v1` (`X-Master-Key`) and the event resource `/ingest/v2/event` (`X-API-Key`), §8.1.

### Tech Stack

| Component | Technology |
|-----------|------------|
| Monorepo | npm workspaces (`packages/server`, `packages/client`) |
| Contract | `@opencanoetiming/c123-contract`, pinned in both packages (types, schemas, tier-1 vectors) |
| Backend | Node.js 20 LTS, TypeScript 5.x strict, Fastify, Kysely, better-sqlite3, zod; the live tier in `src/live` |
| Database | SQLite file-based (`packages/server/data/live-mini.db`), `live_*` tables (the legacy tables stay, unread) |
| Frontend | React 19, Vite, wouter |
| Design System | @czechcanoe/rvp-design-system (public-facing) |
| Deployment | Railway, `staging` and `production` environments — see `docs/RUNBOOK.md` |

---

## Key References

| Purpose | Path |
|---------|------|
| **Definition of done (M5)** | `../c123-server/docs/arch/CLIENT-OBLIGATIONS.md` → Common + "live-mini-server" + "live-mini-client" |
| **Architecture: server and client parts, credentials, the event's state** | `docs/ARCHITECTURE.md` |
| **Tests, guards, the two local checks** | `docs/TESTING.md` |
| **Runbook** (staging URL, Railway access, smoke tests, events, keys and bridges on the new line, troubleshooting) | `docs/RUNBOOK.md` |
| **Post-mortems / lessons** | `DEVLOG.md` |
| **C123 protocol (XML, TCP)** | `../c123-protocol-docs/` |
| **c123-server (data source)** | `../c123-server/` |
| **Design system** | [rvp-design-system](https://github.com/CzechCanoe/rvp-design-system/) |
| **History of the legacy line** | `specs/` (features 001-010), `docs/data-model.md`, `docs/api/client-api.md`: read-only, not the new line |

---

## Important Rules

1. **Design system only** — Frontend must strictly use `@czechcanoe/rvp-design-system`. No inline styles or local overrides.
2. **Events through live's own API** (§8.1): the master credential for everything about events and keys (the page `#/admin`, or `curl`), the event's key for its name, details, state and image. The venue's bridge sends race data only. Organiser corrections (CONTRACTS §8.5) are an authenticated API on live-mini itself, accepted whether or not the bridge is online.
3. **Mobile-first** — Frontend optimized for spectators on phones at the venue.
4. **Local installs need a token** — `@opencanoetiming/*` and `@czechcanoe/*` packages come from GitHub Packages. Run `gh auth refresh -s read:packages` once, then `NODE_AUTH_TOKEN=$(gh auth token) npm ci`. CI uses the repository secret `NODE_AUTH_TOKEN`.
5. **A comment or a test name says why, in words** — a ruling (R-nn) or a section of `docs/arch` may be named where it is the reason, beside the words; never an issue number, a pull request number or a review round. Issue numbers belong in commit messages and pull request bodies.

---

## Development

```bash
npm run dev      # server + client
npm test         # vitest, all workspaces
npm run lint -w @c123-live-mini/client   # the Clock rule
```

The client reads `/public/...` and the event's SSE stream, same origin; the dev server proxies `/public`, `/ingest` and `/api` → `localhost:3000`. It calls nothing under `/api` and opens no WebSocket. Tiers, guards and fixtures: `docs/TESTING.md`. To run the new line locally (provision an event, start, point a bridge at it, or a fixture): README "The new line locally".

### Check against a recording (`npm run check:live`)

Tier 4, local, not in CI (the recordings are not public). It proves that the public reads equal the on-site reads on a replayed race.

POSIX shell:

```bash
NODE_AUTH_TOKEN=$(gh auth token) npm ci
npm run build -w @c123-live-mini/server
# 1. provision one event on a temporary database (prints eventId and key), then start the live service on it
DATABASE_PATH=<tmp>/live.db npm run live:provision -w @c123-live-mini/server -- --organiser "Check" --name "Replay"
DATABASE_PATH=<tmp>/live.db PORT=3911 node packages/server/dist/index.js
# 2. replay a recording through the c123-server dev environment, the bridge pointed at that service and key
(cd ../c123-server && node scripts/dev-env.mjs --recording 2026-04-18-jarni-so-odp --speed 30 --state-dir <dir> --live-url http://127.0.0.1:3911 --live-key <key>)
# 3. compare; --player is player.controlPort of <dir>/state.json
npm run check:live -- --onsite http://127.0.0.1:<onsite port> --live http://127.0.0.1:3911 --event <eventId> --player http://127.0.0.1:<control port>
```

PowerShell:

```powershell
$env:NODE_AUTH_TOKEN = (gh auth token); npm ci
npm run build -w @c123-live-mini/server
$env:DATABASE_PATH = "<tmp>\live.db"; npm run live:provision -w @c123-live-mini/server -- --organiser "Check" --name "Replay"
$env:DATABASE_PATH = "<tmp>\live.db"; $env:PORT = "3911"; node packages/server/dist/index.js     # in its own window
node ..\c123-server\scripts\dev-env.mjs --recording 2026-04-18-jarni-so-odp --speed 30 --state-dir <dir> --live-url http://127.0.0.1:3911 --live-key <key>
npm run check:live -- --onsite http://127.0.0.1:<onsite port> --live http://127.0.0.1:3911 --event <eventId> --player http://127.0.0.1:<control port>
```

The recipe passes `--player`: the wait then also requires the player to report the end of the recording. Without it the script waits for quiet only. An on-site server with no classes fails the run.

Exit 0: no difference; 1: differences printed; 2: usage or an unreachable address. A difference is never waived in the script; it compares by the contract's rules: nullable bare Phase fields (CONTRACTS 8.3: on-site non-`known` equals live `unavailable`/`not-applicable`), courses whose gates are known (2.12), each compared whole with `layout`, `slots` and `captions` (8.3: an on-site value that is not `known` equals live `not-yet`, since the bridge leaves it out), each Entry whole (`displayName`, `club`, `nation`, `eventBib`, `members`; the three nullable ones as a Phase's), no `asOf` of a Standing. While it waits it compares the order of the on-course set every second, at a moment the on-site set is steady and the bridge has nothing pending; with `--player` at least one such sample with two or more riders on course is required, so start it while the replay runs (step 3 right after step 2). Run it with a c123-server that pushes a Course's layout (c123-server#496 or later); an older one fails on the Course compare. The quiet signal is the live service's `asOfSeq` (the on-site one never rests: its heartbeat takes a sequence number every 10 s of its clock).

### Check on a recording with the client open (`npm run check:race`)

Tier 4, local, not in CI. The whole new line: the dev environment replays `2026-04-18-jarni-so-odp` at speed 15 (about 12 min), its bridge pushes to a local live service, and a headless Chromium (Playwright) has the built client open from before the replay starts and never reloads it. The live service serves the client build on its own origin, so the check starts no process. At the end it compares what the client shows with the on-site server: the on-course panel while the replay runs, then every day, class and round of the open tab (result tables against `/api/classes/{classId}/standings`, start lists against `/api/phases/{phaseId}/attempts`) and a fresh second tab. Start `check:race` first: it opens the tabs on the still empty event and waits for `state.json` in `--state-dir`; then start the replay with the same `--state-dir`. Use a fresh database and event per run. Install the browser build once: `npx playwright install chromium` (or use `PLAYWRIGHT_BROWSERS_PATH`).

POSIX shell (from the repository root; `<tmp>` is a fresh directory):

```bash
NODE_AUTH_TOKEN=$(gh auth token) npm ci
npm run build
DATABASE_PATH=<tmp>/live.db npm run live:provision -w @c123-live-mini/server -- --organiser "Check" --name "Replay"
DATABASE_PATH=<tmp>/live.db PORT=3921 NODE_ENV=production MASTER_PASSWORDS=check node packages/server/dist/index.js     # own terminal
npm run check:race -- --live http://127.0.0.1:3921 --event <eventId> --state-dir <tmp>/state                              # own terminal
(cd ../c123-server && node scripts/dev-env.mjs --recording 2026-04-18-jarni-so-odp --speed 15 --state-dir <tmp>/state --live-url http://127.0.0.1:3921 --live-key <key>)
```

PowerShell:

```powershell
$env:NODE_AUTH_TOKEN = (gh auth token); npm ci
npm run build
$env:DATABASE_PATH = "<tmp>\live.db"; npm run live:provision -w @c123-live-mini/server -- --organiser "Check" --name "Replay"
$env:DATABASE_PATH = "<tmp>\live.db"; $env:PORT = "3921"; $env:NODE_ENV = "production"; $env:MASTER_PASSWORDS = "check"; node packages/server/dist/index.js     # own window
npm run check:race -- --live http://127.0.0.1:3921 --event <eventId> --state-dir <tmp>\state                                # own window
node ..\c123-server\scripts\dev-env.mjs --recording 2026-04-18-jarni-so-odp --speed 15 --state-dir <tmp>\state --live-url http://127.0.0.1:3921 --live-key <key>
```

Flags: `--late` opens the first tab after the replay (must pass too); `--self-test` drops one stream frame on its way to the first tab, which must then differ from the on-site tables while the fresh tab agrees; `--headed` shows the browser. Exit 0: no difference; 1: differences printed; 2: usage or an unreachable address. A difference is never waived in the script. The event must be `upcoming` before the replay and `live` at some sample during it (both logged); the calendar tab is checked right after the end, under the group of the state the event read serves (CONTRACTS 8.3, 8.4).

### Railway access

Railway CLI + MCP server (`@railway/mcp-server`) are wired up via `.mcp.json` (project-scoped, committed). Auth is shared with the local Railway CLI — run `railway login --browserless` once per machine to enable both.

`railway link` should point at the env you're debugging — typically `staging`. Switch with `railway environment <name>`. From the MCP server you can read logs and variables for either env without changing the link (tools take an env arg).

---

## Workflow

Every issue goes through 4 phases. **Each phase updates the issue** so progress is visible in GitHub.

### 1. Rozbor (Analysis) → comment on issue

Before any code, post an analysis comment to the issue:
- **What & why** — restate the problem in own words, confirm understanding
- **Challenge the idea** — is this the right solution? Simpler alternatives? Over-engineering risk?
- **Scope** — what's in, what's explicitly out
- **Risks & open questions** — unknowns, dependencies, edge cases
- Use `/second-opinion` for non-trivial architectural or design decisions

### 2. Plan → comment on issue

- Use Claude Code plan mode to design implementation
- **Post plan summary to the issue:** key decisions, files to change, rough approach
- For larger features: include detailed plan outline (phases, key tasks)
- Get user confirmation before starting implementation

### 3. Implement → update issue with progress

- Create branch from main
- Commit incrementally, push regularly
- **Comment on issue** with progress updates (what's done, what's next, any blockers)
- For multi-phase features: update after each phase

### 4. PR & Review → link PR to issue

- **Every issue must result in a PR** with `Closes #N`
- Run `/second-opinion` or independent sub-agent review on the PR diff before requesting human review
- Include the verification: commands run, exit codes, CI run link; for a migration item, the CLIENT-OBLIGATIONS lines it closes
- PR description summarizes what changed and why

### Branching

**Long-lived branches:**

| Branch | Role | Deploys to | Rules |
|---|---|---|---|
| `main` | Clean trunk, source of truth | — | Only via merged PR. Linear history preferred. |
| `staging` | WIP / experimental | Railway `staging` env | Free-for-all, force-push OK. Disposable — anything valuable must land in `main` via PR. |
| `production` | Release | Railway `production` env | Fast-forward from `main` only. |

**Feature branches** (created from `main`):

| Issue Type | Branch Pattern | Example |
|------------|----------------|---------|
| Feature | `feat/{N}-{slug}` | `feat/103-category-status` |
| Bug | `fix-{N}-{slug}` | `fix-99-ws-reconnect` |

To test something on the live staging URL before opening a PR: push the feature branch to `staging` (`git push -f origin HEAD:staging`). Don't push WIP to `main`.

When the Railway service is switched to `main` as the rebuild's dev host (its own issue), update this table and `docs/RUNBOOK.md` in the same PR.

---

## DEVLOG.md

Append-only record of dead ends, surprising problems, and their solutions. Strictly append — never edit or delete existing entries.

### Entry format
```markdown
## YYYY-MM-DD — Short description

**Problem:** What went wrong or didn't work
**Attempted:** What was tried
**Solution:** What actually worked (or: still open)
**Lesson:** What to remember next time
```

---

## Language

- **Communication:** Czech
- **Code, commits:** English
- **Documentation:** English

---

## Versioning & Releases

This project uses **Release Please** (commit-based) for automatic versioning of the whole monorepo. **Never manually bump any `package.json` version or edit `CHANGELOG.md`** — Release Please owns all of them via its rolling release PR.

### How it works

1. Every push to `main` runs `.github/workflows/release-please.yml`.
2. Release Please keeps a rolling **release PR** open (label `autorelease: pending`) that aggregates pending changes and proposes the next version.
3. release-please tracks **only the root** `c123-live-mini` package. The two workspace `package.json` files (`packages/client`, `packages/server`) and their `package-lock.json` workspace entries are bumped via `extra-files`, so all three stay on the **same version** automatically. There is one root `CHANGELOG.md` for the whole repo (per-package CHANGELOG files in `packages/*/` are frozen historical records from the pre-2026-04-29 multi-package config — not updated anymore).
4. Merging the release PR creates:
   - A commit `chore(main): release X.Y.Z` on `main` that bumps all three `package.json` files plus the matching `package-lock.json` entries
   - A single git tag `vX.Y.Z` (no per-package tag because `include-component-in-tag: false`)
   - A GitHub Release with generated CHANGELOG
5. A merge to `main` deploys nothing: Railway `staging` deploys the `staging` branch, `production` the `production` branch (see `docs/RUNBOOK.md`). Promoting `main` → `production` is a separate manual fast-forward.
6. The client footer shows `__APP_VERSION__`, which `packages/client/vite.config.ts` reads from `packages/client/package.json` at build time, so it stays in sync automatically.

### Commit types and bump rules

| Commit type | Bump | Shown in CHANGELOG |
|---|---|---|
| `feat:` / `feat(client):` / `feat(server):` | **minor** (see 0.x note) | ✓ Features |
| `fix:` / `perf:` | **patch** | ✓ Bug Fixes / Performance |
| `feat!:` or `BREAKING CHANGE:` | **minor** (see 0.x note) | ✓ Features |
| `revert:` | none | ✓ Reverts |
| `docs:` | none | hidden |
| `chore:` / `ci:` / `test:` / `style:` / `refactor:` / `build:` | **none** | hidden |
| `chore(deps):` / `chore(deps-dev):` (dependabot) | **none** | hidden |

**0.x series note:** Project is configured with `bump-minor-pre-major: true`. While in 0.x, `feat!:` bumps **minor** instead of major so breaking changes don't accidentally promote to 1.0.0. See "Graduating to 1.0.0" below.

### Rules for agents preparing PRs

1. **Always use conventional commits** (`feat:`, `fix:`, `chore:`...). Release Please reads commit prefixes to decide bumps.
2. **Don't edit any `package.json` version or `CHANGELOG.md`** in regular PRs — Release Please owns those.
3. **Use scopes sparingly and consistently.** `feat(client):` and `feat(server):` are OK (they just show up in the changelog section header). Scopes don't change the bump rule — whole monorepo still bumps together.
4. **Don't merge the release PR together with feature PRs** — it must be the last to merge in a release cycle.
5. **PR title should keep the commit prefix** (squash merges — ensure the final merged commit stays conventional).
6. **Never commit skill state** — `.superpowers/` and `.claude/` are already in `.gitignore`. Still prefer `git add <file>` over `git add -A`.
7. **Contract types come from `@opencanoetiming/c123-contract`** (pinned in both packages); nothing restates the contract, and nothing is imported from another repository (CLIENT-OBLIGATIONS, Common; `repoGuards.test.ts` in each package).

### Graduating to 1.0.0

1.0.0 is minted only on the commit that closes milestone M6 Release 1.0 (maintainer decision), with this footer:

```
Release-As: 1.0.0
```
