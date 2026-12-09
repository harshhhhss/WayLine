/**
 * Mapbox geocoding backend.
 *
 * ============================= UNVERIFIED =============================
 * Written against the published API documentation and NOT executed against
 * the live service, because this machine has no Mapbox token. The request
 * shape, the response parsing and the kind mapping are all best-effort from
 * the docs. Before relying on this in production, run it once with a real
 * token and check: the feature list comes back where this code expects it,
 * `poi_category` holds what this maps from, and the proximity bias behaves.
 * ======================================================================
 *
 * WHY THE SEARCH BOX API AND NOT GEOCODING v6
 *
 * This is the decision most likely to be questioned, so: Mapbox's Geocoding
 * v6 endpoint does not return points of interest. Its feature types stop at
 * country / region / postcode / district / place / locality / neighborhood /
 * street / address. That is fine for resolving a destination like "Kyoto",
 * and useless for Wayline's actual job, which is verifying that
 * "Kinkaku-ji" and "Nishiki Market" are real places at the coordinates a
 * language model claimed.
 *
 * POIs live in the Search Box API's forward endpoint instead. So that is
 * what this adapter calls. The trade-off is that Search Box is a newer,
 * separately-priced product - a buyer evaluating cost must price
 * /search/searchbox/v1/forward, not /search/geocode/v6/forward.
 *
 * WHAT THIS DOES NOT CHANGE
 * Nothing about verification. This module only turns a Mapbox response into
 * the same GeoJSON feature shape Photon returns; every decision about
 * whether a candidate counts as a match - the anchor gate, the kind tiers,
 * the name guard, the confirmed/corrected/unconfirmed split - happens
 * downstream in geocode.js and is untouched.
 */

const SEARCH_BOX_URL = 'https://api.mapbox.com/search/searchbox/v1/forward';

/**
 * Mapbox POI categories mapped onto the OSM-ish vocabulary the ranker reads.
 *
 * This only has to be good enough to land a feature in the right TIER - the
 * ranker asks "is this a preferred kind, an auxiliary one, or neither", not
 * "is this exactly an OSM tag". Anything unmapped falls through to the raw
 * category string, which lands in the neutral middle tier, which is the
 * correct outcome for a category we have never seen.
 */
const CATEGORY_TO_OSM = {
  // Preferred: the thing itself.
  historic: 'attraction',
  landmark: 'attraction',
  monument: 'monument',
  tourist_attraction: 'attraction',
  museum: 'museum',
  art_gallery: 'gallery',
  gallery: 'gallery',
  place_of_worship: 'place_of_worship',
  temple: 'place_of_worship',
  shrine: 'place_of_worship',
  church: 'place_of_worship',
  mosque: 'place_of_worship',
  castle: 'castle',
  palace: 'castle',
  park: 'park',
  garden: 'garden',
  nature_reserve: 'nature_reserve',
  viewpoint: 'viewpoint',
  restaurant: 'restaurant',
  cafe: 'cafe',
  bar: 'bar',
  food: 'restaurant',
  food_and_drink: 'restaurant',
  market: 'marketplace',
  shopping: 'marketplace',
  zoo: 'zoo',
  aquarium: 'aquarium',
  theater: 'theatre',
  beach: 'beach',
  hotel: 'hotel',
};

/** Mapbox administrative feature types, for the `administrative` flag. */
const ADMIN_TYPES = new Set([
  'country',
  'region',
  'postcode',
  'district',
  'locality',
]);

/** Settlement-ish feature types keep their type as the kind. */
const PLACE_TYPES = new Set([
  'place',
  'locality',
  'neighborhood',
  'district',
  'region',
  'country',
]);

/**
 * Pull a named context entry, whatever shape the context arrived in.
 *
 * Search Box returns `context` as an object keyed by level
 * (`{place: {name}, country: {name}}`); older Mapbox responses used an
 * array of `{id: 'place.123', text}`. Handling both costs four lines and
 * saves a debugging session if the response shape drifts.
 */
