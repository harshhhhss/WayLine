/**
 * Mock transport provider - the zero-key fallback.
 *
 * THIS DATA IS NOT REAL. Every offer carries source:'mock' and the UI badges it
 * as "Sample data". It exists so the whole Getting-there flow - sorting,
 * filtering, comparing, the cost summary - can be built, demoed and tested
 * without a single API key or partner contract.
 *
 * Operator and service names are deliberately fictional ("Sample Rail Co.",
 * service numbers in an unused 9xxxx block) so a screenshot of sample data can
 * never be mistaken for a real timetable.
 */

import { buildDeepLink } from '../deeplinks.js';
import { makeRng, rngInt, rngPick, roundTo } from '../seed.js';
import { addMinutes, combineDateTime } from '../time.js';
import { SOURCE_MOCK } from '../types.js';

export const PROVIDER_NAME = 'mock';

/** Per-mode shape of the fake timetable. */
const MODE_PROFILE = {
  train: {
    linkKey: 'irctc',
    operators: ['Sample Rail Co.'],
    /** Average door-to-door speed, km/h, used to fake a duration. */
    speedKmh: 55,
    classes: [
      { name: 'Sleeper (SL)', ratePerKm: 0.5, min: 180 },
      { name: 'AC 3-Tier (3A)', ratePerKm: 1.3, min: 480 },
      { name: 'AC 2-Tier (2A)', ratePerKm: 1.9, min: 700 },
      { name: 'AC Chair Car (CC)', ratePerKm: 1.1, min: 400 },
    ],
    departHours: [6, 8, 11, 15, 17, 22, 23],
    namer: (rng) => `Sample Express ${rngInt(rng, 90100, 90999)}`,
  },
  bus: {
    linkKey: 'redbus',
    operators: [
      'Sample Coach Lines',
      'Sample Travels',
      'Sample Intercity',
    ],
    speedKmh: 42,
    classes: [
      { name: 'Non-AC Seater', ratePerKm: 0.7, min: 150 },
      { name: 'AC Seater', ratePerKm: 1.1, min: 300 },
      { name: 'AC Sleeper', ratePerKm: 1.6, min: 500 },
    ],
    departHours: [7, 9, 14, 20, 21, 22, 23],
    namer: (rng) => `Sample Coach ${rngInt(rng, 400, 899)}`,
  },
  flight: {
    linkKey: 'mmtflights',
    operators: ['Sample Air'],
    speedKmh: 700,
    classes: [{ name: 'Economy', ratePerKm: 4.5, min: 2200 }],
    departHours: [6, 9, 13, 18, 21],
    namer: (rng) => `SMP ${rngInt(rng, 2100, 2999)}`,
  },
};

/**
 * Without coordinates we cannot know how far apart two cities are, so the mock
 * invents a stable distance from the route name. The registry passes a real
 * `distanceKm` when it has one, and then this is not used.
 */
function fakeDistanceKm(rng) {
  return rngInt(rng, 120, 1100);
}

/** Airport/station transfer and boarding overhead, by mode. */
const OVERHEAD_MIN = { train: 20, bus: 15, flight: 150 };

/**
 * @param {object} query {mode, from, to, date, passengers, distanceKm?}
 * @returns {Promise<Array<object>>} raw offers for the registry to normalize
 */
export async function search(query = {}) {
  const {
    mode = 'train',
    from = '',
    to = '',
    date = '',
    passengers = 1,
    distanceKm = null,
  } = query;

  const profile = MODE_PROFILE[mode];
  if (!profile) return [];
  if (!from || !to || !date) return [];

  // Seed from the query, so the same search always yields the same timetable.
  const rng = makeRng(
    `${mode}|${String(from).toLowerCase()}|${String(to).toLowerCase()}|${date}`
  );

  const km = Number.isFinite(distanceKm) && distanceKm > 0
    ? distanceKm
    : fakeDistanceKm(rng);

  const serviceCount = rngInt(rng, 3, Math.min(6, profile.departHours.length));
  const hours = [...profile.departHours];
  const offers = [];

  for (let i = 0; i < serviceCount; i += 1) {
    const hour = hours.splice(rngInt(rng, 0, hours.length - 1), 1)[0];
    const departTime = combineDateTime(date, `${hour}:${rngInt(rng, 0, 5) * 10}`);
    if (!departTime) continue;

    const travelMin =
      Math.round((km / profile.speedKmh) * 60) +
      OVERHEAD_MIN[mode] +
      rngInt(rng, 0, 45);

    const arriveTime = addMinutes(departTime, travelMin);
    const klass = rngPick(rng, profile.classes);
    const operator = rngPick(rng, profile.operators);
    const name = profile.namer(rng);

    const perHead = roundTo(
      Math.max(klass.min, km * klass.ratePerKm) * (0.92 + rng() * 0.22),
      10
    );

    const link = buildDeepLink(profile.linkKey, { from, to, date });

    offers.push({
      id: `mock-${mode}-${date}-${hour}-${name.replace(/\s+/g, '')}`,
      provider: PROVIDER_NAME,
      mode,
      operator,
      name,
      departTime,
      arriveTime,
      durationMin: travelMin,
      // Price is per passenger, matching how every provider quotes.
      priceINR: perHead,
      seatsLeft: rngInt(rng, 0, 1) ? rngInt(rng, 2, 86) : null,
      class: klass.name,
      deepLink: link?.url ?? '',
      source: SOURCE_MOCK,
      passengers: Math.max(1, Number(passengers) || 1),
    });
  }

  // Chronological, so the default view reads like a timetable.
  return offers.sort((a, b) => a.departTime.localeCompare(b.departTime));
}

export const provider = {
  name: PROVIDER_NAME,
  vertical: 'transport',
  search,
};

export default provider;
