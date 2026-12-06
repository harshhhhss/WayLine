# Wayline

**Plan the route. Check the facts.**

A MERN web app that turns a destination and a few preferences into a day-by-day
itinerary with clock times, a route and a map. An LLM proposes the places, every
one of them is checked against OpenStreetMap before it reaches your schedule,
and a deterministic optimizer decides the order and the timing.

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node](https://img.shields.io/badge/Node-20%2B-green.svg)
![Tests](https://img.shields.io/badge/tests-318%20passing-brightgreen.svg)

## How it works

Three stages, deliberately separated so that each one can be wrong without
poisoning the others:

```
request
  │
  ├─ 1. Gemini proposes candidate places
  │      name, local name, coordinates, duration, priority, cost
  │
  ├─ 2. Sanitize + verify
  │      coerce every field, drop invalid coordinates and duplicates,
  │      then look each place up in OpenStreetMap
  │
  └─ 3. Optimizer schedules them
         cluster by location → one cluster per day → order → walk the clock
```

**1. The LLM only suggests.** Gemini returns a flat list of real places with
coordinates, durations, priorities and costs. It never decides the order, the
days or the times. It is also asked for each place's **local name** — the name
used on the ground and in OpenStreetMap — because that is often the only name a
gazetteer will match.

**2. The geocoder verifies.** `server/services/geocode.js` looks every place up
against OpenStreetMap, through Photon with Nominatim as a fallback. Matching is
**geographic, not textual**: a candidate is only eligible if it sits within
60 km of the destination, and it is then judged on what kind of feature it is.
This matters because gazetteers answer in the local script — "Kinkaku-ji" comes
back as 金閣寺 — so comparing name strings would reject every correct result in
Japan. A name check still runs where the scripts *are* comparable, to stop
"Kyoto Ramen Koji" being accepted as "Kyoto Ramen Zenkichi".

**3. The optimizer schedules.** `server/services/optimizer.js` contains no LLM
calls and no I/O at all, so it is fully unit-testable and returns the same
answer every run. It k-means clusters places into one cluster per day
(haversine, farthest-point seeding — no randomness), sheds the lowest-priority
stop from any day that cannot fit, orders each day nearest-neighbour then 2-opt,
and walks the clock from 09:00 to a hard 19:00 ceiling.

## What the verification labels mean

Every place in the itinerary carries one of four labels. They are the most
important thing in the UI, because the difference between them is the difference
between a place you can rely on and a plausible-sounding guess.

| Label | Meaning |
| --- | --- |
| **confirmed** | OpenStreetMap has this place, at the coordinates the model gave (within 1.5 km). Trust it. |
| **corrected** | OpenStreetMap has this place, but somewhere else — **the coordinates were moved to the matching OSM feature** and the schedule was built from the corrected position. The distance moved is reported, and can be tens of kilometres. It can also mean the nearest OSM feature is a related one rather than the exact spot: a cave *entrance* rather than the cave, or a lake's centroid rather than its shore. |
| **unconfirmed** | Nothing in OpenStreetMap matched this name near the destination, **or** something nearby matched geographically but names a different place and was rejected. The model's own coordinates are kept untouched and nothing is claimed about them. Check it exists before you rely on it. |
| **unchecked** | The geocoder could not be reached at all. This is not evidence either way — the place is neither verified nor doubted. |

Only **confirmed** and **corrected** count as verified. The API reports the
tally per trip under `meta.geocoding`, and the UI shows it above the itinerary:

```json
{ "total": 15, "confirmed": 14, "corrected": 0, "unconfirmed": 1, "unchecked": 0, "verified": 14 }
```

A fallback geocoder never means a weaker standard of proof: a place is only
reported as verified when a gazetteer actually returned a matching feature.

## Known limits

Read these before trusting an itinerary.

- **Small venues are often missing from OpenStreetMap.** Cafés, takeaways and
  guesthouses frequently have no OSM entry, so they come back `unconfirmed`
  even when they exist. On one real run a 2-day Hallstatt trip verified 6 of 9
  places; the three failures were a takeaway, a guesthouse and a viewing
  platform, all real, none in OSM under a matchable name.
- **Non-English destinations depend on the local name.** Gazetteer search is
  monolingual: "Hallstatt Salt Mine" matches nothing, "Salzwelten Hallstatt"
  resolves immediately. The model supplies the local name and it is queried
  first, which is what lifts those trips from 1 verified place to most of them —
  but when the model does not know the local name, the place goes unverified.
- **Costs are estimates.** Activity prices come from the model, food is a flat
  per-day allowance by budget tier, and nightly room rates are budget-tier
  guesses — OpenStreetMap has no prices at all. Nothing here is a quote.
- **Opening hours are not checked.** The optimizer will cheerfully schedule a
  museum on the day it closes. Verify hours yourself.
- **Travel time is a straight-line estimate**, not routed: haversine distance at
  25 km/h plus a 5 minute buffer between stops. Real journeys differ.
- **Transport and stay results are sample or estimated data** unless you wire in
  a partner API. Nothing in this app is a live quote, and it never takes a
  payment or issues a ticket — every booking button hands off to the provider's
  own site.
- **Days are balanced by location, not by stop count.** A dense city-centre day
  may hold six stops while an outlying day holds two. That is intended: it
  minimises travel.
- **A pinned Gemini model id will eventually retire.** `gemini-2.5-flash` began
  returning "no longer available to new users" mid-development. The default is a
  rolling alias for that reason, and if the configured id is wrong the API error
  lists the models your key can actually use.

## Setup

Requires **Node.js 20 or newer** (developed on Node 24) and a free Google Gemini
API key from <https://aistudio.google.com/apikey>. MongoDB is optional.

```bash
# 1. Install
cd server && npm install
cd ../client && npm install

# 2. Configure
cd ../server
cp .env.example .env          # Windows PowerShell: copy .env.example .env
# then open server/.env and paste your key into GEMINI_API_KEY=
```

### Environment variables

All live in `server/.env`. Only `GEMINI_API_KEY` is required.

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | **yes** | — | Server-side only; never reaches the browser. |
| `GEMINI_MODEL` | no | `gemini-flash-lite-latest` | Prefer a rolling alias — pinned ids retire. |
| `PORT` | no | `5000` | The Vite dev server proxies `/api` to this port. |
| `MONGO_URI` | no | — | Omit it and trips are not persisted; everything else still works. |
| `GEOCODER_PROVIDERS` | no | `photon,nominatim` | Verification backends, in order. |
| `PROVIDER_TIMEOUT_MS` | no | `8000` | Per-provider budget for transport/stay lookups. |
| `TRANSPORT_PROVIDERS` | no | `mock,deeplink` | See `server/services/providers/README.md`. |
| `HOTEL_PROVIDERS` | no | `osm,deeplink` | Same. |
| `WAYLINE_CONTACT` | no | — | Contact address sent in the outbound `User-Agent`. Nominatim and Overpass ask for one; set it for anything beyond local use. |
| `AFFILIATE_*` | no | — | Set any one and the UI shows a commission notice. |

**Never commit `server/.env`.** It is gitignored; `server/.env.example` is the
committed template and must stay empty.

### Run the tests

```bash
cd server && npm test
```

318 tests on `node:test`, with no network calls and no API key required —
`fetch` is stubbed wherever a provider or geocoder is involved.

### Run both servers

Two terminals:

```bash
# Terminal 1 — API on http://localhost:5000
cd server && npm run dev
```

```bash
# Terminal 2 — UI on http://localhost:5173
cd client && npm run dev
```

Then open <http://localhost:5173>.

Note: `node --watch` does not track `.env` (dotenv reads it with `fs`, not
`import`), so **restart the API after editing `.env`**.

Other scripts:

```bash
cd server && npm start        # API without file watching
cd client && npm run build    # production build into client/dist
cd client && npm run preview
```

## Tech stack

| Layer | What and why |
| --- | --- |
| **Server** | Node.js 20+, Express 4. Dependencies kept to four: `express`, `cors`, `dotenv`, `mongoose`. |
| **LLM** | Google Gemini via its REST API, `responseMimeType: application/json`. No SDK. |
| **Geocoding** | Photon, with Nominatim (OpenStreetMap) as a fallback. Both keyless and free; Nominatim is rate-limited to 1 request/second as its policy requires. |
| **Database** | MongoDB via Mongoose — **optional**. Without it, planning is unchanged and the bookings checklist lives in `localStorage`. |
| **Photographs** | Wikimedia Commons, via its own API. Only freely-licensed files are used — anything non-commercial, no-derivatives or unlicensed is refused rather than shown — and every image carries its author and licence on screen. Nothing is copied into this repository and nothing is hotlinked from anywhere else. |
| **Client** | React 18 + Vite 6, Tailwind CSS 4 with shadcn-style components over Radix primitives, design tokens and full dark mode. |
| **Maps** | Leaflet + react-leaflet over OpenStreetMap tiles. No map API key. |
| **Tests** | `node:test` and `node:assert` only — no Jest, no Vitest. Browser behaviour is checked with Playwright. |

Everything the app depends on at runtime is either free and keyless (Photon,
Nominatim, OSM tiles, Wikimedia Commons) or your own Gemini key. There are no
paid APIs.

### Attribution

Two obligations, both met in the product rather than in this file. Place data
comes from OpenStreetMap under the ODbL and is credited in the footer of every
page. Photographs come from Wikimedia Commons under CC BY and CC BY-SA, which
require naming the author and the licence wherever the image appears — so the
credit is rendered by the image component itself and a page cannot show one of
these photographs without it.

The landing page's photographs are resolved once and committed as data
(`client/src/data/photos.json`). Regenerate them with:

```bash
cd server && node scripts/build-photo-manifest.mjs
```

## Project layout

```
wayline/
├── server/
│   ├── server.js                 Express app, optional Mongo connect
│   ├── routes/                   trips, reschedule, transport, hotels
│   ├── services/
│   │   ├── gemini.js             REST client, retry/backoff, JSON repair
│   │   ├── places.js             Sanitation + hallucination guard
│   │   ├── geocode.js            OSM verification (Photon → Nominatim)
│   │   ├── optimizer.js          Deterministic scheduling (no LLM, no I/O)
│   │   ├── planner.js            Multi-city assembly
│   │   ├── costs.js  offers.js  stay.js  intercity.js  ics.js
│   │   └── providers/            Transport and stay adapters (see its README)
│   ├── utils/geo.js              haversine, travel time, median
│   └── test/                     318 tests
└── client/
    └── src/
        ├── App.jsx  api.js  cost.js  tripExport.js  dayColors.js
        ├── styles.css  ui.css  features.css
        ├── hooks/                useMediaQuery, useLocalStorage
        └── components/           Timeline, TripMap, StayPanel, CostSummary,
                                  VerifyBadge, BookingsChecklist, …
```

## Repository

Suggested GitHub slug: **`wayline`**.

## Attribution

Place and map data © [OpenStreetMap](https://www.openstreetmap.org/copyright)
contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). Geocoding by
[Photon](https://photon.komoot.io/) and
[Nominatim](https://nominatim.openstreetmap.org/) — both donated public
services, used within their usage policies.

## License

[MIT](./LICENSE)