function contextValue(context, key) {
  if (!context) return '';

  if (Array.isArray(context)) {
    const hit = context.find((entry) => String(entry?.id || '').startsWith(key));
    return hit?.text || hit?.name || '';
  }

  const entry = context[key];
  if (!entry) return '';
  return entry.name || entry.text || '';
}

/**
 * One Mapbox feature -> one Photon-shaped GeoJSON feature.
 *
 * Exported for tests, which feed it recorded payloads.
 */
export function mapboxToFeature(feature) {
  const coords =
    feature?.geometry?.coordinates ||
    // Search Box also exposes a `coordinates` object on properties.
    (Number.isFinite(feature?.properties?.coordinates?.longitude)
      ? [
          feature.properties.coordinates.longitude,
          feature.properties.coordinates.latitude,
        ]
      : null);

  if (!Array.isArray(coords) || coords.length < 2) return null;

  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const props = feature.properties ?? {};
  const featureType = String(props.feature_type ?? '').toLowerCase();

  /*
   * `poi_category` is an array of increasingly specific labels. The FIRST
   * one we recognise wins, rather than the first one present: Mapbox often
   * leads with a very broad label ("food_and_drink") before the useful one.
   */
  const categories = Array.isArray(props.poi_category)
    ? props.poi_category.map((c) => String(c).toLowerCase())
    : [];

  let osmValue = '';
  for (const category of categories) {
    if (CATEGORY_TO_OSM[category]) {
      osmValue = CATEGORY_TO_OSM[category];
      break;
    }
  }
  if (!osmValue && categories.length) osmValue = categories[0];
  if (!osmValue && PLACE_TYPES.has(featureType)) osmValue = featureType;

  const name = String(props.name_preferred || props.name || '').trim();
  if (!name) return null;

  return {
    type: 'Feature',
    properties: {
      name,
      osm_key: categories[0] || featureType || '',
      osm_value: osmValue,
      city: contextValue(props.context, 'place'),
      country: contextValue(props.context, 'country'),
      /*
       * Same role as the Nominatim flag: an administrative area named after
       * a place is not the place. Hallstatt's municipality centroid sits
       * 5.4 km from the village, and taking it as the anchor biases every
       * later lookup toward empty hillside.
       */
      administrative: ADMIN_TYPES.has(featureType),
    },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

/**
 * The backend entry, in the shape services/geocode.js expects.
 *
 * Note `minIntervalMs: 0`. Mapbox rate-limits by plan rather than by a
 * courtesy interval, and the retry/backoff in backendSearch already handles
 * a 429. Adding an artificial gate here would make a paid provider slower
 * than the free one it replaced, which rather defeats the point.
 */
export const mapboxBackend = {
  name: 'mapbox',

  minIntervalMs: 0,

  /** Selectable only when a token exists; see backendOrder in geocode.js. */
  available(env = process.env) {
    return Boolean(
      typeof env.MAPBOX_TOKEN === 'string' && env.MAPBOX_TOKEN.trim()
    );
  },

  buildUrl({ query, lat, lng, limit }, env = process.env) {
    const params = new URLSearchParams({
      q: query,
      limit: String(Math.min(10, Math.max(1, limit || 5))),
      access_token: String(env.MAPBOX_TOKEN || ''),
    });

    /*
     * Proximity biases ranking toward the destination without excluding
     * anything, which matches how Photon's lat/lon bias behaves - and it
     * matters that it does NOT exclude, because the anchor gate downstream
     * is what decides eligibility, and it needs to see the candidates to
     * reject them.
     */
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      params.set('proximity', `${lng},${lat}`);
    }

    // Latin names where Mapbox has them, purely so the UI reads well. The
    // match decision never depends on the name's script.
    params.set('language', 'en');

    return `${SEARCH_BOX_URL}?${params.toString()}`;
  },

  parse(payload) {
    const list = Array.isArray(payload?.features) ? payload.features : [];
    return list.map(mapboxToFeature).filter(Boolean);
  },
};

export default mapboxBackend;
