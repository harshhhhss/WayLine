/**
 * Hotels from OpenStreetMap, via the public Overpass API.
 *
 * WHY THIS IS LEGAL AND FREE: Overpass is an open, keyless query endpoint over
 * OSM's own database, and OSM data is ODbL-licensed - we attribute it and we
 * are done. Nothing here scrapes a booking site.
 *
 * WHAT OSM GIVES US: real places - name, coordinates, sometimes a star rating,
 * website, phone and address. WHAT IT DOES NOT GIVE US: prices or availability.
 * OSM has no idea what a room costs tonight. So every offer from here carries
 * source:'estimate' and a `priceBasis` saying the number is a budget-tier
 * guess, never a quote. The place is real; the price is not.
 *
 * Results are cached per area for 24h - Overpass is a donated public service
 * and hammering it for every day-tab switch would be abusive.
 */

import { haversineKm } from '../../../utils/geo.js';
import { userAgent } from '../../identity.js';
import { buildDeepLink } from '../deeplinks.js';
import { SOURCE_ESTIMATE } from '../types.js';

export const PROVIDER_NAME = 'osm';

/**
 * Overpass mirrors, tried in order.
 *
 * The main instance regularly answers 502/504 when it is busy - it is a
 * donated public service, not a paid SLA - so a single endpoint is not enough
 * to call this feature reliable. OVERPASS_URL overrides the whole list.
 */
export const DEFAULT_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/** Per-endpoint budget. Three mirrors must still fit inside the registry's. */
const REQUEST_TIMEOUT_MS = 8_000;

/** Overpass is a donated service; identify ourselves as they ask. */
const USER_AGENT = userAgent();

/** The tourism values we treat as "somewhere to stay". */
const STAY_TAGS = ['hotel', 'guest_house', 'hostel', 'apartment'];

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

/** Area cache: key -> {expires, hotels}. Module-level, so it is per-process. */
const cache = new Map();

/* ------------------------------------------------------------------ *
 * Price estimation - clearly labelled, never presented as live
 * ------------------------------------------------------------------ */

/**
 * Nightly rate guesses in INR. These are coarse, India-wide bands; they exist
 * so the cost summary has *something* to add up, and every one of them is
 * badged as an estimate in the UI.
 */
const BASE_RATE_BY_BUDGET = { low: 1200, medium: 3800, high: 11000 };

/** Star rating nudges the band up or down. */
const STAR_MULTIPLIER = { 1: 0.5, 2: 0.7, 3: 1, 4: 1.5, 5: 2.4 };

/** Hostels and guest houses are cheaper than a hotel in the same band. */
const KIND_MULTIPLIER = {
  hotel: 1,
  guest_house: 0.65,
  hostel: 0.4,
  apartment: 0.9,
};

export function estimateNightlyRate({ budget = 'medium', stars, kind }) {
  const base = BASE_RATE_BY_BUDGET[budget] ?? BASE_RATE_BY_BUDGET.medium;
  const starMult = stars ? STAR_MULTIPLIER[Math.round(stars)] ?? 1 : 1;
  const kindMult = KIND_MULTIPLIER[kind] ?? 1;
  return Math.round((base * starMult * kindMult) / 50) * 50;
}

/* ------------------------------------------------------------------ *
 * Overpass
 * ------------------------------------------------------------------ */

/** Build the Overpass QL query for stays within `radiusKm` of a point. */
export function buildOverpassQuery(lat, lng, radiusKm) {
  const radiusM = Math.round(Math.max(0.5, radiusKm) * 1000);
  const filter = `^(${STAY_TAGS.join('|')})$`;
  const point = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  return [
    '[out:json][timeout:25];',
    '(',
    `  node["tourism"~"${filter}"](around:${radiusM},${point});`,
    `  way["tourism"~"${filter}"](around:${radiusM},${point});`,
    ');',
    'out center tags 80;',
  ].join('\n');
}

/** Cache key: ~1.1km lat/lng grid, so nearby day clusters share a lookup. */
export function cacheKey(lat, lng, radiusKm) {
  return `${lat.toFixed(2)}|${lng.toFixed(2)}|${Math.round(radiusKm)}`;
}

function readCache(key, now) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expires <= now) {
    cache.delete(key);
    return null;
  }
  return entry.hotels;
}

function writeCache(key, hotels, now) {
  // Cheap bound: drop the oldest insertion when we hit the ceiling.
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { expires: now + CACHE_TTL_MS, hotels });
}

/** Exposed for tests. */
export function clearCache() {
  cache.clear();
}

export function cacheSize() {
  return cache.size;
}

/** Pull a usable address out of OSM's addr:* tags. */
function addressOf(tags) {
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'],
    tags['addr:city'],
    tags['addr:postcode'],
  ].filter(Boolean);
  return parts.join(', ');
}

/** OSM's `stars` tag is free text; accept only a sane 1-5. */
function starsOf(tags) {
  const raw = Number(String(tags.stars ?? '').replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(raw) || raw < 1 || raw > 5) return null;
  return Math.round(raw);
}

