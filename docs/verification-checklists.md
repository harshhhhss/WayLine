# Verification checklists

Things that **cannot be verified on the development machine** and need a
tool or a credential it does not have. Each one is a script you can follow
without reading the code, with the exact commands and what success looks
like.

Status of each is tracked in [unverified.md](./unverified.md).

- [1. Docker images](#1-docker-images)
- [2. MongoDB integration](#2-mongodb-integration)
- [3. Mapbox adapters](#3-mapbox-adapters)

---

## 1. Docker images

**Why it is not done here:** Docker is not installed on the development
machine (`docker: command not found`). Neither image has ever been built.

### Build both

```bash
# From the repository root.
docker build -t wayline-api:test ./server
docker build -t wayline-web:test ./client
```

**Success:** both builds finish without error. Expect the API image at
roughly 180–220 MB and the web image at 50–70 MB.

**Most likely failures, and what they mean:**

| Symptom | Cause |
| --- | --- |
| `npm ci` fails: lockfile out of sync | `package.json` and `package-lock.json` disagree. Run `npm install` and commit the lockfile. |
| `dumb-init` not found | Not in the pinned `node:22-alpine` repositories. Replace with `tini`, or drop it and set `init: true` in compose. |
| Vite build OOMs | Raise the builder memory, or add `NODE_OPTIONS=--max-old-space-size=2048` to the build stage. |

### Check they run as non-root

```bash
docker run --rm wayline-api:test id
```

**Success:** `uid=1000(node) gid=1000(node)`. **If it says `uid=0(root)` the
`USER node` line is not taking effect** — that is a finding, not a nitpick.

### Check SIGTERM is handled

```bash
docker run --rm --name wayline-sig -d wayline-api:test
time docker stop wayline-sig
```

**Success:** stops in **under 2 seconds**. If it takes ~10s, the container
ignored SIGTERM and was killed — meaning `dumb-init` is not PID 1 and every
deploy will wait out the orchestrator's timeout.

### Check the healthcheck

```bash
docker run --rm -d --name wayline-hc -p 5000:5000 wayline-api:test
sleep 20
docker inspect --format='{{.State.Health.Status}}' wayline-hc
docker rm -f wayline-hc
```

**Success:** `healthy`. `unhealthy` means the in-container `fetch` to
`/api/health` failed — check the port and that the server bound `0.0.0.0`.

### Check the SPA fallback

```bash
docker run --rm -d --name wayline-web -p 8080:8080 wayline-web:test
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/some/deep/route
docker rm -f wayline-web
```

**Success:** **both return 200.** A 404 on the second means the
`try_files … /index.html` fallback is wrong and every hard refresh on a
client-side route breaks.

### The whole stack

```bash
docker compose up --build
```

**Success:** three containers healthy; `http://localhost:8080` serves the
planner; `http://localhost:5000/api/health` returns `{"status":"ok"}`;
planning works end to end because compose sets `LLM_PROVIDER=mock`.

**Watch for:** nginx failing to start because it cannot resolve `api`. The
config uses a runtime resolver specifically so start order is not
load-bearing — if it still fails, that is the thing to report.

---

## 2. MongoDB integration

**Why it is not done here:** no Docker, no local `mongod`, and the
in-process fallback (`mongodb-memory-server`) is blocked by the sandbox.
`stores/mongo.js` has never run against a database.

The tests are written and **skip** without a URI. They run for real in CI
(the `mongo` job, with a `mongo:7` service container), so pushing closes
this gap automatically. To run them locally:

```bash
# Either a container…
docker compose up -d mongo

# …or Atlas: create a free M0 cluster, allow your IP, and use its URI.

cd server
MONGO_TEST_URI=mongodb://127.0.0.1:27017/wayline_test npm test
```

**Success:** the summary shows **`skipped 0`**. If it shows `skipped 1` the
URI did not take effect and nothing was actually tested — CI has an explicit
guard for exactly that, because a skipped suite is green.

To run only the store tests:

```bash
cd server
MONGO_TEST_URI=mongodb://127.0.0.1:27017/wayline_test \
  node --test test/store-mongo.test.js
```

**Expect 23 contract tests plus 10 Mongo-specific ones.** The contract is
the identical body of assertions the in-memory store passes, so a
difference between the two is a real behavioural divergence.

What the Mongo-specific tests prove, and why each matters:

| Test | Why it matters |
| --- | --- |
| `emailKey has a UNIQUE index` | Duplicate-signup rejection is implemented by catching its collision. No index → two accounts share an address and nothing notices. |
| `enforced by the database, not by code` | Inserts through the raw driver, bypassing `createUser`. Proves the constraint is real. |
| `refresh tokens have a TTL index` | Without it the collection grows forever — nothing else ever deletes a token. |
| `the usage query is indexed` | `{orgId, at}` is read on every dashboard load. |
| `membership is unique per person per org` | Prevents duplicate rows and conflicting roles. |
| `a branding update actually reaches the database` | `branding` is a Mixed field; without `markModified()` the save is a **silent no-op** and the in-memory object still looks updated. Reads through the raw driver. |
| `findTrip scopes by orgId in the query` | The cross-tenant boundary. |
| `revokeApiKey will not revoke twice` | Confirms `revokedAt: null` is in the query. |
| `data survives a new store instance` | The one thing the memory store cannot do. |

---

## 3. Mapbox adapters

**Why it is not done here:** no Mapbox token, and I will not create an
account on your behalf. Three adapters were written from published docs and
have **never been called**: geocoding, routing and tiles.

### Get a token

Sign in at <https://account.mapbox.com/>. The default public token
(`pk.…`) is enough for all three checks. The free tier covers this easily.

> **Price the Search Box API, not Geocoding v6.** The geocoding adapter
> calls `/search/searchbox/v1/forward`, because Geocoding v6 does not return
> points of interest and verifying POIs is the whole job. They are
> separately billed products.

### 3a. Geocoding

```bash
cd server
MAPBOX_TOKEN=pk.your_token_here \
GEOCODER_PROVIDERS=mapbox \
node --input-type=module -e "
import { verifyPlace } from './services/geocode.js';
const r = await verifyPlace(
  { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
  { destination: 'Kyoto', anchor: { lat: 35.0116, lng: 135.7681 } }
);
console.log('status  ', r.geo.status);
console.log('provider', r.geo.provider);
console.log('matched ', r.geo.matchedName);
console.log('movedKm ', r.geo.movedKm);
"
```

**Expect:**

```
status   confirmed
provider mapbox
matched  Kinkaku-ji     (or 金閣寺)
movedKm  something under 0.5
```

**If `status` is `unconfirmed`,** the response is not being parsed where the
adapter expects it. Print the raw payload and check, in this order:

1. The body is `{ features: [...] }`.
2. `properties.poi_category` exists and is an array — the whole kind-tier
   mapping hangs off it, and without it ranking quality drops silently.
3. `properties.context` is an **object keyed by level**, not the older
   array form.

### 3b. Does proximity bias or filter?

This one matters more than it looks.

```bash
MAPBOX_TOKEN=pk.your_token_here node --input-type=module -e "
import { mapboxBackend as m } from './services/geocoding/mapbox.js';
const url = m.buildUrl(
  { query: 'Eiffel Tower', lat: 35.01, lng: 135.77, limit: 5 },
  process.env
);
const payload = await (await fetch(url)).json();
console.log('results for a PARIS landmark biased to KYOTO:');
for (const f of m.parse(payload)) {
  console.log(' ', f.properties.name, f.geometry.coordinates);
}
"
```

**Expect:** the Paris Eiffel Tower **still appears**, just ranked low.

**If the list is empty, proximity is FILTERING rather than biasing — and
that is a correctness bug, not a tuning one.** The anchor gate downstream
decides eligibility, and it can only reject candidates it is allowed to
see. Silently filtering upstream would turn `unconfirmed` results into
`confirmed` ones. If this happens, stop and report it.

### 3c. Routing

```bash
MAPBOX_TOKEN=pk.your_token_here node --input-type=module -e "
import { travelMatrix } from './services/routing/index.js';
const pts = [
  { lat: 35.0394, lng: 135.7292 },
  { lat: 34.9671, lng: 135.7727 },
  { lat: 34.9949, lng: 135.7850 },
];
const live = await travelMatrix(pts, { provider: 'mapbox' });
const est  = await travelMatrix(pts, { provider: 'none' });
console.log('source   ', live.source, live.provider);
console.log('live  min', live.durations.map(r => r.map(v => Math.round(v/60))));
console.log('est   min', est.durations.map(r => r.map(v => Math.round(v/60))));
"
```

**Expect:** `source live mapbox`, a 3×3 matrix with a zero diagonal, and
road times **longer than** the straight-line estimates.

**If `source` is `estimate`,** the call failed and fell back silently —
which is the designed behaviour, so check the logs for the reason. Also
confirm the coordinate limit for your plan; the adapter assumes 25 and
declines above it rather than truncating.

### 3d. Tiles

```bash
cd server
MAPBOX_TOKEN=pk.your_token_here TILE_PROVIDER=mapbox node server.js
```

In another terminal:

```bash
curl -s http://localhost:5000/api/tiles/config
curl -s -o /dev/null -w 'tile: %{http_code} %{content_type} %{size_download} bytes\n' \
  http://localhost:5000/api/tiles/13/7182/3245.png
```

**Expect:** the config reports `"provider":"mapbox"` with a Mapbox
attribution string, and the tile returns **200, `image/png`, 10–60 KB**.

**Then check the token never reaches the browser:**

```bash
curl -s http://localhost:5000/api/tiles/config | grep -c 'pk\.'
```

**Must print `0`.** Anything else is a leaked billable credential and is a
release blocker.

Also confirm `X-Tile-Cache` flips from `miss` to `hit` on a repeat request —
every miss is a billed tile.

### 3e. The production guard accepts it

```bash
cd server
NODE_ENV=production \
CORS_ORIGINS=https://app.example.com \
LOG_FORMAT=json \
AUTH_SECRET=$(openssl rand -hex 32) \
GEOCODER_PROVIDERS=mapbox TILE_PROVIDER=mapbox ROUTING_PROVIDER=mapbox \
MAPBOX_TOKEN=pk.your_token_here \
GEMINI_API_KEY=your_key \
node server.js
```

**Expect:** it starts, and logs **no** `REFUSING TO START`. Then
`curl localhost:5000/api/compliance` should show every capability on a
`commercial` tier with no `public` entries except Wikimedia.
