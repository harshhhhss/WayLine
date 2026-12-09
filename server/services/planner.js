/**
 * Trip assembly: one or many cities into a single itinerary.
 *
 * Each city goes through the original pipeline unchanged - Gemini suggests
 * candidates, places.js sanitizes them, optimizer.js schedules them - and this
 * module stitches the results together:
 *
 *   - day numbers are renumbered to run continuously across the whole trip;
 *   - calendar dates are attached when a start date is given;
 *   - a travel leg is inserted between consecutive cities.
 *
 * Cities are planned concurrently and *independently*: one city failing to
 * produce usable places does not abandon the others, it just comes back with an
 * `error` and an empty itinerary. The caller only fails outright when nothing
 * could be planned at all.
 *
 * The only I/O here is the LLM call, which is injected, so the stitching logic
 * is unit-testable on its own.
 */

import { stopsPerDay } from './gemini.js';
/*
 * Suggestions come through the LLM boundary rather than straight from
 * gemini.js, so the vendor is an env switch and every call gets the same
 * hard timeout. Identical signature, so this is a drop-in change: with
 * LLM_PROVIDER=gemini (the default) the behaviour is exactly as before.
 */
import { suggestPlaces } from './llm/index.js';
import { sanitizePlaces } from './places.js';
import { optimizeItinerary } from './optimizer.js';
import { buildIntercityLegs } from './intercity.js';
import { addDays, isDateString } from './providers/time.js';
import { geocodePlaces, summarizeGeocoding } from './geocode.js';

/** Extra candidates so the sanitizer has slack to drop entries. */
const CANDIDATE_BUFFER = 3;

/**
 * A travel leg occupies the morning of the next city's first day rather than a
 * calendar day of its own - take the morning train, sightsee in the afternoon.
 * Allocating a whole day would silently inflate every multi-city trip.
 */

/**
 * Plan one city.
 *
 * @param {object} city {name, days}
 * @param {object} shared {budget, pace, interests}
 * @param {Function} suggest  injected LLM call, for testability
 */
async function planCity(city, shared, suggest, verify, onStage) {
  const perDay = stopsPerDay(shared.pace);
  const count = city.days * perDay + CANDIDATE_BUFFER;

  onStage('suggesting', { city: city.name });

  const raw = await suggest({
    destination: city.name,
    days: city.days,
    budget: shared.budget,
    pace: shared.pace,
    interests: shared.interests,
    count,
  });

  const { places, stats } = sanitizePlaces(raw, { budget: shared.budget });

  if (!places.length) {
    return {
      name: city.name,
      days: city.days,
      anchor: null,
      itinerary: { days: [], unscheduled: [] },
      stats,
      geoStats: summarizeGeocoding([]),
      error: `No usable places came back for "${city.name}".`,
    };
  }

  // Verify every place against the gazetteer before scheduling anything.
  //
  // The anchor resolution happens inside `verify` so that the whole geocoding
  // step is behind ONE injectable seam - otherwise a test that stubs the
  // verifier still reaches the network for the destination lookup, which is
  // exactly what made the suite hang.
  onStage('verifying', { city: city.name, total: places.length });

  const verified = await verify(places, {
    destination: city.name,
    fallbackAnchor: stats.anchor,
  });

  onStage('scheduling', { city: city.name, verified: verified.stats.verified });

  return {
    name: city.name,
    days: city.days,
    // Prefer the real gazetteer anchor over the median of model guesses.
    anchor: verified.anchor ?? stats.anchor,
    // Scheduling runs on corrected coordinates, so a place the model put in
    // the wrong place is clustered where it actually is.
    itinerary: optimizeItinerary(verified.places, city.days),
    stats,
    geoStats: verified.stats,
    error: null,
  };
}

/** Sum a day's activity costs and stop count. */
function summarize(days) {
  const round = (n) => Math.round(n * 100) / 100;
  return {
    totalStops: days.reduce(
      (n, day) => n + day.stops.filter((s) => s.type === 'stop').length,
      0
    ),
    totalCost: round(days.reduce((n, day) => n + (day.totalCost ?? 0), 0)),
    totalDistanceKm: round(
      days.reduce((n, day) => n + (day.distanceKm ?? 0), 0)
    ),
    totalTravelMin: days.reduce((n, day) => n + (day.totalTravelMin ?? 0), 0),
  };
}

/**
 * Plan a whole trip.
 *
 * @param {object} request
 * @param {Array<{name: string, days: number}>} request.cities
 * @param {string} request.budget
 * @param {string} request.pace
 * @param {string[]} request.interests
 * @param {string} [request.startDate] "YYYY-MM-DD"
 * @param {number} [request.travellers]
 * @param {object} [options] {suggest} injectable LLM call
 */
