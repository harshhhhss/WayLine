/**
 * Place verification against Photon (OpenStreetMap).
 *
 * The LLM proposes places and coordinates. It is confidently wrong often
 * enough that its coordinates cannot be trusted, so every place is looked up
 * in a real gazetteer and either confirmed, corrected, or marked unconfirmed.
 *
 * WHY MATCHING IS GEOGRAPHIC, NOT TEXTUAL
 * Photon returns names in the local script: "Kiyomizu-dera" comes back as
 * 清水寺 and "Kinkaku-ji" as 金閣寺. Comparing name strings would therefore
 * reject every correct Japanese result. So a match is decided by *where* the
 * result is, never by what it is called:
 *
 *   - a candidate is only eligible if it sits within MAX_KM_FROM_ANCHOR of the
 *     destination, which is what stops "Kyoto" resolving to a Kyoto in the USA;
 *   - eligible candidates are scored by distance to the coordinate the model
 *     gave us, and the closest wins.
 *
 * THE ONE RULE THAT MATTERS: a place is never reported as verified unless the
 * geocoder actually returned a matching feature. If Photon is down, rate
 * limited, or returns nothing, the place is `unchecked` or `unconfirmed` and
 * keeps the model's original coordinates. We do not guess, and we never
 * silently upgrade a guess into a fact.
 *
 * Photon is free, keyless and open (ODbL, same data as OpenStreetMap), so this
 * adds no key, no cost and no dependency.
 */

import { haversineKm } from '../utils/geo.js';
import { userAgent } from './identity.js';
import { mapboxBackend } from './geocoding/mapbox.js';
import { geocoderBreaker } from './geocoding/breaker.js';

const PHOTON_URL = 'https://photon.komoot.io/api';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

/** Both are donated public services; identify ourselves and go easy on them. */
const USER_AGENT = userAgent();

/* ------------------------------------------------------------------ *
 * Backends
 *
 * WHY THERE ARE TWO
 * Photon is the better fit - it is built for autocomplete, biases cleanly by
 * lat/lon, and returns GeoJSON. It is also a single donated host that can
 * simply stop answering: on the machine this was verified on it refuses every
 * connection with ECONNRESET, from curl and from Node alike, while every other
 * OpenStreetMap host responds normally. One unreachable provider should not
 * mean "nothing in this itinerary could be checked", so Nominatim - the
 * canonical OSM geocoder - stands behind it.
 *
 * Nominatim's results are converted into Photon's GeoJSON shape on the way in,
 * so everything downstream - the anchor gate, the kind tiers, the
 * confirmed/corrected/unconfirmed rules - is identical whichever answered.
 * A fallback must not mean a weaker standard of proof.
 * ------------------------------------------------------------------ */

/** Settlement-ish values, used to prefer a town over a shop of the same name. */
const SETTLEMENT_KINDS = new Set([
  'city', 'town', 'village', 'municipality', 'county', 'state', 'region',
  'province', 'district', 'suburb', 'locality', 'hamlet', 'borough',
]);

/**
 * One Nominatim result -> one Photon-shaped GeoJSON feature.
 *
 * Nominatim gives lat/lon as strings and splits the classification across
 * `category` (the OSM key) and `type` (the OSM value). `addresstype` is used
 * for the value when it names a settlement, because a city comes back as
 * type "administrative", which would otherwise rank as an ordinary result.
 */
