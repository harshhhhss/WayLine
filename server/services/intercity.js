/**
 * Which way to travel between two cities.
 *
 * Deliberately dumb and deliberately honest: this is straight-line distance
 * and arithmetic, nothing else. No I/O, no LLM, no live timetable. Every number
 * it produces is an estimate and is labelled as one.
 *
 * Why straight-line? Because we have city coordinates (the median of each
 * city's sanitized places) and nothing else. A road-distance API would be
 * better and costs money; a guessed detour factor would be false precision. So
 * we apply a modest routing factor per mode and say plainly that it is an
 * estimate.
 *
 * No I/O - safe to unit test.
 */

import { haversineKm } from '../utils/geo.js';
import { SOURCE_ESTIMATE } from './providers/types.js';

/**
 * Mode characteristics for India-domestic travel.
 *
 * `routingFactor` turns straight-line km into plausible travel km (roads bend;
 * flights do not). `overheadMin` is everything that is not moving: reaching the
 * station or airport, security, boarding, and getting out at the other end.
 * `ratePerKm` is a coarse INR fare band per person.
 */
export const MODE_MODELS = {
  bus: {
    label: 'Bus',
    routingFactor: 1.3,
    speedKmh: 45,
    overheadMin: 40,
    ratePerKm: 1.1,
    minFare: 150,
  },
  train: {
    label: 'Train',
    routingFactor: 1.2,
    speedKmh: 60,
    overheadMin: 60,
    ratePerKm: 1.0,
    minFare: 180,
  },
  flight: {
    label: 'Flight',
    routingFactor: 1.05,
    speedKmh: 700,
    // Airport transfer both ends, check-in, security, boarding, baggage.
    overheadMin: 210,
    ratePerKm: 4.5,
    minFare: 2200,
  },
};

/** Distance bands, in straight-line km, and what we suggest in each. */
const BANDS = [
  {
    maxKm: 150,
    recommend: 'bus',
    alternatives: ['train'],
    reason:
      'Short hop - a bus usually beats a train door-to-door once you count ' +
      'getting to the station.',
  },
  {
    maxKm: 500,
    recommend: 'train',
    alternatives: ['bus'],
    reason:
      'Classic train distance - comfortable, frequent, and faster than a bus ' +
      'over this range.',
  },
  {
    maxKm: 1200,
    recommend: 'train',
    alternatives: ['flight', 'bus'],
    reason:
      'An overnight train saves a hotel night; a flight saves most of a day. ' +
      'Both are reasonable here.',
  },
  {
    maxKm: Infinity,
    recommend: 'flight',
    alternatives: ['train'],
    reason:
      'Too far to spend on the ground - a flight wins even after airport time.',
  },
];

/** Estimate one mode's journey for a straight-line distance. */
export function estimateMode(mode, straightLineKm, passengers = 1) {
  const model = MODE_MODELS[mode];
  if (!model || !Number.isFinite(straightLineKm) || straightLineKm < 0) {
    return null;
  }

  const travelKm = straightLineKm * model.routingFactor;
  const durationMin =
    Math.round(((travelKm / model.speedKmh) * 60 + model.overheadMin) / 5) * 5;

  const perHead = Math.max(
    model.minFare,
    Math.round((travelKm * model.ratePerKm) / 10) * 10
  );

  const heads = Math.max(1, Math.floor(passengers) || 1);

  return {
    mode,
    label: model.label,
    distanceKm: Math.round(travelKm),
    durationMin,
    pricePerPersonINR: perHead,
    totalPriceINR: perHead * heads,
    currency: 'INR',
    // Nothing here came from a timetable or a fare API.
    source: SOURCE_ESTIMATE,
    priceBasis: 'distance-based estimate, not a quote',
  };
}

/**
 * Recommend how to get from one city to the next.
 *
 * @param {object} from {name, lat, lng}
 * @param {object} to   {name, lat, lng}
 * @param {object} [options] {passengers}
 * @returns {object|null} null when either city has no usable coordinates
 */
export function recommendIntercity(from, to, { passengers = 1 } = {}) {
  const usable = (c) =>
    c && Number.isFinite(c.lat) && Number.isFinite(c.lng);
  if (!usable(from) || !usable(to)) return null;

  const straightLineKm = haversineKm(from, to);
  const band = BANDS.find((b) => straightLineKm <= b.maxKm);

  const modes = [band.recommend, ...band.alternatives];
  const options = modes
    .map((mode) => estimateMode(mode, straightLineKm, passengers))
    .filter(Boolean);

  return {
    from: from.name ?? '',
    to: to.name ?? '',
    straightLineKm: Math.round(straightLineKm),
    recommended: band.recommend,
    reason: band.reason,
    options,
    source: SOURCE_ESTIMATE,
    disclaimer:
      'Distances are straight-line; times and fares are estimates. ' +
      'Confirm on the provider site before you rely on them.',
  };
}

/**
 * Build the travel legs for an ordered list of cities.
 * One leg sits between each consecutive pair.
 *
 * @param {Array<{name: string, lat: number, lng: number, days: number}>} cities
 * @returns {Array<object>} one recommendation per gap, `cities.length - 1` long
 */
export function buildIntercityLegs(cities, { passengers = 1 } = {}) {
  if (!Array.isArray(cities) || cities.length < 2) return [];

  const legs = [];
  for (let i = 1; i < cities.length; i += 1) {
    const leg = recommendIntercity(cities[i - 1], cities[i], { passengers });
    if (leg) legs.push({ ...leg, fromIndex: i - 1, toIndex: i });
  }
  return legs;
}

export default { recommendIntercity, buildIntercityLegs, estimateMode };