export async function planTrip(
  { cities, budget, pace, interests, startDate = '', travellers = 1 },
  { suggest = suggestPlaces, verify = geocodePlaces, onStage = () => {} } = {}
) {
  const shared = { budget, pace, interests };

  // Concurrent, isolated: one city's failure must not lose the others.
  const settled = await Promise.allSettled(
    cities.map((city) => planCity(city, shared, suggest, verify, onStage))
  );

  const planned = settled.map((entry, index) =>
    entry.status === 'fulfilled'
      ? entry.value
      : {
          name: cities[index].name,
          days: cities[index].days,
          anchor: null,
          itinerary: { days: [], unscheduled: [] },
          stats: null,
          geoStats: summarizeGeocoding([]),
          // A rejection here is a Gemini/network error, not bad model output.
          error: String(entry.reason?.message ?? entry.reason),
          // Keep the original so its HTTP status is not lost below.
          cause: entry.reason,
        }
  );

  if (planned.every((city) => city.error)) {
    // Some failures are not per-city at all: a missing API key, a rate limit or
    // an upstream timeout would have failed every city for the same global
    // reason. Rethrowing the original preserves its status (503/429/504)
    // instead of flattening everything into a generic 502.
    const causes = planned.map((city) => city.cause).filter(Boolean);
    const statuses = new Set(
      causes.map((cause) => cause?.status).filter(Boolean)
    );

    if (causes.length === planned.length && statuses.size === 1) {
      throw causes[0];
    }

    const error = new Error(
      planned.length === 1
        ? planned[0].error
        : 'None of the requested cities could be planned.'
    );
    error.cityErrors = planned.map((c) => ({ city: c.name, error: c.error }));
    error.status = 502;
    throw error;
  }

  /* ------------------- renumber days and attach dates ------------------ */

  const useDates = isDateString(startDate);
  const allDays = [];
  const allUnscheduled = [];
  let dayOffset = 0;

  const cityBlocks = planned.map((city, cityIndex) => {
    const days = city.itinerary.days.map((day, i) => {
      const globalDay = dayOffset + i + 1;
      return {
        ...day,
        day: globalDay,
        cityIndex,
        city: city.name,
        date: useDates ? addDays(startDate, globalDay - 1) : null,
      };
    });

    allDays.push(...days);
    allUnscheduled.push(
      ...city.itinerary.unscheduled.map((place) => ({
        ...place,
        cityIndex,
        city: city.name,
      }))
    );

    const block = {
      index: cityIndex,
      name: city.name,
      days: city.days,
      anchor: city.anchor,
      firstDay: dayOffset + 1,
      lastDay: dayOffset + city.days,
      startDate: useDates ? addDays(startDate, dayOffset) : null,
      endDate: useDates ? addDays(startDate, dayOffset + city.days - 1) : null,
      summary: summarize(days),
      stats: city.stats,
      geoStats: city.geoStats,
      error: city.error,
    };

    dayOffset += city.days;
    return block;
  });

  /* --------------------------- travel legs ---------------------------- */

  const anchored = cityBlocks.map((block) => ({
    name: block.name,
    lat: block.anchor?.lat,
    lng: block.anchor?.lng,
  }));

  const travelLegs = buildIntercityLegs(anchored, {
    passengers: travellers,
  }).map((leg) => {
    const to = cityBlocks[leg.toIndex];
    return {
      ...leg,
      // Sits between the two cities, on the next city's first day.
      afterDay: cityBlocks[leg.fromIndex].lastDay,
      date: to.startDate,
    };
  });

  // One trip-wide tally, so the UI can state plainly how much of the
  // itinerary is actually backed by the gazetteer.
  const geoTotals = cityBlocks.reduce(
    (totals, city) => {
      for (const key of ['total', 'confirmed', 'corrected', 'unconfirmed', 'unchecked', 'verified']) {
        totals[key] += city.geoStats?.[key] ?? 0;
      }
      return totals;
    },
    { total: 0, confirmed: 0, corrected: 0, unconfirmed: 0, unchecked: 0, verified: 0 }
  );

  return {
    cities: cityBlocks,
    geoStats: geoTotals,
    itinerary: { days: allDays, unscheduled: allUnscheduled },
    travelLegs,
    summary: summarize(allDays),
    totalDays: dayOffset,
    startDate: useDates ? startDate : null,
    endDate: useDates ? addDays(startDate, dayOffset - 1) : null,
  };
}

export default { planTrip };
