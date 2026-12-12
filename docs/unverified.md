# Verification status

Every component that talks to something outside this process, and whether
it has actually been run against the real thing.

Two states only. **Verified** means it was executed and the evidence is
named. **Unverified** means it was not, and the exact check is linked.
There is no "probably fine".

Last reviewed: 2026-12-12.

---

## The table

| # | Component | Status | Evidence, or the exact check |
| --- | --- | --- | --- |
| 1 | **Circuit breaker** (`services/geocoding/breaker.js`) | ✅ Verified | 23 unit tests with an injected clock, plus a live measurement with Photon genuinely unreachable: **26.3 s → 1.5 s** on the 4th autocomplete call, identical results. |
| 2 | **Geocoding: Nominatim** | ✅ Verified | Used throughout; live Kyoto plan returns 8/8 verified with correct `localName` values. |
| 3 | **Geocoding: Photon** | ⚠️ Unreachable here | Blocked on this network (12 s timeout; Nominatim answers in 1.3 s). Code path unchanged and previously working. Re-check from a network that can reach `photon.komoot.io`. |
| 4 | **Wikimedia photos** | ✅ Verified | Real images decode in-browser during the UI checks; the colour-block fallback is proven by aborting every Wikimedia request. |
| 5 | **Gemini (suggestions)** | ✅ Verified | Exercised in earlier sessions with a real key. |
| 6 | **Gemini (tweak prompting)** | ❌ Unverified | `buildTweakPrompt` is asserted for content and the parse/apply path is tested with recorded payloads, but **no real Gemini response has been through `parseTweakResponse`**. Check: set `GEMINI_API_KEY`, `LLM_PROVIDER=gemini`, and run a tweak from the trip page. Expect the diff to appear and the operations to name real stops. |
| 7 | **`LLM_PROVIDER=mock`** | ✅ Verified | Plans and handles tweaks by rule; CI and the keyless demo both run on it. |
| 8 | **In-memory store** | ✅ Verified | 23-test store contract + 26 tenancy tests + 19 v1 API tests. |
| 9 | **Mongo store** (`stores/mongo.js`) | ❌ Unverified locally — **runs in CI** | Never executed here (no Docker, no `mongod`, in-process fallback blocked). The **same 23-test contract** the memory store passes, plus 10 Mongo-specific tests, are written and run in the CI `mongo` job against a `mongo:7` service container. CI fails the build if they skip. To run locally: [checklist §2](./verification-checklists.md#2-mongodb-integration). |
| 10 | **Mapbox geocoding** | ❌ Unverified | No token. Written from docs. **Highest-risk item.** [Checklist §3a–3b](./verification-checklists.md#3-mapbox-adapters) — §3b in particular, because if proximity *filters* instead of biasing, `unconfirmed` results silently become `confirmed`. |
| 11 | **Mapbox routing** | ❌ Unverified | No token. [Checklist §3c](./verification-checklists.md#3c-routing). Low blast radius: every failure falls back to the straight-line estimate and `ROUTING_PROVIDER` defaults to `none`. |
| 12 | **Mapbox tiles** | ❌ Unverified | No token. [Checklist §3d](./verification-checklists.md#3d-tiles) — including the check that the token never reaches the browser, which is a release blocker if it fails. |
| 13 | **OSRM routing** | ❌ Unverified | No instance. Check `/table` response shape against your own server. There is deliberately **no default URL**: OSRM's public demo server is not licensed for production. |
| 14 | **OSM tiles via the proxy** | ✅ Verified | Real tiles render in the trip-page screenshots through `/api/tiles`. |
| 15 | **Docker images** | ❌ Unverified | Docker not installed (`command not found`). Neither image has been built. [Checklist §1](./verification-checklists.md#1-docker-images) — five checks, including non-root, SIGTERM under 2 s, and the SPA fallback. |
| 16 | **CI workflow** | ⚠️ Partly verified | Every *command* has been run by hand locally (see below). The **workflow file itself has never executed on GitHub**; `act` is not installed. |
| 17 | **Lighthouse CI job** | ⚠️ Partly verified | `lhci healthcheck` passes and the config is accepted ("Configuration file found"). The **autorun has never completed**; no score from this machine is quoted anywhere. |
| 18 | **Widget origin allow-list** | ❌ Unverified | The embed works end-to-end same-origin (branded, 8/8 verified, metered). The allow-list is **not exercised cross-origin** — same-origin sends no `Referer`, so the list is never consulted. Check: set `branding.allowedOrigins`, embed from an allowed origin (expect 200) and a disallowed one (expect 403), and confirm `frame-ancestors` matches. |
| 19 | **Rate limiters** | ✅ Verified | The credential limiter tripped a real test run at 20 attempts/15 min and had to be made configurable. Per-key, tile and photo limiters exercised by the v1 and UI suites. |
| 20 | **Production config guard** | ✅ Verified | Refuses to start on public infrastructure (exit 1, measured); starts cleanly on a full Mapbox config; 25 audit tests. |

---

## CI: what has and has not run

**Verified locally — the exact command from the workflow:**

| Job | Step | Evidence |
| --- | --- | --- |
| `server` | `npm ci`, `npm test` with `NODE_ENV=test` | 592 pass, 1 skipped |
| `server` | `npm audit --audit-level=high` | 0 vulnerabilities |
| `client` | `npm ci`, `npm run build` | clean, 2393 modules |
| `client` | the bundle-size summary shell script | run verbatim; produces the table |
| `mongo` | the skip-detection guard | run against both a skipped and a passing log — **it was broken and is now fixed** (see below) |
| `ui` | `vite preview` + `npm run test:ui` | 26/26 |
| `ui` | `npm run test:shots` | 12 screenshots, no overflow |
| `lighthouse` | `lhci healthcheck` | config accepted |

**Never executed, anywhere:**

1. The workflow file as GitHub parses and schedules it — job graph, `needs:`
   ordering, concurrency cancellation.
2. `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`
   — version resolution on the runner.
3. The npm cache (`cache: npm` with each lockfile path).
4. **The `mongo:7` service container** and its health check.
5. The `mongo` job's `/dev/tcp` wait loop — bash-specific; fine on
   `ubuntu-latest`, would fail on a shell without it.
6. **`npx playwright install --with-deps chromium`** — the slowest and most
   failure-prone step; needs apt packages on the runner.
7. Starting the API and `vite preview` as **background processes in a CI
   shell** and the `$GITHUB_ENV` PID handoff.
8. `lhci autorun` end to end, including `temporary-public-storage` upload.
9. `$GITHUB_STEP_SUMMARY` rendering.

**What to watch on the Actions tab after you push:**

- **`mongo` job** — the "Confirm the Mongo tests actually ran" step. If it
  says *"the Mongo store tests SKIPPED"*, the URI did not reach the test
  process and nothing was verified. This guard matters: the first version
  of it never fired, because `node:test` prefixes its summary with a
  three-byte `ℹ` and the pattern was anchored with `^.`. A skipped suite is
  green, so the job would have been a silent no-op.
- **`ui` job** — if "Wait for both to answer" times out, read the uploaded
  `api.log` / `client.log`. Most likely a port clash or a slow Chromium
  install.
- **`lighthouse` job** — expect it to pass; performance only warns. The
  report is in the `lighthouse-report` artifact. **Treat the first few runs
  as a baseline, not a target.**
- **`server` job** — `npm audit` is advisory (`|| true`). Read it anyway;
  two *critical* MongoDB driver advisories appeared mid-development and
  were only caught because the audit was re-run.

---

## Not built: reordering stops WITHIN a day

The trip page lets you drag a stop onto another day's tab. It does not
let you drag a stop up or down inside a day - the row returns to where
it was, and the live region says why rather than letting it snap back in
silence.

This is a deliberate gap, not an oversight.

`scheduleDay` in `services/optimizer.js` re-derives the order every time
it times a day, via `routeDay`. That is how the clock, the travel gaps,
the lunch rule and the 19:00 ceiling stay consistent with each other.
Honouring a hand-made order needs one additive change there:

```js
// services/optimizer.js
function scheduleDay(dayNumber, places, { keepOrder = false } = {}) {
  const ordered = keepOrder ? places.slice() : routeDay(places).ordered;
  const distanceKm = pathDistanceKm(ordered);
  // ... unchanged from here
}

export function scheduleDays(dayLists, { keepOrder = false } = {}) { ... }
```

plus a `keepOrder` boolean on `POST /api/trips/reschedule`, which already
receives each day's places in order. `pathDistanceKm(ordered)` is exactly
what `routeDay` returns as its own `distanceKm`, so the default path is
unchanged.

**It was not applied here** because the instruction for this work is "do
not change the verification or optimizer logic", and the optimizer is the
component every other claim on the page rests on. A ringfence that bends
for a convenient case is not a ringfence. Apply it deliberately, with the
optimizer's existing suite green, or leave within-day order to the
optimizer - which is a defensible product decision, since the "why this
order" panel only means something while the optimizer owns the order.

**Also unverified:** the cross-day drag itself is exercised by hand and by
its keyboard path (the handle is a real button, focusable, with an
instructive label - checked in `tests/ui-check.mjs`), but no automated
test performs a full pointer drag onto a tab. Simulated drags are flaky
enough that a green one would not be evidence.

---

## Known behavioural note: breaker threshold 2

Lowering `GEOCODER_BREAKER_THRESHOLD` from 3 to 2 has a real, intended
consequence worth knowing before you see it in production.

Once a provider has failed twice, later lookups in the same run are
**skipped**, so those places come back `unchecked` ("verification did not
run") rather than `unconfirmed` ("we looked and found nothing").

That is the honest status — we genuinely did not look — and it is more
accurate than the old behaviour, which spent 26 s per place to arrive at
the same answer. Two geocoder tests had to be isolated from the shared
breaker because they were measuring status semantics, not circuit
breaking. Still configurable: `GEOCODER_BREAKER_THRESHOLD`.

---

## Attribution obligations

Unconditional, and discharged in the product rather than in documentation:

- **OpenStreetMap (ODbL)** — credited in the footer of every page. Applies
  even after switching to a commercial geocoder, since most are built on
  OSM data.
- **Wikimedia Commons (CC BY / CC BY-SA)** — author and licence rendered by
  the image component itself, so a page cannot show a photograph without
  the credit.
- **Mapbox** — requires its own attribution on any map it serves; the tile
  proxy returns the correct string at `GET /api/tiles/config`.

## Known privacy note

Loading an image directly from `thumb.wikimedia.org` normally lets
Wikimedia set cookies on the visitor — observed: `WMF-Uniq`, a per-browser
identifier with a two-year expiry, plus a `GeoIP` cookie. Wayline requests
photographs with `crossorigin="anonymous"` and
`referrerpolicy="no-referrer"`, so no cookie is sent or stored. Verify this
still holds if the image component changes.
