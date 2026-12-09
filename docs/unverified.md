# Unverified code

Everything in this repository that has **never been executed against the real
thing it talks to**, why, and what to check first when you can.

Each file listed here also carries an `UNVERIFIED` banner in its own header,
so nobody reads it in isolation and assumes it has been exercised. This page
is the index.

> Rule of thumb: the tests prove the code does what it was written to do.
> Nothing here proves the upstream service agrees.

---

## Summary

| Area | File | Blocked on | Risk |
| --- | --- | --- | --- |
| Geocoding | `server/services/geocoding/mapbox.js` | No Mapbox token | **High** |
| Routing | `server/services/routing/index.js` (`mapboxAdapter`) | No Mapbox token | Medium |
| Routing | `server/services/routing/index.js` (`osrmAdapter`) | No OSRM instance | Medium |
| Tiles | `server/routes/tiles.js` (`mapbox` provider) | No Mapbox token | Medium |
| CI | `.github/workflows/ci.yml` | Never run on GitHub | Medium |
| Containers | `server/Dockerfile`, `client/Dockerfile`, `docker-compose.yml` | Docker not installed here | Medium |
| Geocoding | `photon` backend in `server/services/geocode.js` | Unreachable from this network | Low |

---

## Mapbox geocoding — **highest risk**

`server/services/geocoding/mapbox.js`

Written from the published API documentation. Never called with a real
token.

**The decision most worth re-checking before anything else:** this adapter
calls the **Search Box API** (`/search/searchbox/v1/forward`), not Geocoding
v6. Geocoding v6 does not return points of interest — its feature types stop
at country / region / postcode / district / place / locality / neighborhood /
street / address. Wayline's job is verifying that *Kinkaku-ji* and *Nishiki
Market* exist where a model claimed, so v6 would be useless for the main
case.

That has a commercial consequence: **price the Search Box API, not the
Geocoding API.** They are separately billed products.

Check, in this order:

1. The response really is `{ features: [...] }` where this code expects it.
2. `properties.poi_category` exists and is an array. The whole
   `CATEGORY_TO_OSM` mapping hangs off it; if it is absent, every result
   lands in the neutral kind tier and ranking quality drops silently.
3. `properties.context` is an **object** keyed by level. `contextValue()`
   handles both that and the older array form, but only one of them is
   current.
4. `proximity` biases without excluding. If it filters instead, the anchor
   gate downstream never sees the candidates it is supposed to reject, and
   `unconfirmed` results will quietly become `confirmed` ones.

Nothing about verification logic changes with the provider — the anchor
gate, kind tiers, name guard and confirmed/corrected split all run on the
normalised feature, whichever backend produced it.

---

## Mapbox routing

`server/services/routing/index.js` → `mapboxAdapter`

Directions Matrix API, from the docs. Check:

1. The response has `durations` (seconds) and `distances` (metres) at the
   top level, and `code === 'Ok'`.
2. The coordinate limit for **your plan**. The code assumes 25 and declines
   rather than truncating above it — see the note there on why a half-real
   matrix is worse than a consistent estimate.
3. Coordinates go out as `lng,lat`. There is a test pinning this, because
   getting it backwards fails silently by routing into the sea.

Low blast radius: every failure path falls back to the straight-line
estimate, and `ROUTING_PROVIDER` defaults to `none`.

## OSRM routing

`server/services/routing/index.js` → `osrmAdapter`

From the OSRM HTTP API docs; no instance to test against. Check the `/table`
response shape and that `OSRM_URL` has no trailing slash issues.

**There is deliberately no default URL.** OSRM's public demo server at
`router.project-osrm.org` is explicitly not for production use, and
defaulting to it would ship a licence breach as a convenience. With
`OSRM_URL` unset the adapter reports itself unavailable.

---

## Mapbox tiles

`server/routes/tiles.js` → `PROVIDERS.mapbox`

Raster Tiles API, from the docs. Check:

1. The style URL form — `MAPBOX_TILE_STYLE` defaults to
   `mapbox/streets-v12`.
2. That a 256px tile endpoint is available on your plan; some are 512 only,
   which would need a Leaflet `tileSize` change to match.
3. Attribution. Mapbox **contractually requires** it; the string is returned
   by `GET /api/tiles/config` and rendered by the map.

The OSM provider on this route **has** been exercised — the trip-page
screenshots are real tiles through the proxy.

---

## CI workflow

`.github/workflows/ci.yml`

Every step was run by hand locally and passes:

- `NODE_ENV=test npm test` (server) — confirmed not to open a port
- `npm run build` (client)
- `vite preview` + `npm run test:ui` — this is how the UI checks are run here

The **workflow file itself has never executed on GitHub.** Expect the usual
first-run friction: action versions, the Mongo service container's health
check, and `npx playwright install --with-deps chromium` needing more time
than the local run suggests.

Note it needs **no secrets** — the API runs with `LLM_PROVIDER=mock`.

---

## Containers

`server/Dockerfile`, `client/Dockerfile`, `client/nginx.conf`,
`docker-compose.yml`

Docker is not installed on the machine these were written on, so **no image
has been built**. The content is conventional, but conventional is not the
same as tested. Check:

1. `npm ci --omit=dev` succeeds against the committed lockfiles.
2. `dumb-init` is in Alpine's repositories for the pinned `node:22-alpine`.
3. nginx starts unprivileged on 8080 and the SPA fallback works on a hard
   refresh of a client-side route.
4. The compose stack comes up in order and `api` resolves from the nginx
   container — the config uses a runtime resolver specifically so start
   order is not load-bearing.

---

## Photon geocoding

`photon` backend in `server/services/geocode.js`

Not new, and not broken — but **unreachable from the network this was
developed on**, so its path has not been exercised recently. Measured here:

| | Result |
| --- | --- |
| `photon.komoot.io` direct | no response, 12 s timeout |
| `nominatim.openstreetmap.org` direct | 200 in 1.3 s |
| `/api/places/suggest` with `GEOCODER_PROVIDERS=photon,nominatim` | **25.6 s** |
| `/api/places/suggest` with `GEOCODER_PROVIDERS=nominatim` | **1.0 s** |

**This is worth acting on even though it is environmental.** A provider that
is down costs its full retry-and-backoff budget on *every single request*
before the chain falls through — and autocomplete is latency-critical, so a
dead first provider makes the destination field unusable rather than
merely slower.

The fix is a circuit breaker: after N consecutive failures, skip a backend
for a cooldown. It is **not implemented**, because it changes which backend
answers and the brief for this phase said not to touch verification. It is
the single highest-value resilience change outstanding.

Workaround today: set `GEOCODER_PROVIDERS=nominatim` where Photon is
unreachable.

---

## Not unverified, but worth knowing

- **Wikimedia photography** is exercised — real images load in the browser
  during the UI checks, and the colour-block fallback is tested by aborting
  every Wikimedia request.
- **`LLM_PROVIDER=mock`** is fully exercised: it plans, and it handles
  tweaks by rule, so CI and a keyless demo cover the whole flow.
- **Gemini tweak prompting** has **not** been run against a live model.
  `buildTweakPrompt` is tested for content, and the parse-and-apply path is
  tested with recorded payloads, but no real Gemini response has gone
  through `parseTweakResponse`. Expect to tighten the prompt once it has.