function nominatimToFeature(result) {
  const lat = Number(result?.lat);
  const lng = Number(result?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const addressType = String(result?.addresstype ?? '');
  const osmValue = SETTLEMENT_KINDS.has(addressType)
    ? addressType
    : String(result?.type ?? '');

  const display = String(result?.display_name ?? '');
  const name = result?.name || display.split(',')[0] || '';

  return {
    type: 'Feature',
    properties: {
      name,
      osm_key: result?.category ?? '',
      osm_value: osmValue,
      city: result?.address?.city ?? '',
      country: result?.address?.country ?? '',
      /**
       * True for an administrative boundary rather than the place itself.
       *
       * Nominatim answers "Hallstatt" with both the municipality boundary and
       * the village: the boundary's coordinate is its centroid, which sits
       * 5.4km from the village it is named after. Taking that as the trip
       * anchor biases every later lookup toward empty hillside, so the anchor
       * picker prefers the non-administrative answer.
       */
      administrative: String(result?.type ?? '') === 'administrative',
    },
    // GeoJSON order: [lon, lat].
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

export const BACKENDS = {
  photon: {
    name: 'photon',
    // Photon asks only that callers identify themselves.
    minIntervalMs: 0,
    buildUrl({ query, lat, lng, limit }) {
      const params = new URLSearchParams({ q: query, limit: String(limit) });
      // Photon treats the bias as a soft preference and still ranks globally,
      // which is exactly why every candidate is re-checked against the anchor.
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        params.set('lat', String(lat));
        params.set('lon', String(lng));
      }
      // Latin names where OSM has them, purely so the UI reads well. The match
      // decision never depends on the name.
      params.set('lang', 'en');
      return `${PHOTON_URL}?${params.toString()}`;
    },
    parse(payload) {
      return Array.isArray(payload?.features) ? payload.features : [];
    },
  },

  nominatim: {
    name: 'nominatim',
    // Nominatim's usage policy is an absolute maximum of 1 request per second.
    // This gate is what keeps us inside it, and it is why a geocoding pass
    // against Nominatim takes seconds rather than milliseconds.
    minIntervalMs: 1100,
    buildUrl({ query, lat, lng, limit }) {
      const params = new URLSearchParams({
        q: query,
        format: 'jsonv2',
        limit: String(limit),
        addressdetails: '1',
      });
      // viewbox biases without excluding, matching Photon's behaviour.
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const pad = 0.75;
        params.set(
          'viewbox',
          [lng - pad, lat + pad, lng + pad, lat - pad].join(',')
        );
      }
      return `${NOMINATIM_URL}?${params.toString()}`;
    },
    parse(payload) {
      const list = Array.isArray(payload) ? payload : [];
      return list.map(nominatimToFeature).filter(Boolean);
    },
  },

  /*
   * The one commercial backend. Defined in its own module because its
   * response mapping is substantial, and kept entirely behind this table so
   * that nothing downstream - the anchor gate, the kind tiers, the name
   * guard, the confirmed/corrected split - can tell which provider answered.
   */
  mapbox: mapboxBackend,
};

export const DEFAULT_BACKEND_ORDER = ['photon', 'nominatim'];

/** Which backends to try, in order, from the environment. */
export function backendOrder(env = process.env) {
  const raw = env.GEOCODER_PROVIDERS;
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_BACKEND_ORDER;

  const names = [
    ...new Set(
      raw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => {
          const backend = BACKENDS[s];
          if (!backend) return false;
          /*
           * A backend may declare itself unusable - mapbox does, when no
           * token is set. Dropping it here rather than letting it fail on
           * every request keeps the retry budget for providers that can
           * actually answer.
           */
          return typeof backend.available === 'function'
            ? backend.available(env)
            : true;
        })
    ),
  ];

  /*
   * Falling back to the public defaults when nothing configured is usable is
   * deliberate, and deliberately NOT a policy decision made here: this module
   * stays dumb about what is acceptable to run. config/index.js is where a
   * production deployment silently demoting itself to donated infrastructure
   * becomes a startup failure.
   */
  return names.length ? names : DEFAULT_BACKEND_ORDER;
}

/**
 * Per-backend rate gate.
 *
 * Keyed by backend name and shared process-wide, so the concurrency-4 worker
 * pool cannot stampede a provider that asks for one request per second: the
 * workers simply queue here instead.
 */
const nextAllowedAt = new Map();

async function waitForSlot(backend) {
  if (!backend.minIntervalMs) return;

  const now = Date.now();
  const earliest = nextAllowedAt.get(backend.name) ?? 0;
  const wait = Math.max(0, earliest - now);

  // Reserve this slot before awaiting, so parallel callers queue behind it.
  nextAllowedAt.set(backend.name, Math.max(now, earliest) + backend.minIntervalMs);
  if (wait > 0) await sleep(wait);
}

/**
 * Exposed for tests, which must not inherit another test's state.
 *
 * Clears the circuit breaker as well as the rate gates, and that is not a
 * convenience - it is required for correctness of the suite. Both are
 * process-wide by design, so without this a test that simulates a provider
 * outage leaves the breaker OPEN, and the next test's lookups are skipped
 * rather than attempted. The symptom is a confirmed place arriving as
 * `unchecked`, in a test that has nothing to do with outages and did
 * nothing wrong.
 *
 * Every geocoder test already calls this, so the fix needed no test
 * changes - which is also the argument for putting it here rather than
 * exporting a second reset nobody remembers to call.
 */
export function resetRateGates() {
  nextAllowedAt.clear();
  geocoderBreaker.reset();
}

/** Within this distance of the model's coordinate, the model was right. */
export const CONFIRM_RADIUS_KM = 1.5;

/**
 * A candidate further than this from the destination is a different place with
 * a similar name, not a match. Mirrors the sanitiser's hallucination guard.
 */
export const MAX_KM_FROM_ANCHOR = 60;

