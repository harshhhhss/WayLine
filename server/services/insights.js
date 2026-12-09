/**
 * Analysis of a finished itinerary.
 *
 * WHAT THIS MODULE IS ALLOWED TO DO
 * Read a scheduled plan and describe it. It never reorders anything that
 * ships, never calls a model and never calls the network. Every number it
 * returns is derived from the same `haversineKm` / `travelMinutes` pair the
 * optimizer itself uses, with the same speed and buffer constants imported
 * from it rather than copied - if the optimizer's assumptions ever change,
 * these explanations change with them instead of quietly disagreeing.
 *
 * WHY THAT MATTERS MORE THAN USUAL HERE
 * Two of these functions produce claims a user will read as fact: "this
 * order saves you 47 minutes" and "stay near Gion". A travel app that
 * invents either of those is doing the exact thing Wayline exists to argue
 * against. So:
 *
 *   - "minutes saved" is measured against ONE honest baseline: the same
 *     stops, same day, visited in the order the model originally listed
 *     them. Not a random order, not a worst case. If the suggestion order
 *     is unavailable the function says so and returns null rather than
 *     reaching for a baseline that flatters the result.
 *
 *   - the recommended base is a real stop's coordinates, chosen because it
 *     minimises total travel - never a synthesised "centre of the city"
 *     point that resolves to a car park.
 */

import { haversineKm, travelMinutes } from '../utils/geo.js';
import { TRAVEL_SPEED_KMH, TRAVEL_BUFFER_MIN } from './optimizer.js';

/* ------------------------------------------------------------------ *
 * Shared helpers
 * ------------------------------------------------------------------ */

/** Only real stops. Lunch blocks and travel rows have no coordinates. */
function realStops(day) {
  const stops = Array.isArray(day?.stops) ? day.stops : [];
  return stops.filter(
    (stop) =>
      stop &&
      stop.type === 'stop' &&
      Number.isFinite(stop.lat) &&
      Number.isFinite(stop.lng)
  );
}

function pathKm(stops) {
  let km = 0;
  for (let i = 1; i < stops.length; i += 1) {
    km += haversineKm(stops[i - 1], stops[i]);
  }
  return km;
}

function pathMin(stops) {
  let min = 0;
  for (let i = 1; i < stops.length; i += 1) {
    min += travelMinutes(
      stops[i - 1],
      stops[i],
      TRAVEL_SPEED_KMH,
      TRAVEL_BUFFER_MIN
    );
  }
  return min;
}

const round1 = (n) => Math.round(n * 10) / 10;

/* ================================================================== *
 * 1. Why this order
 * ================================================================== */

/**
 * What the reordering actually bought, for one day.
 *
 * Returns null when there is nothing honest to say - fewer than three
 * stops (with two, every order is the same route), or no suggestion order
 * recorded.
 *
 * @param {object} day a scheduled day
 * @returns {{
 *   stops: number,
 *   optimized: {km: number, min: number},
 *   suggested: {km: number, min: number},
 *   savedKm: number, savedMin: number,
 *   improved: boolean,
 *   sequence: Array<{name: string, from: number, to: number}>
 * } | null}
 */
export function whyThisOrder(day) {
  const stops = realStops(day);

  // With two stops A-B and B-A are the same distance; there is no decision
  // to explain and claiming a saving would be dishonest.
  if (stops.length < 3) return null;

  const indexed = stops.filter((stop) => Number.isInteger(stop.suggestedIndex));
  if (indexed.length !== stops.length) return null;

  const asSuggested = [...stops].sort(
    (a, b) => a.suggestedIndex - b.suggestedIndex
  );

  const optimized = { km: pathKm(stops), min: pathMin(stops) };
  const suggested = { km: pathKm(asSuggested), min: pathMin(asSuggested) };

  /*
   * The per-stop moves, for the UI to show which ones actually shifted.
   * `from` and `to` are 1-based positions within the day, because that is
   * what a reader sees on screen.
   */
  const sequence = stops.map((stop, position) => ({
    name: stop.name,
    from: asSuggested.findIndex((s) => s === stop) + 1,
    to: position + 1,
  }));

  return {
    stops: stops.length,
    optimized: { km: round1(optimized.km), min: Math.round(optimized.min) },
    suggested: { km: round1(suggested.km), min: Math.round(suggested.min) },
    savedKm: round1(suggested.km - optimized.km),
    savedMin: Math.round(suggested.min - optimized.min),
    /*
     * The optimizer minimises distance, so it should never lose - but a
     * day that was already in a good order legitimately saves nothing, and
     * the UI must be able to say "already the shortest route" rather than
     * print "saved 0 minutes", which reads as a bug.
     */
    improved: suggested.km - optimized.km > 0.05,
    sequence,
  };
}

