# Deploying Wayline

Two deployable units: a static client and a Node API. They are independent —
the client can sit on a CDN while the API runs anywhere that runs Node 20+.

- [Before you deploy](#before-you-deploy)
- [The production guard](#the-production-guard)
- [Client on Vercel or Netlify](#client-on-vercel-or-netlify)
- [API on Render, Railway or Fly](#api-on-render-railway-or-fly)
- [MongoDB Atlas](#mongodb-atlas)
- [Docker and docker-compose](#docker-and-docker-compose)
- [Environment reference](#environment-reference)
- [After deploying](#after-deploying)

---

## Before you deploy

Wayline's defaults point at public, donated infrastructure — Nominatim,
Photon and OpenStreetMap's tile servers. Those are correct for development
and **not permitted to carry commercial traffic**. See
[data-sources.md](./data-sources.md) for the full table.

You need, at minimum:

| Thing | Why | Cost |
| --- | --- | --- |
| A Gemini API key | Place suggestions | Free tier exists; use a paid tier in production |
| A Mapbox token | Geocoding, tiles, optionally routing | Free monthly allowance, then pay-as-you-go |
| A MongoDB database | Saved trips. Optional — planning works without it | Atlas has a free tier |

---

## The production guard

With `NODE_ENV=production` the server audits its own configuration at
startup and **exits 1** rather than starting wrong. It refuses when:

- a public service (Nominatim, Photon, OSM tiles) is configured;
- `CORS_ORIGINS` is empty, which would reflect any origin;
- a selected provider is missing its key;
- `LLM_PROVIDER=mock`, which returns the same sample places every time.

The third is the one that justifies the whole mechanism. A mistyped
`MAPBOX_TOKEN` does not fail loudly on its own — the geocoder just falls
through to the next provider in the list, which by default is public
infrastructure. The deployment looks healthy and is quietly in breach.

A refusal looks like this, and tells you what to do:

```
[error] REFUSING TO START. This configuration is not safe for production:

This deployment is configured to use public, donated infrastructure:
  - geocoding: Nominatim (OpenStreetMap)
      Absolute maximum 1 request/second. No heavy or systematic use.
      Replace with a commercial geocoder, or self-host Nominatim.
  ...
  Set the paid providers, or acknowledge the risk explicitly with
  ALLOW_PUBLIC_SERVICES_IN_PRODUCTION=true.
```

**The override exists for staging boxes and buyer evaluations.** It is
logged on every boot. Do not set it on a deployment carrying customer
traffic.

---

## Client on Vercel or Netlify

The client is a static bundle. Either platform works; neither needs a
server runtime.

**Vercel**

| Setting | Value |
| --- | --- |
| Root directory | `client` |
| Build command | `npm run build` |
| Output directory | `dist` |
| Install command | `npm ci` |

**Netlify** — the same, as `netlify.toml` in the repo root:

```toml
[build]
  base    = "client"
  command = "npm run build"
  publish = "client/dist"

# Client-side routing: anything not on disk is the app shell. Without this
# a hard refresh on any route 404s.
[[redirects]]
  from   = "/*"
  to     = "/index.html"
  status = 200
```

### Pointing the client at the API

The client calls `/api/...` relative to its own origin, so the two must
appear on one origin. Pick one:

**Rewrite at the edge (recommended).** No CORS, no preflight, and the API's
hostname stays an implementation detail. `vercel.json` in the repo root:

```json
{
  "rewrites": [
    { "source": "/api/:path*", "destination": "https://your-api.onrender.com/api/:path*" }
  ]
}
```

> Planning streams NDJSON. Confirm your platform does not buffer the
> response — a buffered proxy holds every progress line until the request
> finishes, which turns a live progress bar into a long blank wait. If it
> does buffer, call the API origin directly and set `CORS_ORIGINS` instead.

**Or call the API origin directly.** Set `CORS_ORIGINS` on the API to the
client's exact origin, including scheme and any preview domains.

---

## API on Render, Railway or Fly

Any of them will do. Node 20+, `npm ci`, `node server.js`.

**Render** — `render.yaml`:

```yaml
services:
  - type: web
    name: wayline-api
    runtime: node
    rootDir: server
    buildCommand: npm ci
    startCommand: node server.js
    healthCheckPath: /api/health
    envVars:
      - key: NODE_ENV
        value: production
      - key: TRUST_PROXY
        value: "true"
      - key: LOG_FORMAT
        value: json
      - key: CORS_ORIGINS
        value: https://your-client.vercel.app
      # Set these in the dashboard, never in this file.
      - key: GEMINI_API_KEY
        sync: false
      - key: MAPBOX_TOKEN
        sync: false
      - key: MONGO_URI
        sync: false
```

**`TRUST_PROXY=true` is required on all three** and is easy to miss. Each
terminates TLS in front of your process, so the caller's real address
arrives in `X-Forwarded-For`. Without this setting the rate limiter sees
only the proxy's address and buckets every request in the world together —
one abusive caller then rate-limits your entire customer base.

Equally, do not set it when the process is directly exposed: any caller
could then forge the header and evade limits entirely.

### Health checks

Point the platform at `/api/health`. It returns `200` with
`{"status":"ok"}`, degrades to `"degraded"` when the config audit has
findings, and carries no secret values — only whether each one is present —
so it is safe to leave unauthenticated.

---

## MongoDB Atlas

Optional. Without it, planning is unchanged and nothing is persisted.

1. Create a free M0 cluster.
2. Database user with `readWrite` on one database.
3. Network access: allow your platform's egress addresses. `0.0.0.0/0` is
   the lazy answer and means anyone with the password can connect from
   anywhere.
4. `MONGO_URI=mongodb+srv://user:pass@cluster.mongodb.net/wayline?retryWrites=true&w=majority`

The URI contains a password. It goes in the platform's secret store, never
in a file, and never in a log — `db.js` logs only the driver's message, and
the logger redacts credentials by field name and by value shape.

---

## Docker and docker-compose

```bash
docker compose up --build
# client  http://localhost:8080
# api     http://localhost:5000/api/health
```

The compose stack runs `NODE_ENV=development` and `LLM_PROVIDER=mock`
deliberately: it is for evaluation and local work, and should start for
someone who has not signed up to anything. For real suggestions:

```bash
GEMINI_API_KEY=... LLM_PROVIDER=gemini docker compose up --build
```

To rehearse production, set `NODE_ENV=production`, supply `MAPBOX_TOKEN`,
and switch `GEOCODER_PROVIDERS`, `TILE_PROVIDER` and `ROUTING_PROVIDER` to
`mapbox`. The guard will tell you what is still missing.

Both images run as non-root. The API image uses `dumb-init` as PID 1 so
`SIGTERM` is handled and deploys do not wait out the orchestrator's kill
timeout.

---

## Environment reference

Full annotated list in [`server/.env.example`](../server/.env.example).
The ones that matter in production:

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` enables the guard |
| `CORS_ORIGINS` | yes | Exact origins. Empty is fatal in production |
| `TRUST_PROXY` | behind a proxy | Required on Render/Railway/Fly |
| `LOG_FORMAT` | recommended | `json` in production |
| `GEMINI_API_KEY` | yes | Unless `LLM_PROVIDER=mock`, which is fatal in production |
| `MAPBOX_TOKEN` | yes | Geocoding, tiles, routing |
| `GEOCODER_PROVIDERS` | yes | `mapbox` in production |
| `TILE_PROVIDER` | yes | `mapbox` in production |
| `ROUTING_PROVIDER` | no | `none` keeps the existing straight-line estimates |
| `MONGO_URI` | no | Without it, nothing is persisted |
| `WAYLINE_CONTACT` | recommended | Sent in the outbound `User-Agent` |
| `ERROR_WEBHOOK_URL` | no | Unhandled 5xx are POSTed here as JSON |
| `RATE_LIMIT_MAX` | no | Per window. Planning gets 1/12th of it |

### Secrets

Secrets come from the platform's environment only. `.env` is gitignored,
`.env.example` is placeholder-only, and no key is ever sent to the client —
which is why map tiles are proxied through `/api/tiles` rather than handing
the browser a Mapbox URL.

---

## After deploying

```bash
curl https://your-api/api/health
```

Check `status` is `ok`, `warnings` is empty, and `providers` lists what you
intended rather than what the defaults gave you.

```bash
curl https://your-api/api/compliance
```

Reports which data sources **this deployment** is actually running and
their commercial status. This is the one to screenshot for a procurement
questionnaire, because it describes the running system rather than what a
document claimed at the time it was written.

### Things to watch

| Signal | Why |
| --- | --- |
| `/api/health` → `degraded` | The config audit has findings |
| 429s from the geocoder | Over a provider quota |
| `X-Tile-Cache: miss` ratio | Each miss is a billed tile request |
| 504 on `/api/trips/plan` | The model exceeded `LLM_TIMEOUT_MS` |
| Mongo `disconnected` | Planning still works; nothing is saved |