/** The brief's ceiling. Photon is free - do not hammer it. */
export const MAX_CONCURRENCY = 4;

const REQUEST_TIMEOUT_MS = 8000;

/** Two retries, short backoff. Enough for a blip, not enough to stall a page. */
const RETRY_DELAYS_MS = [300, 900];

export const STATUS_CONFIRMED = 'confirmed';
export const STATUS_CORRECTED = 'corrected';
export const STATUS_UNCONFIRMED = 'unconfirmed';
export const STATUS_UNCHECKED = 'unchecked';

export const STATUSES = [
  STATUS_CONFIRMED,
  STATUS_CORRECTED,
  STATUS_UNCONFIRMED,
  STATUS_UNCHECKED,
];

/* ------------------------------------------------------------------ *
 * HTTP
 * ------------------------------------------------------------------ */

class GeocoderUnavailable extends Error {
  constructor(message) {
    super(message);
    this.name = 'GeocoderUnavailable';
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** True for failures that a retry might fix. */
function isTransient(status) {
  return status === 429 || status === 408 || status >= 500;
}

/**
 * One query against one backend, with retry and backoff.
 * @returns {Promise<Array<object>>} GeoJSON features (possibly empty)
 * @throws {GeocoderUnavailable} when every attempt failed
 */
async function backendSearch(
  backend,
  query,
  { lat, lng, limit = 5, fetchImpl = fetch, env = process.env } = {}
) {
  // `env` reaches buildUrl because a commercial backend needs its key from
  // somewhere, and threading it beats reading process.env inside the adapter
  // - that is what makes the backend testable without mutating the process.
  const url = backend.buildUrl({ query, lat, lng, limit }, env);
  let lastError = 'unknown error';

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1]);

    // Respect the provider's rate limit before every attempt, retries too.
    await waitForSlot(backend);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        // A 400 means our query was malformed; retrying changes nothing.
        if (!isTransient(response.status)) {
          throw new GeocoderUnavailable(`${backend.name} returned ${lastError}`);
        }
        continue;
      }

      const payload = await response.json();
      return backend.parse(payload);
    } catch (err) {
      if (err instanceof GeocoderUnavailable) throw err;
      lastError = err.name === 'AbortError' ? 'timed out' : err.message;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new GeocoderUnavailable(
    `${backend.name} unreachable after ${RETRY_DELAYS_MS.length + 1} attempts (${lastError})`
  );
}

/**
 * Run a query through the configured backends until one answers.
 *
 * "Answers" means responded successfully - including with zero results, which
 * is a real answer ("no such place near here") and is left to stand. Only a
 * backend that fails outright hands over to the next one.
 *
 * @throws {GeocoderUnavailable} when every backend failed
 */
async function geocodeSearch(
  query,
  {
    lat,
    lng,
    limit = 5,
    fetchImpl = fetch,
    env = process.env,
    breaker = geocoderBreaker,
  } = {}
) {
  const names = backendOrder(env);
  const failures = [];
  const skipped = [];

  for (const name of names) {
    const backend = BACKENDS[name];
    if (!backend) continue;

    /*
     * The ONLY thing the breaker is allowed to do: decide whether this
     * backend is tried at all.
     *
     * Everything past this point - what counts as an answer, how
     * candidates are ranked, the anchor gate, the name guard, the
     * confirmed/corrected/unconfirmed split - is untouched and cannot see
     * the breaker. With every provider healthy no breaker ever opens, so
     * this loop behaves exactly as it did before the breaker existed.
     */
    if (!breaker.allow(name)) {
      const seconds = Math.round(breaker.cooldownRemaining(name) / 1000);
      skipped.push(`${name} skipped (circuit open, retry in ${seconds}s)`);
      continue;
    }

    try {
      const features = await backendSearch(backend, query, {
        lat,
        lng,
        limit,
        fetchImpl,
        env,
      });
      breaker.recordSuccess(name);
      return { features, provider: backend.name };
    } catch (err) {
      breaker.recordFailure(name);
      failures.push(err.message);
    }
  }

  /*
   * Every backend either failed or was skipped.
   *
   * Note that this is the SAME outcome the caller already handled when
   * every provider failed - the place is reported unconfirmed and nothing
   * is claimed about it. Skipping fast rather than timing out slowly does
   * not change the answer, only how long it takes to arrive, which is the
   * entire point.
   */
  throw new GeocoderUnavailable(
    [...failures, ...skipped].join('; ') || 'no geocoder configured'
  );
}

/* ------------------------------------------------------------------ *
 * Feature handling
 * ------------------------------------------------------------------ */

