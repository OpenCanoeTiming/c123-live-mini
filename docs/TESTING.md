# Testing

The tiers, the fixture format and the `Clock` rule are defined in c123-server `docs/arch/TEST-ARCHITECTURE.md` (§3, §4, §5); this page only states how live-mini meets them.

## The Clock (TEST-ARCHITECTURE §5)

The client's one production `Clock` is `src/clock.ts`: `createBrowserClock()` from `@czechcanoe/rvp-design-system`. Tests use the same package's `createTestClock()`, never a global fake-timer patch. Of the contract's `Clock` duties the design system's `Clock` covers all three, so the app wraps nothing:

| Duty | Production (`createBrowserClock`) | Test (`createTestClock`) |
|---|---|---|
| `now` | `now()`, the wall clock | `now()`, virtual; set at creation |
| timers | `setTimeout` / `clearTimeout` | `advance(ms)` runs every timer due, in order |
| frames | `requestFrame` / `cancelFrame`, wrapping `requestAnimationFrame` | `flushFrames()` runs one frame |

A periodic rule re-arms `setTimeout`; the `Clock` has no `setInterval`.

**Lint.** `npm run lint -w @c123-live-mini/client` runs `clock/no-raw-time` (`packages/client/eslint/no-raw-time.js`, its test beside it): a reference to `Date.now`, `performance.now`, `setTimeout`, `setInterval`, `requestAnimationFrame` or `new Date()` without arguments fails, also through `globalThis`, `window` or `self`. Outside the rule: `src/clock.ts`, tests, and the frozen legacy files `src/legacy/LegacyEventDetail.tsx` and `src/hooks/useEventWebSocket.ts`. CI runs it.

## Tier 3: the harness and fixtures (TEST-ARCHITECTURE §3.3, §4)

- `src/fixture/harness.ts` takes a fixture, validates it (`src/fixture/fixture.ts`), starts a test `Clock` at a stated non-zero offset from the hydration step's `observedAt` (`DEFAULT_OFFSET_MS`, or the test's own), hydrates the store (`src/store`) from the step's §8.4 read bodies, then per step advances the `Clock` by the gap and applies the message as JSON text parsed afresh.
- It accepts only `source.kind: "synthetic"` with a `reason` (`RULINGS.md` R-27) and refuses a `domainLayerVersion.contract` other than the `version` of the pinned `@opencanoetiming/c123-contract`. A contract bump re-pins every fixture deliberately.
- `src/fixture/FixtureSource.ts` plays a fixture into a store through any `Clock`, for the pages.
- Fixtures live in `src/fixture/fixtures/*.json`. They are evidence for the client's own rules only, nothing about upstream behaviour.