/** Every day's explanation, plus a trip-level total. */
export function explainItinerary(itinerary) {
  const days = Array.isArray(itinerary?.days) ? itinerary.days : [];

  const perDay = days.map((day) => ({
    day: day.day,
    explanation: whyThisOrder(day),
  }));

  const explained = perDay.filter((entry) => entry.explanation);

  return {
    days: perDay,
    total: {
      savedKm: round1(
        explained.reduce((sum, e) => sum + e.explanation.savedKm, 0)
      ),
      savedMin: explained.reduce((sum, e) => sum + e.explanation.savedMin, 0),
      daysImproved: explained.filter((e) => e.explanation.improved).length,
      daysExplained: explained.length,
    },
  };
}

/* ================================================================== *
 * 2. Rain plan
 * ================================================================== */

/**
 * Categories and OSM kinds that are under a roof.
 *
 * Matched against the stop's category and its verified OSM kind, lowercased
 * and substring-matched, because both fields are free-ish text.
 */
const INDOOR_HINTS = [
  'museum',
  'gallery',
  'aquarium',
  'art',
  'palace',
  'castle',
  'temple',
  'shrine',
  'church',
  'cathedral',
  'mosque',
  'synagogue',
  'place_of_worship',
  'theatre',
  'theater',
  'cinema',
  'restaurant',
  'cafe',
  'bar',
  'food',
  'market',
  'marketplace',
  'mall',
  'shopping',
  'library',
  'spa',
  'baths',
  'onsen',
  'mine',
  'cave',
];

const OUTDOOR_HINTS = [
  'park',
  'garden',
  'beach',
  'nature',
  'viewpoint',
  'hike',
  'hiking',
  'trail',
  'mountain',
  'lake',
  'river',
  'waterfall',
  'bridge',
  'square',
  'walk',
  'grove',
  'forest',
  'island',
  'bamboo',
  'zoo',
  'boat',
  'cruise',
];

/**
 * Indoor, outdoor, or unknown.
 *
 * Three states rather than two, deliberately. A stop we cannot classify is
 * reported as `unknown` and left exactly where it is, because moving
 * someone's afternoon on a guess is worse than admitting the guess.
 *
 * @returns {'indoor'|'outdoor'|'unknown'}
 */
export function shelterOf(stop) {
  const haystack = [
    stop?.category,
    stop?.geo?.kind,
    stop?.geo?.matchedName,
    stop?.name,
  ]
    .filter((part) => typeof part === 'string')
    .join(' ')
    .toLowerCase();

  if (!haystack.trim()) return 'unknown';

  // Outdoor is checked FIRST. "Temple" is indoor-ish and "Bamboo Grove" is
  // not, but a temple garden is outdoors - where both match, the open-air
  // reading is the safer one to plan around, because being caught out in
  // the rain is the failure this feature exists to prevent.
  if (OUTDOOR_HINTS.some((hint) => haystack.includes(hint))) return 'outdoor';
  if (INDOOR_HINTS.some((hint) => haystack.includes(hint))) return 'indoor';
  return 'unknown';
}

/**
 * A wet-weather version of one day.
 *
 * NOT a forecast. Wayline does not call a weather service and does not
 * claim to know whether it will rain - this is a contingency you choose to
 * look at, which is both more honest and more useful than a prediction
 * made at planning time for a trip three weeks away.
 *
 * The rearrangement keeps every stop. Nothing is dropped and nothing is
 * invented: indoor stops move earlier, outdoor ones later, and the
 * relative order within each group is preserved so the route does not
 * degenerate. Unknown stops hold their position relative to the group
 * they already sat with.
 *
 * @returns {{
 *   changed: boolean,
 *   indoor: number, outdoor: number, unknown: number,
 *   order: Array<{name: string, shelter: string, from: number, to: number, moved: boolean}>,
 *   km: {before: number, after: number},
 *   note: string
 * } | null}
 */
export function rainPlanForDay(day) {
  const stops = realStops(day);
  if (stops.length < 2) return null;

  const classified = stops.map((stop, index) => ({
    stop,
    index,
    shelter: shelterOf(stop),
  }));

  const counts = {
    indoor: classified.filter((c) => c.shelter === 'indoor').length,
    outdoor: classified.filter((c) => c.shelter === 'outdoor').length,
    unknown: classified.filter((c) => c.shelter === 'unknown').length,
  };

  // Nothing to shelter from, or nothing to shelter in.
  if (counts.outdoor === 0 || counts.indoor === 0) {
    return {
      changed: false,
      ...counts,
      order: classified.map((c) => ({
        name: c.stop.name,
        shelter: c.shelter,
        from: c.index + 1,
        to: c.index + 1,
        moved: false,
      })),
      km: { before: round1(pathKm(stops)), after: round1(pathKm(stops)) },
      note:
        counts.outdoor === 0
          ? 'Every stop this day is under cover already.'
          : 'There is nothing indoors this day to move inside, so the order is unchanged.',
    };
  }

  const rank = { indoor: 0, unknown: 1, outdoor: 2 };
  const reordered = [...classified].sort(
    (a, b) => rank[a.shelter] - rank[b.shelter] || a.index - b.index
  );

  const order = reordered.map((entry, position) => ({
    name: entry.stop.name,
    shelter: entry.shelter,
    from: entry.index + 1,
    to: position + 1,
    moved: entry.index !== position,
  }));

  const after = reordered.map((entry) => entry.stop);

  return {
    changed: order.some((entry) => entry.moved),
    ...counts,
    order,
    /*
     * Reported honestly, including when it is worse. Sheltering is the
     * point, and it usually costs some distance; hiding that would be the
     * same sin as inventing a saving.
     */
    km: { before: round1(pathKm(stops)), after: round1(pathKm(after)) },
    note:
      'Indoor stops moved earlier so the open-air ones sit later, when a shower is more likely to have passed. Nothing was removed.',
  };
}

