# Wayline

**Plan the route. Check the facts.**

A day-by-day trip planner where a language model proposes the places, every
one of them is looked up in OpenStreetMap before it reaches your schedule, and
a deterministic optimizer decides the order and the times.

[![CI](https://github.com/harshhhhss/WayLine/actions/workflows/ci.yml/badge.svg)](https://github.com/harshhhhss/WayLine/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/Node-20%2B-green.svg)](https://nodejs.org)

![Planning a trip in Wayline](docs/screenshots/00-plan-a-trip.gif)

---

## Live demo

**<DEMO_URL>** — not deployed yet. Setup is in
[docs/DEPLOY-DEMO.md](docs/DEPLOY-DEMO.md).

The demo runs on a mock LLM and needs no API key: nine curated cities, real
place names, and a banner saying so. Everything else is genuine — the places
are still verified against OpenStreetMap, the optimizer still schedules them,
the map still draws real tiles. **The screenshots below are real-LLM mode**
(Gemini, 13 December 2026).

---

## Why it is built this way

**The model proposes. It does not decide.** A language model is good at
"which places in Kyoto are worth two days" and unreliable at where those
places are. So it is asked only for candidates — names, local-script names,
rough coordinates, a duration and a priority — and nothing it returns is
trusted yet.

**The gazetteer verifies.** Every candidate is looked up in OpenStreetMap. A
place found where the model said it was is **Confirmed**. A place found
somewhere else is **Corrected** and the pin moves — the distance moved is
shown, because a 200 m correction and a 27 km one mean completely different
things. A place that matches nothing is **Not confirmed** and stays in the
plan, flagged, rather than being silently dropped. If the geocoder is
unreachable the stop is **Not checked**, which is an admission and not a
verdict. Only the first two count towards the score. Full detail:
[docs/verification.md](docs/verification.md).

**The optimizer schedules.** Clustering, ordering, travel gaps, the lunch
rule and the 19:00 ceiling are plain deterministic code with no model call and
no network. The same input always produces the same plan, which is what makes
"this order saves 19 minutes" a claim anyone can check rather than something
the model asserted about itself.

They are separate so that each can be wrong without poisoning the others. A
bad suggestion gets caught by verification. An unreachable geocoder degrades
to "not checked" rather than to a confident lie. And the schedule is never
something a model made up.

### Measured on a real run

| Trip | Verified | When |
| --- | --- | --- |
| Kyoto, 3 days, 15 stops | **15 / 15** confirmed | 13 Dec 2026 |
| Lisbon, 3 days, 14 stops | **14 / 14** confirmed | 13 Dec 2026 |
| Hallstatt, 2 days, 9 stops | **6 / 9** — a takeaway, a guesthouse and a viewing platform are genuinely not in OSM | an earlier run, date not recorded |

All with Gemini for suggestions and Nominatim for verification. The Kyoto
response is kept verbatim at
[`docs/fixtures/kyoto-real-run.json`](docs/fixtures/kyoto-real-run.json) and is
what the screenshots below are rendered from. There is no 10-city benchmark
yet; these are the runs that have actually happened.

---

## What it looks like

| | |
| --- | --- |
| ![The trip page](docs/screenshots/02-trip-1440.png) | ![The verification rail](docs/screenshots/05-verification-rail.png) |
| **The trip.** One day at a time, with the other days as tabs. Drag a stop onto another day's tab to move it. | **The rail.** The map, the colour legend, and the score — placed next to the pins it describes rather than in a header. |
| ![A provenance receipt](docs/screenshots/06-provenance.png) | ![Show to driver](docs/screenshots/04-show-to-driver.png) |
| **The receipt.** Every badge is a button: which gazetteer answered, what it matched, how far the pin moved, and what is *not* checked. | **Show to driver.** The local-script name, large, with coordinates as a fallback. Works with no signal. |
| ![On a phone](docs/screenshots/03-trip-390.png) | ![Demo mode](docs/screenshots/08-demo-mode.png) |
| **390 px.** The summary collapses to one line so the plan is above the fold. | **Demo mode.** What the keyless demo shows, and it says so. |

---

## What I would not claim yet

Kept deliberately. [**docs/unverified.md**](docs/unverified.md) is the full
list, with the exact check for each one.

- **The Mongo store has never run against a real MongoDB on this machine** —
  no Docker, no `mongod`. The same contract the in-memory store passes is
  written and runs in the CI `mongo` job, which fails the build if the tests
  skip. That job has never executed on GitHub.
- **Mapbox geocoding, routing and tiles are written from documentation**, not
  exercised — there is no token here. The geocoding adapter is the
  highest-risk item in the repository: if `proximity` filters rather than
  biases, unconfirmed results would silently become confirmed.
- **Nothing is deployed, and the CI workflow has never run.** Reading it did
  find a real bug — an unterminated quote that would have failed the Mongo job
  on every run — now fixed, with every `run:` block checked by `bash -n`.
- **Verification is not infallible.** A Lisbon run matched "Carmo Convent" to
  a different convent 27.9 km away sharing one word of its name, and counted
  it as verified. The distance is shown, so it is visible — but a distance
  ceiling would catch it automatically, and that is not built.

---

## Quick start

Needs **Node 20+**. A Gemini key is optional — without one, set
`LLM_PROVIDER=mock` and everything works on sample places.

```bash
npm run install:all
cp server/.env.example server/.env   # optional: add GEMINI_API_KEY
npm run dev:server & npm run dev:client
```

Then open <http://localhost:5173>.

```bash
npm run verify        # parses, tests and builds — prints what it measured
cd client && npm run test:ui   # Playwright, needs both servers up
```

`npm run verify` never prints a number anyone wrote down by hand; see
[CONTRIBUTING.md](CONTRIBUTING.md).

### Environment

All in `server/.env`, which is git-ignored. `server/.env.example` is the
committed template and holds placeholders only.

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | only for real suggestions | — | Server-side only; never reaches the browser. Use `LLM_PROVIDER=mock` instead. |
| `LLM_PROVIDER` | no | `gemini` | `mock` needs no key. Fatal in production unless `WAYLINE_DEMO_MODE=true`. |
| `WAYLINE_CONTACT` | **in production** | — | Sent in the outbound `User-Agent`. Nominatim and Overpass require it; the server refuses to start without it in production. |
| `PORT` | no | `5000` | Vite proxies `/api` here. |
| `MONGO_URI` | no | — | Omit it and trips are not persisted; everything else works. |
| `GEOCODER_PROVIDERS` | no | `photon,nominatim` | Verification backends, in order. |
| `CORS_ORIGINS` | **in production** | — | Empty reflects any origin, which is fatal in production. |
| `AUTH_SECRET` | **in production** | — | Signs session tokens. `openssl rand -hex 32`. |
| `NODE_ENV=production` | — | — | Turns on a startup audit that **exits 1** rather than booting misconfigured. |

Full list in [`server/.env.example`](server/.env.example); deployment in
[docs/deployment.md](docs/deployment.md).

---

## Architecture

```mermaid
flowchart TB
    UI["React 18 + Vite<br/>Leaflet map"] -->|"POST /api/trips/plan"| API["Express 4"]

    API --> LLM["LLM adapter<br/>gemini | mock"]
    LLM -->|"candidate places"| SAN["Sanitize<br/>coerce, dedupe,<br/>hallucination guard"]

    SAN --> GEO["Geocode<br/>photon → nominatim"]
    GEO -.->|"circuit breaker<br/>opens after 2 failures"| GEO
    GEO -->|"confirmed | corrected<br/>unconfirmed | unchecked"| OPT

    OPT["Optimizer<br/>no model, no network<br/>cluster → order → clock"] --> TRIP["Itinerary<br/>+ meta.geocoding"]
    TRIP --> API
    API --> UI

    API --> STORE["Store<br/>memory | mongo"]
    API --> TILES["Tile proxy<br/>key never reaches browser"]
    API --> PHOTOS["Wikimedia<br/>author + licence required"]

    style OPT fill:#e6f4ee,stroke:#11845c
    style GEO fill:#eaf1fc,stroke:#2f6fd0
    style LLM fill:#fdf3e1,stroke:#b8740a
```

The amber box is the only part that can invent something. Everything
downstream of it either verifies or is deterministic.

**Stack.** Node 20+ / Express 4, seven runtime dependencies. React 18 + Vite 6
+ Tailwind 4 over Radix primitives. Leaflet with OpenStreetMap tiles through a
proxy, so a paid tile key never reaches the browser. `node:test` and
`node:assert` only — no Jest, no Vitest. Browser behaviour in Playwright.

---

## Security

- **No key reaches the browser.** Model, tile and geocoder calls are all
  server-side; tiles and photos are proxied.
- **The production guard refuses to start** on donated infrastructure, with
  empty `CORS_ORIGINS`, without `AUTH_SECRET`, without `WAYLINE_CONTACT`, or
  with a provider selected but unusable. It exits 1 and prints exactly what to
  set.
- **Secrets are redacted by name and by shape** in logs — a key pasted into a
  query string is caught by its pattern, not only by its parameter name.
- **scrypt** password hashing, **HS256** with a pinned algorithm, API keys
  stored hashed, per-route rate limits with a separate credential bucket.
- Found and fixed during development: two critical MongoDB driver advisories
  (one a cross-tenant reply leak), an API key parser that broke on ~50% of
  generated keys, `zod.url()` accepting `javascript:` as a tenant logo, and a
  rate limiter constructed inside its request handler so the limit never
  applied.

Report a vulnerability by opening an issue — but never paste a key, a token or
a connection string into one.

---

## Data and licences

Place and map data © [OpenStreetMap](https://www.openstreetmap.org/copyright)
contributors, [ODbL](https://opendatacommons.org/licenses/odbl/) — credited in
the footer of every page and on the map. Geocoding by
[Photon](https://photon.komoot.io/) and
[Nominatim](https://nominatim.openstreetmap.org/), donated public services used
within their policies. Photographs from
[Wikimedia Commons](https://commons.wikimedia.org/) under CC BY / CC BY-SA —
the author and licence are rendered by the image component itself, so a page
cannot show a photograph without its credit.

More in [docs/data-sources.md](docs/data-sources.md).

## Documentation

| | |
| --- | --- |
| [verification.md](docs/verification.md) | What the four labels mean and how a match is accepted |
| [limits.md](docs/limits.md) | What this does not do, and why |
| [unverified.md](docs/unverified.md) | What has not been run, and the exact check for each |
| [DEPLOY-DEMO.md](docs/DEPLOY-DEMO.md) | Deploying the keyless demo |
| [deployment.md](docs/deployment.md) | A real deployment, with paid providers |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Running it, and the house rules |

## License

[MIT](./LICENSE)
