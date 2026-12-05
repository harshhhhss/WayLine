/**
 * Mock hotel provider - the zero-key fallback.
 *
 * THIS DATA IS NOT REAL. Names are fictional ("Sample Grand Residency") and
 * every offer carries source:'mock', badged "Sample data" in the UI. Hotels are
 * scattered deterministically around the requested point so the map, the
 * best-base picker and the compare drawer all have something to chew on
 * without any API key.
 */

import { buildDeepLink } from '../deeplinks.js';
import { makeRng, rngInt, rngPick, roundTo } from '../seed.js';
import { SOURCE_MOCK } from '../types.js';

export const PROVIDER_NAME = 'mock';

/** Nightly rate bands per budget tier, in INR. */
const RATE_BY_BUDGET = {
  low: { min: 700, max: 2200, stars: [1, 3] },
  medium: { min: 2200, max: 6500, stars: [3, 4] },
  high: { min: 6500, max: 22000, stars: [4, 5] },
};

const PREFIXES = [
  'Sample Grand',
  'Sample Palace',
  'Sample Heritage',
  'Sample Riverside',
  'Sample Central',
  'Sample Garden',
  'Sample Crown',
  'Sample Horizon',
];

const SUFFIXES = ['Residency', 'Hotel', 'Inn', 'Suites', 'Lodge', 'House'];

const AMENITY_POOL = [
  'Free WiFi',
  'Breakfast included',
  'Air conditioning',
  'Airport shuttle',
  'Rooftop restaurant',
  'Swimming pool',
  '24h front desk',
  'Paid parking',
  'Laundry service',
  'Fitness centre',
];

/** Degrees of latitude per km - good enough for scattering sample pins. */
const KM_PER_DEG_LAT = 110.574;

/**
 * @param {object} query {lat, lng, checkIn, checkOut, guests, rooms, budget}
 * @returns {Promise<Array<object>>} raw hotel offers for the registry
 */
export async function search(query = {}) {
  const {
    lat,
    lng,
    checkIn = '',
    checkOut = '',
    guests = 2,
    rooms = 1,
    budget = 'medium',
    radiusKm = 4,
    limit = 12,
  } = query;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];

  const band = RATE_BY_BUDGET[budget] ?? RATE_BY_BUDGET.medium;

  // Seed on the rounded location + dates: the same area always gets the same
  // sample hotels, so switching days back and forth does not reshuffle them.
  const rng = makeRng(
    `${lat.toFixed(3)}|${lng.toFixed(3)}|${checkIn}|${checkOut}|${budget}`
  );

  const count = Math.min(limit, rngInt(rng, 6, 10));
  const offers = [];
  const usedNames = new Set();

  for (let i = 0; i < count; i += 1) {
    let name = `${rngPick(rng, PREFIXES)} ${rngPick(rng, SUFFIXES)}`;
    if (usedNames.has(name)) name = `${name} ${i + 1}`;
    usedNames.add(name);

    // Scatter within `radiusKm`, biased toward the centre (sqrt of uniform).
    const distanceKm = Math.sqrt(rng()) * radiusKm;
    const bearing = rng() * Math.PI * 2;
    const dLat = (distanceKm * Math.cos(bearing)) / KM_PER_DEG_LAT;
    const dLng =
      (distanceKm * Math.sin(bearing)) /
      (KM_PER_DEG_LAT * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));

    const stars = rngInt(rng, band.stars[0], band.stars[1]);
    const amenityCount = rngInt(rng, 2, 5);
    const amenities = [];
    const pool = [...AMENITY_POOL];
    for (let a = 0; a < amenityCount && pool.length; a += 1) {
      amenities.push(pool.splice(rngInt(rng, 0, pool.length - 1), 1)[0]);
    }

    const hotelLat = lat + dLat;
    const hotelLng = lng + dLng;

    const link = buildDeepLink('booking', {
      query: name,
      city: name,
      checkIn,
      checkOut,
      guests,
      rooms,
    });

    offers.push({
      id: `mock-hotel-${hotelLat.toFixed(4)}-${hotelLng.toFixed(4)}`,
      provider: PROVIDER_NAME,
      name,
      lat: hotelLat,
      lng: hotelLng,
      stars,
      pricePerNight: roundTo(rngInt(rng, band.min, band.max), 50),
      rating: Math.round((6.4 + rng() * 3.3) * 10) / 10,
      amenities,
      kind: rng() > 0.85 ? 'guest_house' : 'hotel',
      deepLink: link?.url ?? '',
      source: SOURCE_MOCK,
    });
  }

  return offers;
}

export const provider = {
  name: PROVIDER_NAME,
  vertical: 'hotel',
  search,
};

export default provider;