/** Turn one Overpass element into a raw hotel record. */
export function elementToHotel(element, context) {
  const tags = element?.tags ?? {};
  const name = typeof tags.name === 'string' ? tags.name.trim() : '';
  if (!name) return null; // An unnamed building is no use to a traveller.

  const lat = element.lat ?? element.center?.lat;
  const lng = element.lon ?? element.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const kind = STAY_TAGS.includes(tags.tourism) ? tags.tourism : 'hotel';
  const stars = starsOf(tags);

  const amenities = [];
  if (tags.internet_access && tags.internet_access !== 'no') {
    amenities.push('Internet access');
  }
  if (tags['internet_access:fee'] === 'no') amenities.push('Free WiFi');
  if (tags.breakfast && tags.breakfast !== 'no') amenities.push('Breakfast');
  if (tags.air_conditioning === 'yes') amenities.push('Air conditioning');
  if (tags.swimming_pool === 'yes' || tags.leisure === 'swimming_pool') {
    amenities.push('Swimming pool');
  }
  if (tags.parking || tags.amenity === 'parking') amenities.push('Parking');
  if (tags.wheelchair === 'yes') amenities.push('Wheelchair accessible');

  const link = buildDeepLink(
    'booking',
    {
      query: `${name}${context.city ? `, ${context.city}` : ''}`,
      city: context.city,
      checkIn: context.checkIn,
      checkOut: context.checkOut,
      guests: context.guests,
      rooms: context.rooms,
    },
    context.env
  );

  return {
    id: `osm-${element.type ?? 'node'}-${element.id}`,
    provider: PROVIDER_NAME,
    name,
    lat,
    lng,
    stars,
    // An estimate, not a quote. See the module header.
    pricePerNight: estimateNightlyRate({
      budget: context.budget,
      stars,
      kind,
    }),
    rating: null, // OSM has no review scores.
    amenities,
    kind,
    website: tags.website ?? tags['contact:website'] ?? '',
    phone: tags.phone ?? tags['contact:phone'] ?? '',
    address: addressOf(tags),
    deepLink: link?.url ?? '',
    source: SOURCE_ESTIMATE,
    // Provenance, so the UI can say "real place, estimated price".
    placeSource: 'OpenStreetMap',
    priceBasis: 'budget-tier estimate',
  };
}

/** One Overpass attempt. Throws with a specific message on any failure. */
async function queryEndpoint(endpoint, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': USER_AGENT,
      },
      body,
      signal: controller.signal,
    });

    if (!response.ok) {
      // 429/502/504 are Overpass's normal "I am busy" signals.
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = await response.json().catch(() => {
      throw new Error('malformed JSON');
    });

    return Array.isArray(payload?.elements) ? payload.elements : [];
  } catch (err) {
    throw new Error(err.name === 'AbortError' ? 'timed out' : err.message);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask each Overpass mirror in turn until one answers. Throws only when every
 * mirror has failed, with all of their messages, so the registry's diagnostic
 * line says what actually went wrong.
 */
async function fetchFromOverpass(lat, lng, radiusKm, env) {
  const endpoints = env.OVERPASS_URL
    ? [env.OVERPASS_URL]
    : DEFAULT_ENDPOINTS;

  const body = new URLSearchParams({
    data: buildOverpassQuery(lat, lng, radiusKm),
  }).toString();

  const failures = [];

  for (const endpoint of endpoints) {
    try {
      return await queryEndpoint(endpoint, body);
    } catch (err) {
      const host = endpoint.replace(/^https?:\/\//, '').split('/')[0];
      failures.push(`${host}: ${err.message}`);
    }
  }

  throw new Error(`All Overpass mirrors failed (${failures.join('; ')}).`);
}

/**
 * @param {object} query {lat, lng, checkIn, checkOut, guests, rooms, budget,
 *                        city?, radiusKm?, limit?}
 * @returns {Promise<Array<object>>} raw hotel records for the registry
 */
export async function search(query = {}, env = process.env) {
  const {
    lat,
    lng,
    checkIn = '',
    checkOut = '',
    guests = 2,
    rooms = 1,
    budget = 'medium',
    city = '',
    radiusKm = 5,
    limit = 24,
  } = query;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];

  const now = Date.now();
  const key = cacheKey(lat, lng, radiusKm);

  let elements = readCache(key, now);

  if (!elements) {
    elements = await fetchFromOverpass(lat, lng, radiusKm, env);
    writeCache(key, elements, now);
  }

  const context = { checkIn, checkOut, guests, rooms, budget, city, env };

  const hotels = elements
    .map((element) => elementToHotel(element, context))
    .filter(Boolean);

  // Nearest first - the day's cluster centroid is what the user cares about.
  const origin = { lat, lng };
  return hotels
    .map((hotel) => ({
      ...hotel,
      distanceKm: Math.round(haversineKm(origin, hotel) * 100) / 100,
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);
}

export const provider = {
  name: PROVIDER_NAME,
  vertical: 'hotel',
  search,
};

export default provider;
