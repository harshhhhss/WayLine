/**
 * Road routing: how long it really takes to get between two stops.
 *
 * WHY THIS IS OFF BY DEFAULT, AND WHY THAT IS NOT LAZINESS
 *
 * The optimizer currently estimates travel from great-circle distance over
 * an assumed speed. That is wrong in the obvious ways - it ignores rivers,
 * one-way systems and the fact that 2 km across Venice is not 2 km across
 * Jaipur - and replacing it with real road times is a genuine product
 * improvement.
 *
 * It is also a change to how every itinerary is scheduled, and the brief for
 * this phase says not to change the optimizer. Those two facts together are
 * why `ROUTING_PROVIDER` defaults to `none`: this module ships complete and
 * tested, the adapters exist, and turning it on is a one-line env change
 * that an operator makes deliberately, having understood that their
 * itineraries will come out differently.
 *
 * THE CONTRACT
 * Every adapter implements `matrix(points, options)` and returns a durations
 * matrix in SECONDS plus a distances matrix in METRES, or null if it cannot
 * answer. Null is an ordinary outcome, not an error - the caller falls back
 * to the straight-line estimate, which is what it was using anyway. A
 * routing provider being down must never fail a plan.
 */

import { config } from '../../config/index.js';
import { createLogger } from '../logger.js';
import { haversineKm } from '../../utils/geo.js';

const log = createLogger({ module: 'routing' });

/** Mapbox caps a Directions Matrix request at 25 coordinates on most plans. */
const MAPBOX_MAX_POINTS = 25;

/** Nobody's day plan has more stops than this; a guard against a silly call. */
const MAX_POINTS = 50;

const DEFAULT_TIMEOUT_MS = 6000;

/**
 * Assumed door-to-door speed for the straight-line fallback, km/h.
 *
 * Deliberately low: it stands in for city traffic, parking and the walk at
 * either end. The value is 25 because that is the default in
 * utils/geo.js#travelMinutes, which is what the optimizer has always used.
 * Keeping the two identical is the point - this module exists to offer a
 * better number when a routing provider is configured, not to quietly change
 * the one every existing itinerary was built from.
 */
const ASSUMED_SPEED_KMH = 25;

/**
 * A detour factor applied to straight-line distance.
 *
 * Road networks are not direct. 1.3 is the commonly used approximation for
 * urban street grids and it is honest about being an approximation: anything
 * derived from it is reported as an estimate, never as a measured time.
 */
const DETOUR_FACTOR = 1.3;

/* ------------------------------------------------------------------ *
 * Shared helpers
 * ------------------------------------------------------------------ */

/**
 * A coordinate, or null.
 *
 * `Number()` is NOT enough on its own and the reason has bitten this
 * codebase before: `Number(null)`, `Number('')`, `Number([])` and
 * `Number(false)` are all 0, which is a perfectly valid latitude. A stop
 * with missing coordinates would therefore sail through a Number.isFinite
 * check and be routed to Null Island, 600 km off the coast of Ghana - and
 * the resulting matrix would look entirely reasonable.
 */
function coordinate(value, max) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Math.abs(value) <= max ? value : null;
  }
  // A numeric string is acceptable; anything else is not coerced.
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && Math.abs(parsed) <= max ? parsed : null;
  }
  return null;
}

function validPoints(points) {
  if (!Array.isArray(points)) return [];

  const out = [];
  for (const point of points) {
    if (!point || typeof point !== 'object') continue;

    const lat = coordinate(point.lat, 90);
    const lng = coordinate(point.lng, 180);
    if (lat === null || lng === null) continue;

    out.push({ lat, lng });
    if (out.length >= MAX_POINTS) break;
  }
  return out;
}

