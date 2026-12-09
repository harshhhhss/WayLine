# Data sources and commercial status

> **Generated file.** Produced from `server/config/services.js` by
> `server/scripts/build-compliance-doc.mjs`. Edit the catalogue, not this file.

Wayline was built on public, donated infrastructure, which is the right
choice for development and the wrong one for a commercial deployment.
This table says exactly what must change before go-live.

A live deployment reports its own configuration at `GET /api/compliance`.

## What the tiers mean

| Tier | Meaning |
| --- | --- |
| 🟡 Public / donated | Run on donations for the public good. Usage policies do not permit commercial or heavy traffic. **Must be replaced before production**, unless marked otherwise. |
| 🟢 Commercial | A paid service. Needs an account, a key and a contract. |
| 🔵 Self-hosted | Free software you host yourself. No third party, no per-request cost, your own operational burden. |
| ⚪ No external call | No external call at all. Sample or derived data. |

## The guard

With `NODE_ENV=production`, the server **refuses to start** when it is
configured against a public service, when `CORS_ORIGINS` is empty, or when
a selected provider is missing its key. That last one matters most: a
mistyped token would otherwise fall through to the next provider in the
list, leaving a deployment that looks healthy and is quietly in breach.

The override is `ALLOW_PUBLIC_SERVICES_IN_PRODUCTION=true`. It exists for
staging boxes and buyer evaluations, it is logged loudly, and it should
never be set on a deployment carrying customer traffic.

## Geocoding and place verification

Selected with `GEOCODER_PROVIDERS`.

| Adapter | Tier | Licence / terms | Limits | Keys | A buyer must |
| --- | --- | --- | --- | --- | --- |
| `nominatim` | 🟡 Public / donated | ODbL data, free endpoint under an acceptable-use policy | Absolute maximum 1 request/second. No heavy or systematic use. | — | Replace with a commercial geocoder, or self-host Nominatim. The public endpoint may not carry production traffic. |
| `photon` | 🟡 Public / donated | ODbL data, free endpoint donated by Komoot | No published quota. A single donated host; treat as best effort. | — | Replace with a commercial geocoder, or self-host Photon from an OSM extract. |
| `mapbox` | 🟢 Commercial | Commercial. Pay-as-you-go with a monthly free allowance. | Rate limits depend on plan. Permanent storage of results requires the permanent endpoint and a suitable plan. | `MAPBOX_TOKEN` | Nothing. |

## Road routing and travel times

Selected with `ROUTING_PROVIDER`.

| Adapter | Tier | Licence / terms | Limits | Keys | A buyer must |
| --- | --- | --- | --- | --- | --- |
| `none` | ⚪ No external call | n/a | Travel times are great-circle distance over an assumed speed. This is what the optimizer has always used. | — | Optional. Enable a routing provider for road-accurate travel times. |
| `mapbox` | 🟢 Commercial | Commercial. Pay-as-you-go with a monthly free allowance. | Plan-dependent. 25 coordinates per request on most plans. | `MAPBOX_TOKEN` | Nothing. |
| `osrm` | 🔵 Self-hosted | BSD-2-Clause software, ODbL data. No per-request cost. | Whatever your own hardware allows. The public demo server at router.project-osrm.org is NOT for production. | `OSRM_URL` | Point OSRM_URL at your own instance. The public demo server is not licensed for production use. |

## Map tiles

Selected with `TILE_PROVIDER`.

| Adapter | Tier | Licence / terms | Limits | Keys | A buyer must |
| --- | --- | --- | --- | --- | --- |
| `osm` | 🟡 Public / donated | ODbL data, tiles served on donated infrastructure | The tile usage policy forbids heavy and commercial use. This is the single most likely thing to get a deployment blocked. | — | Replace with a commercial tile provider. OSM tiles may not be used commercially. |
| `mapbox` | 🟢 Commercial | Commercial. Priced per 1,000 tile requests. | Plan-dependent. Attribution is contractually required. | `MAPBOX_TOKEN` | Nothing. |

## Place suggestions

Selected with `LLM_PROVIDER`.

| Adapter | Tier | Licence / terms | Limits | Keys | A buyer must |
| --- | --- | --- | --- | --- | --- |
| `gemini` | 🟢 Commercial | Commercial. Free tier available; paid tier for production rates. | The free tier is rate-limited and its data may be used for model improvement. Production deployments should be on a paid tier. | `GEMINI_API_KEY` | Move from the free tier to a paid tier before production, and confirm the data-use terms are acceptable to your customers. |
| `mock` | ⚪ No external call | n/a | Fixed sample data. For demos, tests and offline development. | — | Demo only. Produces the same handful of places every time. |

## Photography

Selected with `PHOTO_PROVIDER`.

| Adapter | Tier | Licence / terms | Limits | Keys | A buyer must |
| --- | --- | --- | --- | --- | --- |
| `wikimedia` | 🟡 Public / donated | Per-image: CC0, CC BY and CC BY-SA only. Wayline refuses anything it cannot positively identify as free. | No hard quota, but the API etiquette expects a real User-Agent and caching. Attribution is a licence condition, not a courtesy. | — | **Nothing — usable as is.** Usable commercially PROVIDED attribution is preserved. Wayline renders it from the image component, so it cannot be dropped by accident. |
| `none` | ⚪ No external call | n/a | Every image renders as a plain colour block. | — | Nothing. |

## Attribution obligations

Two are unconditional and are discharged in the product rather than in
documentation:

- **OpenStreetMap (ODbL).** Place data is credited in the footer of every
  page. This applies even after swapping to a commercial geocoder, because
  Photon, Nominatim and most commercial geocoders are all built on OSM data.
- **Wikimedia Commons (CC BY / CC BY-SA).** Each photograph names its author
  and licence, rendered by the image component itself so a page cannot show
  a photograph without the credit.

Mapbox additionally requires its own attribution on any map it serves; the
tile proxy returns the correct string at `GET /api/tiles/config`.

## Known privacy note

Loading an image directly from `thumb.wikimedia.org` normally lets Wikimedia
set cookies on the visitor — observed: `WMF-Uniq`, a per-browser identifier
with a two-year expiry, plus a `GeoIP` cookie carrying city-level location.
Wayline requests photographs with `crossorigin="anonymous"` and
`referrerpolicy="no-referrer"`, so no cookie is sent or stored and the
tenant's URL is not disclosed. Verify this still holds if the image
component changes.