/** GeoJSON feature -> {lat, lng, name, kind, city} or null. */
export function featureToPoint(feature) {
  const coords = feature?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;

  // GeoJSON is [lon, lat] - the single most common way to get this wrong.
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  const props = feature.properties ?? {};
  return {
    lat,
    lng,
    name: typeof props.name === 'string' ? props.name : '',
    kind: props.osm_value || props.osm_key || '',
    city: props.city || props.district || props.state || '',
    country: props.country || '',
    administrative: Boolean(props.administrative),
  };
}

/**
 * OSM feature kinds that are plausibly the attraction a traveller means.
 * Tier 0: rank these first.
 */
const PREFERRED_KINDS = new Set([
  'attraction', 'place_of_worship', 'museum', 'castle', 'palace', 'monument',
  'ruins', 'archaeological_site', 'memorial_site', 'temple', 'shrine',
  'monastery', 'park', 'garden', 'viewpoint', 'zoo', 'aquarium', 'theme_park',
  'marketplace', 'market', 'gallery', 'artwork', 'theatre', 'beach', 'waterfall',
  'peak', 'lake', 'bridge', 'tower', 'city_gate', 'fort',
  // District-style answers, which is what "Gion" or "Montmartre" really are.
  'suburb', 'quarter', 'neighbourhood', 'city_block', 'locality',
  'village', 'town', 'city',
]);

/**
 * Auxiliary map furniture that merely *mentions* the attraction. Tier 2.
 *
 * This set exists because of three real mismatches seen against live Photon:
 * "Kiyomizu-dera" resolved to a `boundary_stone` called "Kiyomizu Temple
 * boundary mark", "Nijo Castle" to a `memorial` called "Former Nijo Castle
 * Ruins", and "Gion" to a theatre. They are near the right place, so a
 * distance-based ranking happily picks them, but none of them is the thing the
 * traveller is going to visit.
 */
const AUXILIARY_KINDS = new Set([
  'boundary_stone', 'survey_point', 'information', 'board', 'map', 'guidepost',
  'bench', 'waste_basket', 'vending_machine', 'picnic_table', 'toilets',
  'parking', 'parking_entrance', 'bicycle_parking', 'bus_stop', 'platform',
  'crossing', 'traffic_signals', 'street_lamp', 'post_box', 'telephone',
  'drinking_water', 'shelter', 'hydrant', 'memorial', 'plaque', 'stone',
  'milestone', 'marker',
]);

/* ------------------------------------------------------------------ *
 * Name guard
 *
 * Geography alone is not enough. Live, "Kyoto Ramen Koji" matched
 * "Kyoto Ramen Zenkichi" 2.48km away and was reported `corrected` - a
 * different restaurant, presented as a verified location. Both names share
 * "Kyoto" and "Ramen", so the only thing distinguishing them is the part that
 * actually names the business.
 *
 * So a Latin-script result must share a *distinctive* token with the name we
 * searched for. Generic venue words and the destination's own name carry no
 * evidence and are discarded before comparing.
 *
 * CRUCIAL EXEMPTION: the guard cannot apply across scripts. "Kinkaku-ji"
 * legitimately matches 金閣寺 and "Gion" matches 祇園, which share no Latin
 * tokens at all. When the result has no comparable tokens the guard abstains
 * and the anchor gate plus the kind tier carry the decision, exactly as before.
 * ------------------------------------------------------------------ */

/**
 * Words that appear in thousands of unrelated places and so prove nothing.
 * Kept deliberately small: architectural nouns like castle, palace and bridge
 * are often the distinctive part of an English POI name, so they stay.
 */
const GENERIC_NAME_WORDS = new Set([
  // The venue words that caused the real false positive.
  'ramen', 'museum', 'temple', 'market', 'restaurant', 'cafe', 'park',
  // Same class, same lack of evidence.
  'bar', 'grill', 'kitchen', 'bistro', 'noodle', 'noodles', 'sushi', 'coffee',
  'teahouse', 'izakaya', 'eatery', 'diner', 'bakery', 'food', 'street',
  // Stopwords.
  'the', 'of', 'and', 'at', 'in', 'on', 'de', 'la', 'le', 'du', 'des',
]);

/** Tokens this short carry no signal ("ji", "5", "in"). */
const MIN_TOKEN_LENGTH = 3;

/** Lowercase, strip diacritics, split on anything that is not alphanumeric. */
export function nameTokens(value) {
  return String(value ?? '')
    .normalize('NFD')
    // Drop combining marks, so Hallstätter and Hallstatter compare equal.
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * The tokens that actually identify a place.
 * @param {string} name
 * @param {string} [destination] its own name proves nothing about the place
 */
export function distinctiveTokens(name, destination = '') {
  const destinationTokens = new Set(nameTokens(destination));
  return new Set(
    nameTokens(name).filter(
      (token) =>
        token.length >= MIN_TOKEN_LENGTH &&
        !GENERIC_NAME_WORDS.has(token) &&
        !destinationTokens.has(token)
    )
  );
}

/** Two tokens count as the same word if one is a prefix of the other. */
function tokensAgree(a, b) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 5 && long.startsWith(short);
}

