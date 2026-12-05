/**
 * Where to stay: picking the hotel that costs you the least walking.
 *
 * The "best base" is the candidate hotel with the lowest total round-trip
 * distance to the stops it has to serve - for one day, that day's stops; for
 * the whole trip, every stop in the city. Straight-line distance, because that
 * is what we have, and because the *ranking* it produces is what matters, not
 * the absolute kilometres.
 *
 * Pure functions, no I/O - safe to unit test.
 */

import { haversineKm, centroid } from '../utils/geo.js';
import { finiteNumber } from './providers/types.js';

/** A hotel 25km out of town is not a base, whatever its score. */
export const MAX_BASE_DISTANCE_KM = 25;

/** Only the stops - lunch blocks have no coordinates. */
export function stopsOf(day) {
  return (day?.stops ?? []).filter(
    (item) =>
      item.type === 'stop' &&
      Number.isFinite(item.lat) &&
      Number.isFinite(item.lng)
  );
}

/** Every mappable stop across every day. */
export function allStops(days) {
  return (Array.isArray(days) ? days : []).flatMap(stopsOf);
}

/**
 * Total there-and-back distance from a hotel to each stop.
 *
 * This is intentionally *not* the touring route: the route between stops is
 * the optimizer's job and is the same whichever hotel you pick. What changes
 * with the hotel is the daily commute in and out, so that is what we score.
 */
export function commuteKm(hotel, stops) {
  if (!stops.length) return 0;
  return stops.reduce((total, stop) => total + haversineKm(hotel, stop) * 2, 0);
}

/**
 * Score every hotel against a set of stops and return them best-first.
 *
 * @param {Array<object>} hotels
 * @param {Array<object>} stops
 * @returns {Array<object>} hotels with {commuteKm, avgKm, farthestKm} added
 */
export function rankBases(hotels, stops) {
  const list = Array.isArray(hotels) ? hotels : [];
  if (!list.length) return [];

  const anchor = stops.length ? centroid(stops) : null;

  return list
    .map((hotel) => {
      const distances = stops.map((stop) => haversineKm(hotel, stop));
      return {
        ...hotel,
        commuteKm: Math.round(commuteKm(hotel, stops) * 10) / 10,
        avgKm: distances.length
          ? Math.round((distances.reduce((a, b) => a + b, 0) / distances.length) * 10) / 10
          : 0,
        farthestKm: distances.length
          ? Math.round(Math.max(...distances) * 10) / 10
          : 0,
        centroidKm: anchor
          ? Math.round(haversineKm(anchor, hotel) * 10) / 10
          : null,
      };
    })
    .filter((hotel) =>
      // Drop hotels so far out that "best base" would be absurd. With no
      // stops to measure against, nothing is absurd, so keep everything.
      stops.length ? hotel.avgKm <= MAX_BASE_DISTANCE_KM : true
    )
    .sort(
      (a, b) =>
        a.commuteKm - b.commuteKm ||
        a.farthestKm - b.farthestKm ||
        String(a.id).localeCompare(String(b.id))
    );
}

/**
 * The single best base for a set of stops, with the reason to show the user.
 *
 * @returns {object|null} the hotel plus {reasonText}, or null
 */
export function bestBase(hotels, stops) {
  const ranked = rankBases(hotels, stops);
  if (!ranked.length) return null;

  const winner = ranked[0];
  const runnerUp = ranked[1];

  let reasonText = stops.length
    ? `Closest to the ${stops.length} stop${
        stops.length === 1 ? '' : 's'
      } it serves - ${winner.avgKm} km away on average.`
    : 'The only candidate we could score.';

  if (runnerUp && runnerUp.commuteKm > winner.commuteKm) {
    const saved = Math.round((runnerUp.commuteKm - winner.commuteKm) * 10) / 10;
    if (saved >= 0.5) {
      reasonText += ` That is ${saved} km less travelling than the next best.`;
    }
  }

  return { ...winner, reasonText };
}

/**
 * Best base per day plus one for the whole trip.
 *
 * @param {Array<object>} hotels
 * @param {Array<object>} days   itinerary days
 * @returns {{trip: object|null, byDay: Array<{day: number, base: object|null}>}}
 */
export function pickBases(hotels, days) {
  const dayList = Array.isArray(days) ? days : [];

  return {
    trip: bestBase(hotels, allStops(dayList)),
    byDay: dayList.map((day) => ({
      day: day.day,
      base: bestBase(hotels, stopsOf(day)),
    })),
  };
}

/* ------------------------------------------------------------------ *
 * Filtering for the list view
 * ------------------------------------------------------------------ */

/** Which nightly-rate band a price falls in. */
export function budgetTierOf(pricePerNight) {
  if (!Number.isFinite(pricePerNight)) return null;
  if (pricePerNight < 2000) return 'low';
  if (pricePerNight < 7000) return 'medium';
  return 'high';
}

/**
 * @param {Array<object>} hotels
 * @param {object} filters {minStars, tiers[], maxPrice, kinds[]}
 */
export function filterHotels(hotels, filters = {}) {
  const list = Array.isArray(hotels) ? hotels : [];
  const { minStars, tiers, maxPrice, kinds } = filters;

  const tierSet = Array.isArray(tiers) && tiers.length ? new Set(tiers) : null;
  const kindSet = Array.isArray(kinds) && kinds.length ? new Set(kinds) : null;
  // finiteNumber, not Number(): Number(null) is 0, which would make "no cap"
  // behave as a zero cap and hide every priced stay.
  const cap = finiteNumber(maxPrice);
  const stars = finiteNumber(minStars);

  return list.filter((hotel) => {
    // OSM often has no star rating at all; a minStars filter must not delete
    // every unrated place, so unrated hotels survive.
    if (stars !== null && Number.isFinite(hotel.stars) && hotel.stars < stars) {
      return false;
    }
    if (kindSet && !kindSet.has(hotel.kind)) return false;
    if (
      cap !== null &&
      Number.isFinite(hotel.pricePerNight) &&
      hotel.pricePerNight > cap
    ) {
      return false;
    }
    if (tierSet) {
      const tier = budgetTierOf(hotel.pricePerNight);
      if (tier && !tierSet.has(tier)) return false;
    }
    return true;
  });
}

export const HOTEL_SORTS = ['best', 'cheapest', 'stars', 'closest'];

export function sortHotels(hotels, sort = 'best') {
  const list = Array.isArray(hotels) ? [...hotels] : [];
  const missingLast = (value) => (Number.isFinite(value) ? value : Infinity);

  if (sort === 'cheapest') {
    return list.sort(
      (a, b) =>
        missingLast(a.pricePerNight) - missingLast(b.pricePerNight) ||
        String(a.id).localeCompare(String(b.id))
    );
  }
  if (sort === 'stars') {
    return list.sort(
      (a, b) =>
        (Number.isFinite(b.stars) ? b.stars : -1) -
          (Number.isFinite(a.stars) ? a.stars : -1) ||
        String(a.id).localeCompare(String(b.id))
    );
  }
  if (sort === 'closest') {
    return list.sort(
      (a, b) =>
        missingLast(a.commuteKm ?? a.distanceKm) -
          missingLast(b.commuteKm ?? b.distanceKm) ||
        String(a.id).localeCompare(String(b.id))
    );
  }

  // "best": already commute-ranked by rankBases; keep that order.
  return list;
}

export default { pickBases, bestBase, rankBases, filterHotels, sortHotels };