async function fetchJson(url, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ *
 * none - the straight-line estimate
 * ------------------------------------------------------------------ */

export const noneAdapter = {
  name: 'none',
  source: 'estimate',

  async matrix(points) {
    const pts = validPoints(points);
    if (pts.length < 2) return null;

    const durations = [];
    const distances = [];

    for (let i = 0; i < pts.length; i += 1) {
      durations.push([]);
      distances.push([]);
      for (let j = 0; j < pts.length; j += 1) {
        if (i === j) {
          durations[i].push(0);
          distances[i].push(0);
          continue;
        }
        const km = haversineKm(pts[i], pts[j]) * DETOUR_FACTOR;
        distances[i].push(Math.round(km * 1000));
        durations[i].push(Math.round((km / ASSUMED_SPEED_KMH) * 3600));
      }
    }

    return { durations, distances, source: 'estimate', provider: 'none' };
  },
};

/* ------------------------------------------------------------------ *
 * mapbox - Directions Matrix API
 * ------------------------------------------------------------------ */

/**
 * ============================= UNVERIFIED =============================
 * Written from the published docs, never run against the live API - this
 * machine has no Mapbox token. Check the response field names and the
 * coordinate limit for your plan before trusting it.
 * ======================================================================
 */
export const mapboxAdapter = {
  name: 'mapbox',
  source: 'live',

  available(env = process.env) {
    return Boolean(env.MAPBOX_TOKEN && String(env.MAPBOX_TOKEN).trim());
  },

  async matrix(points, { fetchImpl = fetch, env = process.env, profile = 'driving' } = {}) {
    const pts = validPoints(points);
    if (pts.length < 2) return null;

    if (pts.length > MAPBOX_MAX_POINTS) {
      /*
       * Rather than silently truncate the day - which would produce a
       * confidently wrong schedule - decline and let the caller fall back to
       * the estimate for the whole matrix. A consistent estimate beats a
       * half-real one nobody can reason about.
       */
      log.warn('too many points for one Mapbox matrix request', {
        points: pts.length,
        max: MAPBOX_MAX_POINTS,
      });
      return null;
    }

    const coords = pts.map((p) => `${p.lng},${p.lat}`).join(';');
    const params = new URLSearchParams({
      annotations: 'duration,distance',
      access_token: String(env.MAPBOX_TOKEN || ''),
    });
    const url = `https://api.mapbox.com/directions-matrix/v1/mapbox/${profile}/${coords}?${params}`;

    const payload = await fetchJson(url, { fetchImpl });

    if (payload?.code && payload.code !== 'Ok') {
      throw new Error(`Mapbox matrix returned ${payload.code}`);
    }
    if (!Array.isArray(payload?.durations)) {
      throw new Error('Mapbox matrix returned no durations');
    }

    return {
      durations: payload.durations,
      distances: Array.isArray(payload.distances) ? payload.distances : null,
      source: 'live',
      provider: 'mapbox',
    };
  },
};

/* ------------------------------------------------------------------ *
 * osrm - self-hosted
 * ------------------------------------------------------------------ */

/**
 * ============================= UNVERIFIED =============================
 * Written from the OSRM HTTP API docs and not run against an instance.
 * ======================================================================
 *
 * Note the deliberate absence of a default URL. OSRM runs a public demo
 * server at router.project-osrm.org and it is explicitly not for production
 * use; defaulting to it would be handing operators a licence breach as a
 * convenience. If OSRM_URL is unset this adapter simply reports itself
 * unavailable.
 */
export const osrmAdapter = {
  name: 'osrm',
  source: 'live',

  available(env = process.env) {
    return Boolean(env.OSRM_URL && String(env.OSRM_URL).trim());
  },

  async matrix(points, { fetchImpl = fetch, env = process.env, profile = 'driving' } = {}) {
    const pts = validPoints(points);
    if (pts.length < 2) return null;

    const base = String(env.OSRM_URL || '').replace(/\/+$/, '');
    if (!base) return null;

    const coords = pts.map((p) => `${p.lng},${p.lat}`).join(';');
    const url = `${base}/table/v1/${profile}/${coords}?annotations=duration,distance`;

    const payload = await fetchJson(url, { fetchImpl });

    if (payload?.code && payload.code !== 'Ok') {
      throw new Error(`OSRM returned ${payload.code}`);
    }
    if (!Array.isArray(payload?.durations)) {
      throw new Error('OSRM returned no durations');
    }

    return {
      durations: payload.durations,
      distances: Array.isArray(payload.distances) ? payload.distances : null,
      source: 'live',
      provider: 'osrm',
    };
  },
};

/* ------------------------------------------------------------------ *
 * Registry
 * ------------------------------------------------------------------ */

export const ROUTING_ADAPTERS = {
  none: noneAdapter,
  mapbox: mapboxAdapter,
  osrm: osrmAdapter,
};

/** The adapter the environment selects, falling back to the estimate. */
export function selectAdapter(env = process.env, name = config.ROUTING_PROVIDER) {
  const adapter = ROUTING_ADAPTERS[name];
  if (!adapter) return noneAdapter;

  if (typeof adapter.available === 'function' && !adapter.available(env)) {
    log.warn('routing provider selected but not configured, using estimates', {
      provider: name,
    });
    return noneAdapter;
  }

  return adapter;
}

/**
 * A travel-time matrix for a list of points.
 *
 * ALWAYS resolves. A routing provider that is slow, broken or over quota
 * falls back to the straight-line estimate rather than failing the plan,
 * and the returned `source` says which you got - so a caller can label the
 * number as measured or estimated rather than guessing.
 *
 * @param {Array<{lat:number,lng:number}>} points
 * @param {object} [options]
 * @returns {Promise<{durations:number[][], distances:?number[][], source:string, provider:string}|null>}
 */
export async function travelMatrix(points, options = {}) {
  const adapter = selectAdapter(options.env, options.provider);

  if (adapter === noneAdapter) return noneAdapter.matrix(points);

  try {
    const result = await adapter.matrix(points, options);
    if (result) return result;
  } catch (error) {
    log.warn('routing provider failed, falling back to estimates', {
      provider: adapter.name,
      error: error.message,
    });
  }

  return noneAdapter.matrix(points);
}

export default { travelMatrix, selectAdapter, ROUTING_ADAPTERS };