/**
 * Could `matchedName` be the place we searched for under `queriedName`?
 *
 * Returns true when it plausibly could, OR when the two names cannot be
 * compared at all (different scripts, or nothing distinctive to compare).
 * Only an active contradiction returns false.
 */
export function namesPlausiblyMatch(queriedName, matchedName, destination = '') {
  const wanted = distinctiveTokens(queriedName, destination);
  const got = distinctiveTokens(matchedName, destination);

  // Nothing comparable on either side - most often a non-Latin result name,
  // which is the normal case for Japanese, Greek, Thai and so on.
  if (!wanted.size || !got.size) return true;

  for (const a of wanted) {
    for (const b of got) {
      if (tokensAgree(a, b)) return true;
    }
  }
  return false;
}

/** 0 = looks like the attraction, 1 = neutral, 2 = map furniture. */
export function kindTier(kind) {
  const value = String(kind ?? '').toLowerCase();
  if (!value) return 1;
  if (AUXILIARY_KINDS.has(value)) return 2;
  if (PREFERRED_KINDS.has(value)) return 0;
  return 1;
}

/**
 * Best eligible candidate from a feature list.
 *
 * RANKING, AND WHY IT IS NOT PURELY DISTANCE-BASED
 * The model's coordinate is the thing we are trying to verify, so it must not
 * be what chooses between candidates - that is circular, and in testing it
 * actively picked the wrong landmark: given a Nijo Castle coordinate 25km out,
 * "nearest candidate" selected a memorial to the former castle rather than the
 * castle. So candidates are ordered by:
 *
 *   1. kind tier    - an attraction beats a boundary stone that names it;
 *   2. Photon rank  - the geocoder's own relevance, which we should trust;
 *   3. distance to the model's coordinate, as a last tie-break only.
 *
 * `anchor` remains a hard eligibility gate: a result too far from the
 * destination is a namesake in another country, not our place.
 */
export function pickBestCandidate(features, { anchor, target, nameGuard } = {}) {
  const scoreFrom = target ?? anchor;
  const eligible = [];

  (features ?? []).forEach((feature, rank) => {
    const point = featureToPoint(feature);
    if (!point) return;

    const fromAnchor = anchor ? haversineKm(anchor, point) : 0;
    if (anchor && fromAnchor > MAX_KM_FROM_ANCHOR) return;

    // A result whose name contradicts the query is not this place, however
    // close it sits. Counted so the caller can say why nothing matched.
    if (nameGuard && !nameGuard(point.name)) return;

    eligible.push({
      ...point,
      rank,
      tier: kindTier(point.kind),
      distanceKm: scoreFrom ? haversineKm(scoreFrom, point) : 0,
      fromAnchorKm: fromAnchor,
    });
  });

  // Returning null keeps the contract simple: a candidate, or nothing. The
  // caller learns *why* nothing matched from its own nameGuard closure, not
  // from a half-built object that could leak into the ranking.
  if (!eligible.length) return null;

  eligible.sort(
    (a, b) =>
      a.tier - b.tier ||
      a.rank - b.rank ||
      a.distanceKm - b.distanceKm
  );

  return eligible[0];
}

/** Is `a` a better match than `b`? Same ordering as pickBestCandidate. */
function isBetterCandidate(a, b) {
  if (!b) return true;
  if (!a) return false;
  if (a.tier !== b.tier) return a.tier < b.tier;
  // Across two different queries, Photon's ranks are not comparable, so fall
  // back to the brief's rule: keep whichever resolved closest.
  return a.distanceKm < b.distanceKm;
}

/* ------------------------------------------------------------------ *
 * Destination anchor
 * ------------------------------------------------------------------ */

/**
 * Resolve the destination itself, giving every later lookup something to be
 * judged against.
 *
 * @returns {Promise<{lat:number,lng:number,name:string}|null>} null when the
 *          destination could not be resolved, in which case the caller should
 *          fall back to the sanitiser's median point.
 */