/** The rain plan for a whole itinerary. */
export function rainPlan(itinerary) {
  const days = Array.isArray(itinerary?.days) ? itinerary.days : [];
  const perDay = days.map((day) => ({ day: day.day, plan: rainPlanForDay(day) }));

  return {
    days: perDay,
    daysChanged: perDay.filter((entry) => entry.plan?.changed).length,
    isForecast: false,
  };
}

/* ================================================================== *
 * 3. Best base
 * ================================================================== */

/**
 * Where to stay, chosen from the stops themselves.
 *
 * The method is a medoid, not a centroid, and the difference is the whole
 * point. A centroid is an average coordinate, and the average of three
 * temples around a bay is a point in the water - the kind of "city centre"
 * recommendation that sends someone to a motorway junction. A medoid is
 * the actual stop with the smallest total travel to every other stop, so
 * the answer is always a real, verified place with a real name.
 *
 * What is returned is a NEIGHBOURHOOD anchor, not a hotel. Wayline does not
 * know which hotels exist or what they cost; it knows which part of town
 * costs the least to travel from, which is the question the stay search
 * then takes as its centre.
 *
 * @param {object} itinerary
 * @returns {{
 *   anchor: {lat: number, lng: number},
 *   nearest: {name: string, localName: string},
 *   avgMinPerDay: number,
 *   totalMin: number,
 *   comparedWith: {name: string, totalMin: number} | null,
 *   savedMinPerDay: number,
 *   basis: string
 * } | null}
 */
export function bestBase(itinerary) {
  const days = Array.isArray(itinerary?.days) ? itinerary.days : [];

  /*
   * One representative point per day: the day's first stop, because that
   * is where you actually travel from the hotel to each morning. Using
   * every stop would over-weight whichever day happened to be busiest.
   */
  const dayStarts = [];
  const allStops = [];

  for (const day of days) {
    const stops = realStops(day);
    if (!stops.length) continue;
    dayStarts.push(stops[0]);
    allStops.push(...stops);
  }

  if (dayStarts.length === 0 || allStops.length < 2) return null;

  /** Total minutes from one candidate to each day's first stop. */
  const costOf = (candidate) =>
    dayStarts.reduce(
      (sum, start) =>
        sum +
        travelMinutes(candidate, start, TRAVEL_SPEED_KMH, TRAVEL_BUFFER_MIN) *
          2, // there and back
      0
    );

  let best = null;
  let worst = null;

  for (const candidate of allStops) {
    const totalMin = costOf(candidate);
    if (!best || totalMin < best.totalMin) best = { candidate, totalMin };
    if (!worst || totalMin > worst.totalMin) worst = { candidate, totalMin };
  }

  if (!best) return null;

  const dayCount = dayStarts.length;

  return {
    anchor: { lat: best.candidate.lat, lng: best.candidate.lng },
    nearest: {
      name: best.candidate.name,
      localName: best.candidate.localName || '',
    },
    avgMinPerDay: Math.round(best.totalMin / dayCount),
    totalMin: Math.round(best.totalMin),
    /*
     * The comparison makes the number mean something. "38 minutes a day"
     * is unreadable alone; "38 rather than 71" is a decision.
     */
    comparedWith:
      worst && worst.candidate !== best.candidate
        ? {
            name: worst.candidate.name,
            totalMin: Math.round(worst.totalMin),
            // Supplied rather than left for the caller to derive. The UI
            // would otherwise have to recover the day count by dividing
            // totalMin by avgMinPerDay, which is both obscure and a
            // division by a rounded number.
            avgMinPerDay: Math.round(worst.totalMin / dayCount),
          }
        : null,
    savedMinPerDay: worst
      ? Math.round((worst.totalMin - best.totalMin) / dayCount)
      : 0,
    basis: `Round trips to the first stop of each of ${dayCount} day${
      dayCount === 1 ? '' : 's'
    }, at ${TRAVEL_SPEED_KMH} km/h in a straight line. An estimate, not a route.`,
  };
}

/* ================================================================== *
 * 4. Everything at once
 * ================================================================== */

/** All three analyses for one trip. Pure; safe to call on every render. */
export function analyseTrip(trip) {
  const itinerary = trip?.itinerary ?? trip;

  return {
    order: explainItinerary(itinerary),
    rain: rainPlan(itinerary),
    base: bestBase(itinerary),
  };
}

export default { whyThisOrder, explainItinerary, rainPlan, rainPlanForDay, bestBase, shelterOf, analyseTrip };
