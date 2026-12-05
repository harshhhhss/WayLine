# Provider adapters

Everything in this folder answers one question: **where did this number come
from?** The app searches and compares, then hands the user off to the provider's
own site. It never books, never issues a ticket and never takes a payment.

## Plugging in a partner API

When your IRCTC partner / redBus partner / Booking.com / Expedia / bedbank
access is approved, you do not touch the routes, the UI or the optimizer. You
write one file and set one env var.

### 1. Implement the interface

A provider is a plain object with three properties:

```js
export const provider = {
  name: 'redbus',          // appears in the `providers` diagnostics array
  vertical: 'transport',   // 'transport' | 'hotel'
  search,                  // async (query, env) => Array<raw offer>
};
```

`search` receives the query and `env`, and returns **raw** results. Return
whatever shape your upstream gave you — the registry normalizes everything
through [`types.js`](./types.js), so you cannot accidentally leak an
unvalidated field into the API response.

**Transport** providers are called with:

```js
{ mode: 'train'|'bus'|'flight', from, to, date: 'YYYY-MM-DD', passengers, distanceKm? }
```

**Hotel** providers are called with:

```js
{ lat, lng, checkIn: 'YYYY-MM-DD', checkOut: 'YYYY-MM-DD', guests, rooms, budget, city? }
```

### 2. Return fields the normalizer understands

Only these are read; anything else is discarded.

| Offer field | Notes |
| --- | --- |
| `id` | Optional. One is derived from provider + name + departure if you omit it. |
| `operator`, `name` | At least one must be non-empty, or the entry is dropped. |
| `departTime`, `arriveTime` | `"YYYY-MM-DDTHH:MM"` **or** a bare `"HH:MM"`, which is combined with the query date. An arrival before departure rolls to the next day. |
| `durationMin` | Optional — computed from the two times when absent. |
| `priceINR` / `price` / `fare` | Per person. `"1,250"` and `"Rs 1250"` both parse; negatives and junk become `null`. |
| `seatsLeft` | Only if your upstream genuinely reports it. |
| `class` | Travel class or vehicle type. |
| `deepLink` | Where "Book on …" goes. Build it with [`deeplinks.js`](./deeplinks.js). |
| `source` | **`'live'` only if it really is live.** See below. |

Hotel offers use `name`, `lat`, `lng`, `stars`, `pricePerNight`, `rating`,
`amenities[]`, `kind`, `website`, `phone`, `address`, `deepLink`, `source`.

### 3. Register it and set the flag

```js
// index.js
export const TRANSPORT_ADAPTERS = {
  mock: mockTransport.provider,
  deeplink: transportProvider,
  llm: llmTransport.provider,
  redbus: redbusPartner.provider,   // <- add
};
```

```bash
# .env — order is priority: on an id collision the first provider wins
TRANSPORT_PROVIDERS=redbus,llm,deeplink
HOTEL_PROVIDERS=booking,osm,deeplink
```

That is the whole integration. Done.

## The `source` field is a promise to the user

| `source` | Means | Badge |
| --- | --- | --- |
| `live` | A real quote from a real inventory API, right now. | **Live** |
| `estimate` | A plausible number we derived or the model suggested. Not a quote. | **Estimate** |
| `mock` | Invented sample data. Not real at all. | **Sample data** |

Use `live` **only** when a priced inventory API answered. If you know the route
but not today's fare, that is `estimate`. Mislabelling here is the one bug in
this codebase that can cost a user money, so the normalizer defaults anything
unrecognised to `estimate` rather than trusting you.

Two extra fields let a provider explain itself, both shown next to the badge:

- `priceBasis` — e.g. `"budget-tier estimate"`, `"typical fare, not a live quote"`
- `verifyNote` — e.g. `"verify times, fare and availability on IRCTC"`

## Isolation: the contract the registry enforces

One provider failing must never affect another. Every adapter runs concurrently
under its own timeout (`PROVIDER_TIMEOUT_MS`, default 8000ms) via
`Promise.allSettled`. A provider that rejects, hangs, throws synchronously,
rejects with a non-Error, returns a non-array or does not exist is caught,
recorded, and otherwise ignored.

So **do not** write defensive try/catch in your adapter to avoid breaking the
page. Let it throw — a thrown error becomes a readable diagnostic:

```json
{ "name": "redbus", "status": "error", "ms": 412, "count": 0,
  "error": "HTTP 401: partner key rejected" }
```

`status` is `ok`, `error`, `timeout` or `unknown`.

## What is here now

| Name | Vertical | Source | What it is |
| --- | --- | --- | --- |
| `mock` | both | `mock` | Deterministic sample data, seeded from the query. Zero keys, so the whole UI works out of the box. Fictional operators ("Sample Rail Co.") so a screenshot can never be mistaken for a timetable. |
| `osm` | hotel | `estimate` | Real stays from OpenStreetMap via the keyless Overpass API. Real name, coordinates, stars, website, phone. **No prices** — OSM has none — so the nightly rate is a budget-tier estimate. Cached per area for 24h; three mirrors tried in turn. |
| `llm` | transport | `estimate` | Asks Gemini which services *typically* run a route. `seatsLeft` is forced to `null` and fares are marked as typical, because the model cannot know either. |
| `deeplink` | both | `estimate` | Quotes nothing. Returns one "Search on …" handoff per booking site so the user always has a way out, even when every data provider fails. The registry keeps these out of the priced list, as `links`. |

## Rules

- **No scraping.** Not IRCTC, redBus, MakeMyTrip, Goibibo or anyone else. The
  only outbound calls are to keyless open APIs (Overpass) and APIs we are
  licensed to use.
- **No unofficial IRCTC wrappers.** They breach its terms. If you want train
  data, get partner access.
- **No payment, no ticketing.** We deep-link and stop.
- **Keys stay server-side.** Nothing in `client/` ever sees one.
- **Never invent availability.** A fare can be an honest estimate. "3 seats
  left" cannot.