export async function geocodeDestination(
  destination,
  { fetchImpl = fetch, env = process.env, breaker = geocoderBreaker } = {}
) {
  const query = String(destination ?? '').trim();
  if (query.length < 2) return null;

  let features;
  try {
    ({ features } = await geocodeSearch(query, {
      limit: 5,
      fetchImpl,
      env,
      breaker,
    }));
  } catch {
    // The destination lookup is a convenience, not a requirement.
    return null;
  }

  const points = (features ?? []).map(featureToPoint).filter(Boolean);
  if (!points.length) return null;

  // Prefer an actual settlement over a shop that happens to share the name,
  // and the settlement itself over its administrative boundary - the
  // boundary's centroid can sit kilometres from the village centre.
  const settlements = points.filter((p) => SETTLEMENT_KINDS.has(p.kind));
  return (
    settlements.find((p) => !p.administrative) ??
    settlements[0] ??
    points[0]
  );
}

/**
 * Destination suggestions for the planner's autocomplete.
 *
 * Reuses the same backend chain, rate gate and parsing as verification - this
 * is not a second geocoder, just a different question asked of the same one.
 * Returns a display label per result because "Kyoto" alone is ambiguous and
 * the user needs to see which Kyoto they are choosing.
 *
 * @param {string} query
 * @param {object} [options] {limit, fetchImpl, env}
 * @returns {Promise<Array<object>>} [] when the query is too short or nothing
 *          could be reached - never throws, because an autocomplete that
 *          errors is worse than one that returns nothing.
 */
