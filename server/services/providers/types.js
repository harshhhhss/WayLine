/**
 * The contract every provider adapter must honour.
 *
 * A provider is free to return whatever its upstream gave it; nothing beyond
 * this module is allowed to assume the shape was correct. `normalizeOffer` and
 * `normalizeHotelOffer` coerce every field and return null for entries that
 * cannot be rescued, exactly like services/places.js does for LLM output.
 *
 * No I/O here - pure functions, safe to unit test.
 */

import {
  clockOf,
  combineDateTime,
  dateOf,
  isTimestamp,
  minutesBetween,
  addMinutes,
} from './time.js';

/** Where a number came from. This drives the badge on every card. */
export const SOURCE_LIVE = 'live';
export const SOURCE_ESTIMATE = 'estimate';
export const SOURCE_MOCK = 'mock';
export const SOURCES = [SOURCE_LIVE, SOURCE_ESTIMATE, SOURCE_MOCK];

export const TRANSPORT_MODES = ['train', 'bus', 'flight'];
export const CURRENCY = 'INR';

/** Budget tiers, shared with the trip request. */
export const BUDGET_TIERS = ['low', 'medium', 'high'];

/** Longest journey we will represent: one week. */
const MAX_DURATION_MIN = 60 * 24 * 7;

/**
 * @typedef {object} TransportQuery
 * @property {'train'|'bus'|'flight'} mode
 * @property {string} from  origin city or station name
 * @property {string} to    destination city or station name
 * @property {string} date  "YYYY-MM-DD" departure date
 * @property {number} passengers
 *
 * @typedef {object} Offer
 * @property {string} id
 * @property {string} provider
 * @property {'train'|'bus'|'flight'} mode
 * @property {string} operator
 * @property {string} name
 * @property {string|null} departTime  naive "YYYY-MM-DDTHH:MM"
 * @property {string|null} arriveTime  naive "YYYY-MM-DDTHH:MM"
 * @property {number|null} durationMin
 * @property {number|null} priceINR
 * @property {string} currency
 * @property {number|null} seatsLeft
 * @property {string} class  travel class / bus type
 * @property {string} deepLink
 * @property {'live'|'estimate'|'mock'} source
 *
 * @typedef {object} TransportProvider
 * @property {string} name
 * @property {'transport'} vertical
 * @property {(query: TransportQuery) => Promise<Array<object>>} search
 *
 * @typedef {object} HotelQuery
 * @property {number} lat
 * @property {number} lng
 * @property {string} checkIn   "YYYY-MM-DD"
 * @property {string} checkOut  "YYYY-MM-DD"
 * @property {number} guests
 * @property {number} rooms
 * @property {'low'|'medium'|'high'} budget
 *
 * @typedef {object} HotelOffer
 * @property {string} id
 * @property {string} provider
 * @property {string} name
 * @property {number} lat
 * @property {number} lng
 * @property {number|null} stars
 * @property {number|null} pricePerNight
 * @property {string} currency
 * @property {number|null} rating
 * @property {string[]} amenities
 * @property {string} deepLink
 * @property {'live'|'estimate'|'mock'} source
 *
 * @typedef {object} HotelProvider
 * @property {string} name
 * @property {'hotel'} vertical
 * @property {(query: HotelQuery) => Promise<Array<object>>} search
 */

/* ------------------------------------------------------------------ *
 * Coercion primitives
 * ------------------------------------------------------------------ */

export function cleanString(value, fallback = '') {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed || fallback;
}

export function finiteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    // Tolerate "1,250", "Rs 1250", "1250 INR" and a leading rupee sign.
    const cleaned = value.replace(/[^0-9.+-]/g, '');
    // Stripping "not a price" leaves "", and Number('') is 0 - which would
    // turn junk into a free fare. Demand an actual number shape.
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/** A price we are willing to show: non-negative, rounded to the rupee. */
export function normalizePrice(value, { max = 5_000_000 } = {}) {
  const n = finiteNumber(value);
  if (n === null || n < 0) return null;
  return Math.round(clamp(n, 0, max));
}

