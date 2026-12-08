# Testing

The tiers, the fixture format and the `Clock` rule are defined in c123-server `docs/arch/TEST-ARCHITECTURE.md` (§3, §4, §5); this page only states how live-mini meets them. `npm test` runs everything below except tier 4; CI runs it with the client's lint and the build.

## What runs where

| Tier | Where | What |
|---|---|---|
| 1 | `packages/server/src/live/merge.vectors.test.ts` | The 24 conformance vectors of the live tier (CONFORMANCE-VECTORS §1), read from the pinned `@opencanoetiming/c123-contract` and fed through the thin adapter `src/live/testing/vector-adapter.ts` into the live merge. The client runs none (CLIENT-OBLIGATIONS L133; a guard holds it, below). |
| 1 | `packages/server/tests/live/calendar.test.ts`, `src/live/calendar-status.test.ts` | The calendar's `receiving` window: just under, exactly at and just over 5 minutes, on an injected `Clock`. |
| unit and integration | `packages/server/src/live/*.test.ts`, `packages/server/tests/live/*.test.ts` | The merge, the standings, the ingest unit, the store, the event's state; every route through `app.inject` on an in-memory database: ingest v2, the event resource, the image, the master routes, the public reads, the stream, tenant isolation, the security headers, the production page. |
| 3 | `packages/client/src` | The store, the transport, the view-models and the pages, on fixtures through the harness and a test `Clock` (below). |
| guards | `packages/client/src/repoGuards.test.ts`, `packages/server/tests/live/repoGuards.test.ts`, the boundary and `legacyRemoved` tests | Rows proved by absence: each fails when the code returns (below). |
| 4 | `npm run check:live`, `npm run check:race` | Local, not in CI: the recordings are not public. Recipes in `CLAUDE.md`. |

## The Clock (TEST-ARCHITECTURE §5)

The client's one production `Clock` is `src/clock.ts`: `createBrowserClock()` from `@czechcanoe/rvp-design-system`. Tests use the same package's `createTestClock()`, never a global fake-timer patch. Of the contract's `Clock` duties the design system's `Clock` covers all three, so the app wraps nothing:

| Duty | Production (`createBrowserClock`) | Test (`createTestClock`) |
|---|---|---|
| `now` | `now()`, the wall clock | `now()`, virtual; set at creation |
| timers | `setTimeout` / `clearTimeout` | `advance(ms)` runs every timer due, in order |
| frames | `requestFrame` / `cancelFrame`, wrapping `requestAnimationFrame` | `flushFrames()` runs one frame |

A periodic rule re-arms `setTimeout`; the `Clock` has no `setInterval`. The client's display-lifetime policy (heartbeat liveness, the tick period, the running time's stale limit, the calendar re-read, the favourite highlight) is stated in one place, `src/view/livePolicy.ts`, and the tests assert against its constants.

The server reads "now" through its own injected `Clock` (`packages/server/src/live/clock.ts`): the ingest time, `receiving`, the heartbeat.

**Lint.** `npm run lint -w @c123-live-mini/client` runs `clock/no-raw-time` (`packages/client/eslint/no-raw-time.js`, its test beside it) over all of `src`: a reference to `Date.now`, `performance.now`, `setTimeout`, `setInterval`, `requestAnimationFrame` or `new Date()` without arguments fails, also through `globalThis`, `window` or `self`. Outside the rule: `src/clock.ts` and tests, nothing else, and no source turns it off inline (`repoGuards.test.ts`, L120). CI runs it.

## Reduced motion (CLIENT-OBLIGATIONS L124)

The client has no animation of its own: no CSS `@keyframes`, no `scroll-behavior: smooth`, no smooth `scrollTo` or `scrollIntoView` in its styles, its page or its code. What moves on screen is the design system's, which carries its own `prefers-reduced-motion` handling. So there is no Playwright assertion to hold; `packages/client/src/repoGuards.test.ts` ("no style, page or source of the client animates") fails when a `@keyframes` or a smooth scroll appears in the client's own styles and code, and whoever adds one adds it behind `prefers-reduced-motion` with the assertion.

## Tier 3: the harness and fixtures (TEST-ARCHITECTURE §3.3, §4)

- `src/fixture/harness.ts` takes a fixture, validates it (`src/fixture/fixture.ts`), starts a test `Clock` at a stated non-zero offset from the hydration step's `observedAt` (`DEFAULT_OFFSET_MS`, or the test's own), hydrates the store (`src/store`) from the step's §8.4 read bodies, then per step advances the `Clock` by the gap and applies the message as JSON text parsed afresh.
- It accepts only `source.kind: "synthetic"` with a `reason` (`RULINGS.md` R-27) and refuses a `domainLayerVersion.contract` other than the `version` of the pinned `@opencanoetiming/c123-contract`. A contract bump re-pins every fixture deliberately.
- `src/fixture/FixtureSource.ts` plays a fixture into a store through any `Clock`, for the pages (`?source=fixture&fixture=<name>`).
- Fixtures live in `src/fixture/fixtures/*.json` and reach a test only as JSON modules through the harness. They are evidence for the client's own rules only, nothing about upstream behaviour.
- The transport is tested on an injected `fetch` and an injected `EventSource`; the client has no mock server and no fixture loader of its own (L132).

## Guards: rows proved by absence

| Guard | Fails when |
|---|---|
| `packages/client/src/repoGuards.test.ts` | a client file imports from another repository, or the contract package as a value (L25); the lint rule stops covering all of `src` or a source disables it inline (L120); a `@keyframes` or smooth scroll appears (L124); a mock server, a fixture read from disk or a JSON import from outside `fixture/fixtures` appears (L132); a client file reads the tier-1 vectors (L133); a test patches the timers globally (L123); a source reads an on-site-only message kind or `anomalies` (L333) |
| `packages/server/tests/live/repoGuards.test.ts` | a server file imports from another repository, or the contract package as a value (L25); the live folder imports something that parses XML or ranks, or reaches outside itself and the database layer; the live folder names a message kind the stream never carries (L302) |
| `packages/server/tests/live/legacyRemoved.test.ts` | a legacy marker returns to the server: `/api/v1`, the XML parser, the ranking, the lifecycle judgement, the WebSocket |
| `packages/client/src/legacyRemoved.test.ts`, `live/boundary.test.ts`, `shell/shellBoundary.test.ts`, `view/componentBoundary.test.ts` | the client reaches the legacy API or socket, the components or shells reach the wire |

Each guard tests its own checker on samples it must flag, so a checker that matches nothing fails too.

## Tier 4: the two local checks

- `npm run check:live` (`scripts/live-check.mjs`): after a replay through the c123-server dev environment with the bridge pointed at a local live service, the public reads equal the on-site reads: classes, each Course whole (`gates`, `sectorEndsAfterGate`, `splitsAfterGate`, `layout`, `slots`, `captions`), Phases, each Entry whole (name, club, nation, bib, members), standings, attempts and the on-course set; while the replay runs, the order of the on-course set at moments the bridge has nothing pending.
- `npm run check:race` (`scripts/race-check.mjs`): the whole new line with the built client open in a headless browser from before the replay starts; what the client shows equals the on-site server.

Both compare by the contract's rules and never waive a difference; how to run them is in `CLAUDE.md`.