export async function suggestDestinations(
  query,
  {
    limit = 6,
    fetchImpl = fetch,
    env = process.env,
    breaker = geocoderBreaker,
  } = {}
) {
  const text = String(query ?? '').trim();
  if (text.length < 2) return [];

  let features;
  try {
    /*
     * The breaker matters most on THIS path.
     *
     * Autocomplete fires on every few keystrokes and a user is watching
     * the field. With an unreachable first provider this call measured
     * 25.6s against 1.0s on a healthy chain, because every request paid
     * the dead provider's full retry budget before falling through.
     */
    ({ features } = await geocodeSearch(text, {
      limit: Math.min(10, Math.max(1, limit)),
      fetchImpl,
      env,
      breaker,
    }));
  } catch {
    return [];
  }

  const seen = new Set();
  const out = [];

  for (const feature of features ?? []) {
    const point = featureToPoint(feature);
    if (!point || !point.name) continue;

    // One entry per place: the same city can arrive as both a boundary and a
    // node, and offering it twice looks broken.
    const dedupeKey = `${point.name.toLowerCase()}|${point.lat.toFixed(2)}|${point.lng.toFixed(2)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const context = [point.city, point.country]
      .filter((part) => part && part !== point.name)
      .join(', ');

    out.push({
      name: point.name,
      label: context ? `${point.name}, ${context}` : point.name,
      context,
      lat: point.lat,
      lng: point.lng,
      kind: point.kind,
      settlement: SETTLEMENT_KINDS.has(point.kind),
    });

    if (out.length >= limit) break;
  }

  // Towns and cities first: someone typing into a destination box wants a
  // place to go, not a restaurant that shares the name.
  return out.sort((a, b) => Number(b.settlement) - Number(a.settlement));
}

/* ------------------------------------------------------------------ *
 * Verifying one place
 * ------------------------------------------------------------------ */

/**
 * Query variants, in the order they are tried.
 *
 * "name, destination" first because it disambiguates without relying on the
 * bias; the bare name with a lat/lon bias second, which is what rescues places
 * whose official name does not include the city.
 */
export function buildQueries(name, destination) {
  const place = String(name ?? '').trim();
  const city = String(destination ?? '').trim();
  if (!place) return [];

  const queries = [];
  // Do not build "Kyoto, Kyoto" when the place already names the destination.
  if (city && !place.toLowerCase().includes(city.toLowerCase())) {
    queries.push(`${place}, ${city}`);
  }
  queries.push(place);
  return [...new Set(queries)];
}

/**
 * Strip the decoration the model adds to place names.
 *
 * Verified against live Nominatim - these are not hypothetical:
 *   "Kinkaku-ji (Golden Pavilion)" -> no results; "Kinkaku-ji" -> 金閣寺
 *   "Gion District"                -> no results; "Gion"       -> 祇園
 *
 * Only a parenthetical gloss and a trailing *area* word are removed. Words
 * like Temple, Castle, Shrine and Market are left alone, because they are
 * genuinely part of the name a gazetteer holds ("Nijo Castle" resolves; "Nijo"
 * is ambiguous).
 */
export function normalizePlaceName(name) {
  return String(name ?? '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s+(districts?|areas?|quarters?|neighbou?rhoods?)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extra queries to try ONLY when the primary ones matched nothing.
 *
 * Kept separate, and used only as a last resort, so a normalised name can
 * never displace a match found under the real one - this adds reach, it does
 * not relax the standard.
 */
export function buildFallbackQueries(name, destination) {
  const place = String(name ?? '').trim();
  const normalized = normalizePlaceName(place);
  if (!normalized || normalized.toLowerCase() === place.toLowerCase()) return [];
  if (normalized.length < 2) return [];

  return buildQueries(normalized, destination);
}

/**
 * Verify one place.
 *
 * Tries the first query; if that already lands within CONFIRM_RADIUS_KM there
 * is nothing to gain from a second request, so we stop. Otherwise every
 * remaining variant is tried and the candidate closest to the model's
 * coordinate wins, per the brief.
 *
 * @returns {Promise<object>} the place with a `geo` block, coordinates
 *          replaced only when a real match says they should be
 */
export async function verifyPlace(
  place,
  {
    anchor,
    destination,
    fetchImpl = fetch,
    env = process.env,
    // Injectable so a test can drive the breaker with its own clock.
    // Defaults to the process-wide one, which is the point of it.
    breaker = geocoderBreaker,
  } = {}
) {
  const original = { lat: place.lat, lng: place.lng };
  const hasOriginal =
    Number.isFinite(original.lat) && Number.isFinite(original.lng);
  const target = hasOriginal ? original : anchor ?? null;

  const queries = buildQueries(place.name, destination);
  if (!queries.length) {
    return {
      ...place,
      geo: {
        status: STATUS_UNCONFIRMED,
        provider: 'photon',
        reason: 'The place had no usable name to look up.',
        query: '',
        matchedName: '',
        movedKm: null,
      },
    };
  }

  let best = null;
  let bestQuery = '';
  let bestProvider = '';
  let bestSourceName = '';
  let unavailable = null;

  // Primary queries use the name exactly as given. Only if none of them match
  // anything do we retry with the model's decoration stripped off.
  /**
   * Each attempt carries the name it was built from, because the name guard
   * must compare the result against what we actually searched for - not
   * against the original English name, which may share nothing with it.
   */
  const normalized = normalizePlaceName(place.name);
  const localName = String(place.localName ?? '').trim();

  /**
   * The local name goes FIRST.
   *
   * Gazetteer search is monolingual: OpenStreetMap holds "Salzwelten
   * Hallstatt", "Welterbemuseum Hallstatt" and "Philosophenweg", and the
   * English names the model proposes for them match nothing at all. Searching
   * the local name is the difference between 1 of 9 places verified and most
   * of them.
   *
   * Everything else is unchanged: the same anchor gate, the same kind tiers,
   * the same confirmed/corrected rules. And the name guard compares against
   * whichever name produced the query, so a local-name hit is judged against
   * the local name rather than against its English gloss.
   */
  const localQueries =
    localName && localName.toLowerCase() !== place.name.trim().toLowerCase()
      ? buildQueries(localName, destination).map((query) => ({
          query,
          sourceName: localName,
          fallback: false,
        }))
      : [];

  const attempts = [
    ...localQueries,
    ...queries.map((query) => ({ query, sourceName: place.name, fallback: false })),
    ...buildFallbackQueries(place.name, destination).map((query) => ({
      query,
      sourceName: normalized,
      fallback: true,
    })),
  ];

  /** Set when a nearby result was rejected for naming a different place. */
  let contradicted = false;

  for (const attempt of attempts) {
    // A primary query already matched - the fallbacks must not override it.
    if (attempt.fallback && best) break;

    let features;
    let provider;
    try {
      ({ features, provider } = await geocodeSearch(attempt.query, {
        lat: anchor?.lat,
        lng: anchor?.lng,
        fetchImpl,
        env,
        breaker,
      }));
    } catch (err) {
      // Remember it, but keep trying the other variants.
      unavailable = err.message;
      continue;
    }

    const candidate = pickBestCandidate(features, {
      anchor,
      target,
      nameGuard: (matchedName) => {
        const ok = namesPlausiblyMatch(
          attempt.sourceName,
          matchedName,
          destination
        );
        if (!ok) contradicted = true;
        return ok;
      },
    });

    if (isBetterCandidate(candidate, best)) {
      best = candidate;
      bestQuery = attempt.query;
      bestProvider = provider;
      bestSourceName = attempt.sourceName;
    }

    // A tier-0 hit that already sits on the model's coordinate cannot be
    // improved on, so skip the remaining variants and spare Photon a request.
    if (best && best.tier === 0 && best.distanceKm <= CONFIRM_RADIUS_KM) break;
  }

  if (!best) {
    // No match at all. Distinguish "the geocoder said nothing" from "the
    // geocoder never answered" - only the first is evidence about the place.
    return {
      ...place,
      geo: {
        status: unavailable ? STATUS_UNCHECKED : STATUS_UNCONFIRMED,
        provider: unavailable ? '' : 'geocoder',
        reason: unavailable
          ? `Geocoder unavailable: ${unavailable}`
          : contradicted
            ? 'A nearby gazetteer entry was found but it names a different ' +
              'place, so it was not accepted as a match.'
            : 'No gazetteer entry matched this name near the destination.',
        query: queries[0],
        matchedName: '',
        movedKm: null,
      },
    };
  }

  const movedKm = hasOriginal
    ? Math.round(haversineKm(original, best) * 100) / 100
    : null;

  const confirmed = hasOriginal && best.distanceKm <= CONFIRM_RADIUS_KM;

  return {
    ...place,
    // The gazetteer is more trustworthy than the model, so its coordinates win
    // whenever it matched - including a "confirmed" match, where the move is
    // under 1.5km and harmless.
    lat: best.lat,
    lng: best.lng,
    geo: {
      status: confirmed ? STATUS_CONFIRMED : STATUS_CORRECTED,
      provider: bestProvider,
      reason: confirmed
        ? 'Matched the gazetteer at the coordinates the model gave.'
        : hasOriginal
          ? `Matched the gazetteer ${movedKm} km from the model's coordinates, which were replaced.`
          : 'Matched the gazetteer; the model gave no usable coordinates.',
      query: bestQuery,
      matchedName: best.name,
      // Which of the place's names resolved it - useful when the English name
      // matched nothing and the local one did.
      matchedVia: bestSourceName,
      matchedKind: best.kind,
      movedKm,
      fromAnchorKm: Math.round(best.fromAnchorKm * 100) / 100,
      originalLat: hasOriginal ? original.lat : null,
      originalLng: hasOriginal ? original.lng : null,
    },
  };
}