function normalizeSource(value) {
  const s = cleanString(value).toLowerCase();
  return SOURCES.includes(s) ? s : SOURCE_ESTIMATE;
}

function normalizeMode(value) {
  const m = cleanString(value).toLowerCase();
  return TRANSPORT_MODES.includes(m) ? m : null;
}

/** Stable, URL-safe id fragment built from arbitrary text. */
export function slugify(value, fallback = 'x') {
  const slug = cleanString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || fallback;
}

/* ------------------------------------------------------------------ *
 * Offer normalization
 * ------------------------------------------------------------------ */

/**
 * Resolve one side of a journey into a naive timestamp.
 * Accepts a full "YYYY-MM-DDTHH:MM", or a bare "HH:MM" to combine with `date`.
 */
function resolveTime(value, date) {
  const text = cleanString(value);
  if (!text) return null;
  if (isTimestamp(text)) return text;
  return combineDateTime(date, text);
}

/**
 * Coerce one raw transport result into an Offer, or null if unusable.
 *
 * `queryDate` lets a provider return bare "HH:MM" clocks; they are combined
 * with the requested departure date. An arrival that lands at or before the
 * departure is rolled forward a day, which is how an overnight service is
 * expressed.
 */
export function normalizeOffer(raw, { provider, mode, queryDate } = {}) {
  if (!raw || typeof raw !== 'object') return null;

  const providerName = cleanString(provider ?? raw.provider);
  if (!providerName) return null;

  const offerMode = normalizeMode(mode ?? raw.mode);
  if (!offerMode) return null;

  // An entry with neither a name nor an operator carries no information at all.
  // Without this guard a bare {} would normalize into a plausible-looking
  // offer called "Unknown operator".
  const operatorRaw = cleanString(raw.operator ?? raw.carrier);
  const nameRaw = cleanString(raw.name ?? raw.title ?? raw.number);
  if (!nameRaw && !operatorRaw) return null;

  const operator = operatorRaw || 'Unknown operator';
  const name = nameRaw || operatorRaw;

  const departTime = resolveTime(raw.departTime ?? raw.depart, queryDate);

  // An arrival clock is relative to the departure's own date, not the query's.
  let arriveTime = resolveTime(
    raw.arriveTime ?? raw.arrive,
    departTime ? dateOf(departTime) : queryDate
  );

  // Overnight service: roll the arrival forward until it follows departure.
  if (departTime && arriveTime && minutesBetween(departTime, arriveTime) < 0) {
    arriveTime = addMinutes(arriveTime, 1440);
  }

  let durationMin = finiteNumber(raw.durationMin ?? raw.duration);
  if (durationMin === null && departTime && arriveTime) {
    durationMin = minutesBetween(departTime, arriveTime);
  }
  if (durationMin !== null) {
    durationMin = Math.round(clamp(durationMin, 0, MAX_DURATION_MIN));
    if (durationMin <= 0) durationMin = null;
  }

  const seatsRaw = finiteNumber(raw.seatsLeft ?? raw.availableSeats);
  const seatsLeft =
    seatsRaw === null ? null : Math.round(clamp(seatsRaw, 0, 100_000));

  const klass = cleanString(
    raw.class ?? raw.travelClass ?? raw.type,
    offerMode === 'train' ? 'Unreserved' : 'Standard'
  );

  const fallbackId = `${slugify(providerName)}-${offerMode}-${slugify(name)}-${
    clockOf(departTime).replace(':', '') || 'na'
  }`;

  return {
    id: cleanString(raw.id, fallbackId),
    provider: providerName,
    mode: offerMode,
    operator,
    name,
    departTime: departTime ?? null,
    arriveTime: arriveTime ?? null,
    durationMin,
    priceINR: normalizePrice(raw.priceINR ?? raw.price ?? raw.fare),
    currency: CURRENCY,
    seatsLeft,
    class: klass,
    deepLink: cleanString(raw.deepLink ?? raw.url ?? raw.link),
    source: normalizeSource(raw.source),
    // A handoff is a "search on <site>" card, not a priced offer. The registry
    // partitions these out of the offer list.
    handoff: Boolean(raw.handoff),
    prefilled: Boolean(raw.prefilled),
    affiliate: Boolean(raw.affiliate),

    // Provenance the UI shows next to the source badge. Kept as plain text so
    // a provider can explain exactly what its number is worth.
    priceBasis: cleanString(raw.priceBasis),
    verifyNote: cleanString(raw.verifyNote),
    runsOn: cleanString(raw.runsOn),
  };
}

/* ------------------------------------------------------------------ *
 * Hotel normalization
 * ------------------------------------------------------------------ */

function validCoordinate(lat, lng) {
  if (lat === null || lng === null) return false;
  if (lat < -90 || lat > 90) return false;
  if (lng < -180 || lng > 180) return false;
  // Null Island: a placeholder, never a real hotel.
  if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) return false;
  return true;
}

/** Coerce one raw hotel result into a HotelOffer, or null if unusable. */
export function normalizeHotelOffer(raw, { provider } = {}) {
  if (!raw || typeof raw !== 'object') return null;

  const providerName = cleanString(provider ?? raw.provider);
  if (!providerName) return null;

  const name = cleanString(raw.name ?? raw.title);
  if (!name) return null;

  const lat = finiteNumber(raw.lat ?? raw.latitude);
  const lng = finiteNumber(raw.lng ?? raw.lon ?? raw.longitude);
  if (!validCoordinate(lat, lng)) return null;

  const starsRaw = finiteNumber(raw.stars ?? raw.starRating);
  const stars =
    starsRaw === null ? null : Math.round(clamp(starsRaw, 1, 5) * 10) / 10;

  const ratingRaw = finiteNumber(raw.rating ?? raw.reviewScore);
  const rating =
    ratingRaw === null ? null : Math.round(clamp(ratingRaw, 0, 10) * 10) / 10;

  const amenities = Array.isArray(raw.amenities)
    ? [
        ...new Set(
          raw.amenities
            .map((a) => cleanString(a).slice(0, 40))
            .filter(Boolean)
        ),
      ].slice(0, 12)
    : [];

  return {
    id: cleanString(
      raw.id,
      `${slugify(providerName)}-${slugify(name)}-${lat.toFixed(4)}-${lng.toFixed(
        4
      )}`
    ),
    provider: providerName,
    name,
    lat,
    lng,
    stars,
    pricePerNight: normalizePrice(raw.pricePerNight ?? raw.price),
    currency: CURRENCY,
    rating,
    amenities,
    kind: cleanString(raw.kind ?? raw.tourism ?? raw.type, 'hotel'),
    website: cleanString(raw.website),
    phone: cleanString(raw.phone),
    address: cleanString(raw.address),
    deepLink: cleanString(raw.deepLink ?? raw.url ?? raw.link),
    source: normalizeSource(raw.source),
    handoff: Boolean(raw.handoff),
    prefilled: Boolean(raw.prefilled),
    affiliate: Boolean(raw.affiliate),
    label: cleanString(raw.label),

    // Provenance: OSM gives us a real place but never a real price.
    placeSource: cleanString(raw.placeSource),
    priceBasis: cleanString(raw.priceBasis),
    distanceKm: finiteNumber(raw.distanceKm),
  };
}

/** Normalize a batch, dropping entries that could not be rescued. */
export function normalizeOffers(list, context) {
  if (!Array.isArray(list)) return [];
  return list.map((raw) => normalizeOffer(raw, context)).filter(Boolean);
}

export function normalizeHotelOffers(list, context) {
  if (!Array.isArray(list)) return [];
  return list.map((raw) => normalizeHotelOffer(raw, context)).filter(Boolean);
}