/* ------------------------------------------------------------------ *
 * Verifying a batch
 * ------------------------------------------------------------------ */

/**
 * Run `worker` over `items` with at most `limit` in flight.
 *
 * A pool rather than Promise.all: Photon is a free public service and the
 * brief caps concurrency at 4. Results keep the input order.
 */
async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }

  const size = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: size }, run));
  return results;
}

/** Tally the statuses for the response's `meta` block. */
export function summarizeGeocoding(places) {
  const stats = {
    total: places.length,
    confirmed: 0,
    corrected: 0,
    unconfirmed: 0,
    unchecked: 0,
  };

  for (const place of places) {
    const status = place?.geo?.status;
    if (status && Object.hasOwn(stats, status)) stats[status] += 1;
  }

  // The honest headline: how many places we actually stand behind.
  stats.verified = stats.confirmed + stats.corrected;
  return stats;
}

/**
 * Verify a whole list of places.
 *
 * @param {Array<object>} places  sanitized candidates
 * @param {object} options
 * @param {string} options.destination
 * @param {{lat:number,lng:number}|null} [options.anchor] falls back to the
 *        geocoded destination, then to nothing
 * @returns {Promise<{places: Array<object>, stats: object, anchor: object|null}>}
 */
export async function geocodePlaces(
  places,
  {
    destination,
    anchor = null,
    fallbackAnchor = null,
    fetchImpl = fetch,
    env = process.env,
    concurrency = MAX_CONCURRENCY,
    breaker = geocoderBreaker,
  } = {}
) {
  const list = Array.isArray(places) ? places : [];
  if (!list.length) {
    return { places: [], stats: summarizeGeocoding([]), anchor };
  }

  // Resolve the destination so candidates have something to be judged against.
  //
  // Order of preference: an anchor the caller already has, then the geocoded
  // destination (real data), then `fallbackAnchor` - which the planner sets to
  // the sanitiser's median of the model's own coordinates. That last one is
  // weak, but a weak gate still beats no gate, which would let a namesake on
  // another continent through.
  let resolvedAnchor = anchor;
  if (!resolvedAnchor) {
    const destinationPoint = await geocodeDestination(destination, {
      fetchImpl,
      env,
      breaker,
    });
    if (destinationPoint) {
      resolvedAnchor = { lat: destinationPoint.lat, lng: destinationPoint.lng };
    } else if (fallbackAnchor) {
      resolvedAnchor = fallbackAnchor;
    }
  }

  const verified = await mapWithConcurrency(
    list,
    Math.min(concurrency, MAX_CONCURRENCY),
    (place) =>
      verifyPlace(place, {
        anchor: resolvedAnchor,
        destination,
        fetchImpl,
        env,
        breaker,
      })
  );

  return {
    places: verified,
    stats: summarizeGeocoding(verified),
    anchor: resolvedAnchor,
  };
}

export default { geocodePlaces, verifyPlace, geocodeDestination };
