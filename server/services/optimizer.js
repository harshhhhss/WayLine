/**
 * Deterministic itinerary optimizer.
 *
 * IMPORTANT: this module contains no LLM calls and no I/O of any kind. The LLM
 * only ever proposes candidate places; everything about *when* and *in which
 * order* you visit them is decided here, so it stays unit-testable.
 *
 * Pipeline:
 *   1. k-means cluster the places into one cluster per day (haversine metric,
 *      farthest-point initialisation -> deterministic, no randomness).
 *   2. Rebalance: a day may hold at most CAPACITY_MIN minutes of stops+travel.
 *      Overloaded days shed their lowest-priority stop to the nearest day with
 *      room; if no day has room the stop becomes "unscheduled".
 *   3. Order each day: nearest-neighbour from the highest-priority stop, then
 *      2-opt on the open path (the first stop is pinned).
 *   4. Walk the clock from 09:00, adding travel time between stops and a 60
 *      minute lunch block the first time the clock reaches 12:00.
 */

import {
  haversineKm,
  travelMinutes,
  centroid,
  minutesToClock,
} from '../utils/geo.js';

export const DAY_START_MIN = 9 * 60; // 09:00
export const DAY_END_MIN = 19 * 60; // 19:00
export const LUNCH_DURATION_MIN = 60;
export const LUNCH_TRIGGER_MIN = 12 * 60; // 12:00
export const TRAVEL_SPEED_KMH = 25;
export const TRAVEL_BUFFER_MIN = 5;

/** Minutes of stops + travel a single day can absorb. 10h - 1h lunch = 540. */
export const CAPACITY_MIN = DAY_END_MIN - DAY_START_MIN - LUNCH_DURATION_MIN;

const MAX_KMEANS_ITERATIONS = 60;

/* ------------------------------------------------------------------ *
 * 1. Clustering
 * ------------------------------------------------------------------ */

/**
 * Pick k well-spread seeds without randomness:
 *   - seed 0 is the place farthest from the overall centroid (the most
 *     peripheral place, a stable choice for any input ordering);
 *   - every later seed maximises its minimum distance to the seeds chosen so
 *     far (classic farthest-point / k-center heuristic).
 */
function farthestPointSeeds(places, k) {
  const seeds = [];
  if (!places.length || k <= 0) return seeds;

  const mean = centroid(places);
  let firstIdx = 0;
  let firstDist = -1;
  places.forEach((p, i) => {
    const d = haversineKm(mean, p);
    if (d > firstDist + 1e-12) {
      firstDist = d;
      firstIdx = i;
    }
  });
  seeds.push({ lat: places[firstIdx].lat, lng: places[firstIdx].lng });

  while (seeds.length < k) {
    let bestIdx = -1;
    let bestDist = -1;
    places.forEach((p, i) => {
      let nearest = Infinity;
      for (const s of seeds) nearest = Math.min(nearest, haversineKm(s, p));
      if (nearest > bestDist + 1e-12) {
        bestDist = nearest;
        bestIdx = i;
      }
    });
    if (bestIdx === -1) break;
    // Every remaining place coincides with a seed (e.g. duplicate
    // coordinates): extra clusters would be empty anyway.
    if (bestDist <= 1e-9 && seeds.length >= 1) {
      seeds.push({ lat: places[bestIdx].lat, lng: places[bestIdx].lng });
      if (seeds.length >= k) break;
      if (places.every((p) => seeds.some((s) => haversineKm(s, p) <= 1e-9))) {
        break;
      }
      continue;
    }
    seeds.push({ lat: places[bestIdx].lat, lng: places[bestIdx].lng });
  }

  return seeds;
}

/**
 * k-means with a haversine assignment step. Returns an array of exactly `k`
 * arrays of places (some may be empty when there are fewer places than days).
 */
export function clusterPlaces(places, k) {
  const clusters = Array.from({ length: k }, () => []);
  if (!places.length || k <= 0) return clusters;

  if (places.length <= k) {
    // One place per day, closest-to-farthest ordering is irrelevant here.
    places.forEach((p, i) => clusters[i].push(p));
    return clusters;
  }

  let centroids = farthestPointSeeds(places, k);
  let assignment = new Array(places.length).fill(-1);

  for (let iter = 0; iter < MAX_KMEANS_ITERATIONS; iter += 1) {
    let changed = false;

    const next = places.map((p) => {
      let bestIdx = 0;
      let bestDist = Infinity;
      centroids.forEach((c, ci) => {
        const d = haversineKm(c, p);
        if (d < bestDist - 1e-12) {
          bestDist = d;
          bestIdx = ci;
        }
      });
      return bestIdx;
    });

    for (let i = 0; i < next.length; i += 1) {
      if (next[i] !== assignment[i]) changed = true;
    }
    assignment = next;
    if (!changed && iter > 0) break;

    const grouped = Array.from({ length: centroids.length }, () => []);
    assignment.forEach((ci, i) => grouped[ci].push(places[i]));
    centroids = centroids.map((c, ci) =>
      grouped[ci].length ? centroid(grouped[ci]) : c
    );

    if (!changed) break;
  }

  assignment.forEach((ci, i) => clusters[ci].push(places[i]));
  return clusters;
}

/* ------------------------------------------------------------------ *
 * 2. Routing within a day
 * ------------------------------------------------------------------ */

function pathDistanceKm(ordered) {
  let km = 0;
  for (let i = 1; i < ordered.length; i += 1) {
    km += haversineKm(ordered[i - 1], ordered[i]);
  }
  return km;
}

function pathTravelMin(ordered) {
  let min = 0;
  for (let i = 1; i < ordered.length; i += 1) {
    min += travelMinutes(
      ordered[i - 1],
      ordered[i],
      TRAVEL_SPEED_KMH,
      TRAVEL_BUFFER_MIN
    );
  }
  return min;
}

/** Highest priority wins; ties broken deterministically. */
function compareAnchor(a, b) {
  if (b.priority !== a.priority) return b.priority - a.priority;
  if (b.durationMin !== a.durationMin) return b.durationMin - a.durationMin;
  return String(a.name).localeCompare(String(b.name));
}

function nearestNeighbourOrder(places) {
  if (places.length <= 1) return [...places];

  const remaining = [...places];
  remaining.sort(compareAnchor);
  const ordered = [remaining.shift()];

  while (remaining.length) {
    const current = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestDist = Infinity;
    remaining.forEach((p, i) => {
      const d = haversineKm(current, p);
      if (d < bestDist - 1e-12) {
        bestDist = d;
        bestIdx = i;
      }
    });
    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }

  return ordered;
}

/**
 * 2-opt on an *open* path: reverse an interior segment whenever that shortens
 * the route. Index 0 is pinned so the day still begins at the highest-priority
 * stop that nearest-neighbour started from.
 */
function twoOptOrder(order) {
  if (order.length < 4) return [...order];

  let best = [...order];
  let bestKm = pathDistanceKm(best);
  let improved = true;
  let guard = 0;

  while (improved && guard < 100) {
    improved = false;
    guard += 1;
    for (let i = 1; i < best.length - 1; i += 1) {
      for (let k = i + 1; k < best.length; k += 1) {
        const candidate = [
          ...best.slice(0, i),
          ...best.slice(i, k + 1).reverse(),
          ...best.slice(k + 1),
        ];
        const km = pathDistanceKm(candidate);
        if (km < bestKm - 1e-9) {
          best = candidate;
          bestKm = km;
          improved = true;
        }
      }
    }
  }

  return best;
}

/** Order a day's stops and report what that route costs. */
export function routeDay(places) {
  const ordered = twoOptOrder(nearestNeighbourOrder(places));
  const durationMin = ordered.reduce((sum, p) => sum + p.durationMin, 0);
  const travelMin = pathTravelMin(ordered);
  return {
    ordered,
    travelMin,
    durationMin,
    distanceKm: pathDistanceKm(ordered),
    loadMin: durationMin + travelMin,
  };
}

/* ------------------------------------------------------------------ *
 * 3. Capacity rebalancing
 * ------------------------------------------------------------------ */

/** Lowest priority is shed first; ties broken deterministically. */
function compareVictim(a, b) {
  if (a.priority !== b.priority) return a.priority - b.priority;
  if (b.durationMin !== a.durationMin) return b.durationMin - a.durationMin;
  return String(a.name).localeCompare(String(b.name));
}

function distanceToCluster(place, cluster) {
  if (!cluster.length) return 0; // an empty day is always "closest enough"
  return haversineKm(centroid(cluster), place);
}

/**
 * Move stops out of overloaded days. Returns the places that fit nowhere.
 * Mutates `clusters`.
 */
export function rebalanceClusters(clusters) {
  const unscheduled = [];
  let guard = 0;
  const maxPasses = clusters.reduce((n, c) => n + c.length, 0) * 4 + 10;

  while (guard < maxPasses) {
    guard += 1;

    let overIdx = -1;
    for (let i = 0; i < clusters.length; i += 1) {
      if (routeDay(clusters[i]).loadMin > CAPACITY_MIN) {
        overIdx = i;
        break;
      }
    }
    if (overIdx === -1) break;

    const source = clusters[overIdx];
    const victim = [...source].sort(compareVictim)[0];
    source.splice(source.indexOf(victim), 1);

    const candidates = clusters
      .map((cluster, i) => ({ i, cluster }))
      .filter(({ i }) => i !== overIdx)
      .filter(
        ({ cluster }) =>
          routeDay([...cluster, victim]).loadMin <= CAPACITY_MIN
      )
      .map(({ i, cluster }) => ({ i, d: distanceToCluster(victim, cluster) }))
      .sort((a, b) => a.d - b.d || a.i - b.i);

    if (candidates.length) clusters[candidates[0].i].push(victim);
    else unscheduled.push(victim);
  }

  return unscheduled;
}

/* ------------------------------------------------------------------ *
 * 4. Clock assignment
 * ------------------------------------------------------------------ */

/**
 * Categories that mean "you will be eating here".
 *
 * A day that already stops at a market or a restaurant over midday does not
 * also need a separate 60 minute lunch block bolted on next to it - that was
 * showing people two lunches in a row.
 */
const FOOD_CATEGORY_RE =
  /\b(food|restaurant|cafe|café|market|dining|diner|eatery|street\s*food|bistro|brunch|bakery|izakaya|teahouse|tea\s*house)\b/i;

export function isFoodStop(place) {
  return FOOD_CATEGORY_RE.test(String(place?.category ?? ''));
}

function scheduleDay(dayNumber, places) {
  const { ordered, distanceKm } = routeDay(places);

  const items = [];
  let clock = DAY_START_MIN;
  let totalTravelMin = 0;
  let totalCost = 0;
  let lunch = null;
  /** Set once lunch is taken care of, by a block or by a food stop. */
  let lunchHandled = false;

  ordered.forEach((place, index) => {
    const travelFromPrevMin = index
      ? travelMinutes(
          ordered[index - 1],
          place,
          TRAVEL_SPEED_KMH,
          TRAVEL_BUFFER_MIN
        )
      : 0;
    clock += travelFromPrevMin;
    totalTravelMin += travelFromPrevMin;

    const food = isFoodStop(place);
    // Does this stop reach midday, either by starting after it or running into
    // it? Either way, eating here counts as lunch.
    const reachesMidday =
      clock >= LUNCH_TRIGGER_MIN ||
      clock + place.durationMin >= LUNCH_TRIGGER_MIN;

    let servesLunch = false;

    if (!lunchHandled && food && reachesMidday) {
      // The food stop IS lunch. No extra block.
      lunchHandled = true;
      servesLunch = true;
    } else if (!lunchHandled && clock >= LUNCH_TRIGGER_MIN) {
      // First time the clock reaches midday with nowhere to eat booked.
      lunch = {
        type: 'lunch',
        name: 'Lunch break',
        durationMin: LUNCH_DURATION_MIN,
        startTime: minutesToClock(clock),
        endTime: minutesToClock(clock + LUNCH_DURATION_MIN),
        startMin: clock,
        endMin: clock + LUNCH_DURATION_MIN,
      };
      items.push(lunch);
      clock += LUNCH_DURATION_MIN;
      lunchHandled = true;
    }

    const startMin = clock;
    clock += place.durationMin;
    totalCost += place.estCost;

    items.push({
      type: 'stop',
      order: index + 1,
      name: place.name,
      category: place.category,
      lat: place.lat,
      lng: place.lng,
      durationMin: place.durationMin,
      priority: place.priority,
      estCost: place.estCost,
      description: place.description,
      // The name the place carries locally - often what actually resolved it.
      localName: place.localName ?? '',
      // Gazetteer verification travels with the stop so the UI can badge it.
      geo: place.geo ?? null,
      /*
       * Carried, never consulted. This is the model's original position in
       * its own list; the trip page uses it to show what the reordering
       * actually bought. No scheduling decision reads this field.
       */
      suggestedIndex: place.suggestedIndex ?? null,
      travelFromPrevMin,
      startTime: minutesToClock(startMin),
      endTime: minutesToClock(clock),
      startMin,
      endMin: clock,
      servesLunch,
    });

    if (servesLunch) {
      lunch = {
        startTime: minutesToClock(startMin),
        endTime: minutesToClock(clock),
        servedBy: place.name,
      };
    }
  });

  return {
    day: dayNumber,
    stops: items,
    endTime: minutesToClock(clock),
    endMin: clock,
    totalTravelMin,
    totalCost: Math.round(totalCost * 100) / 100,
    distanceKm: Math.round(distanceKm * 10) / 10,
    // `servedBy` appears only when a real food stop stood in for the break, so
    // a day with an ordinary lunch block keeps exactly the shape it always had.
    lunch: lunch
      ? {
          startTime: lunch.startTime,
          endTime: lunch.endTime,
          ...(lunch.servedBy ? { servedBy: lunch.servedBy } : {}),
        }
      : null,
  };
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

/**
 * @param {Array<object>} places sanitized candidates
 * @param {number} dayCount how many days to fill
 * @returns {{days: Array<object>, unscheduled: Array<object>}}
 */
export function optimizeItinerary(places, dayCount) {
  const totalDays = Math.max(1, Math.floor(dayCount) || 1);
  const candidates = Array.isArray(places) ? places.filter(Boolean) : [];

  const clusters = clusterPlaces(candidates, totalDays);
  const overflow = rebalanceClusters(clusters);

  const days = clusters.map((cluster, i) => scheduleDay(i + 1, cluster));

  return {
    days,
    unscheduled: overflow
      .slice()
      .sort((a, b) => b.priority - a.priority)
      .map((p) => ({
        type: 'stop',
        name: p.name,
        category: p.category,
        lat: p.lat,
        lng: p.lng,
        durationMin: p.durationMin,
        priority: p.priority,
        estCost: p.estCost,
        description: p.description,
        localName: p.localName ?? '',
        geo: p.geo ?? null,
        reason: 'No day had enough remaining time',
      })),
  };
}

/**
 * Schedule day lists that the USER has arranged.
 *
 * Used when a stop is removed or an unscheduled place is dropped into a day.
 * The day membership is taken as given - that was the user's decision - but
 * the order and the clock are recomputed here, because leaving the old times
 * in place after an edit shows a timeline with holes in it, or one that runs
 * past 19:00.
 *
 * @param {Array<Array<object>>} dayLists one array of places per day
 * @returns {{days: Array<object>}}
 */
export function scheduleDays(dayLists) {
  const lists = Array.isArray(dayLists) ? dayLists : [];
  return {
    days: lists.map((places, i) =>
      scheduleDay(i + 1, Array.isArray(places) ? places.filter(Boolean) : [])
    ),
  };
}

/** Would adding `place` to these stops break the day capacity budget? */
export function fitsInDay(places, place) {
  const candidate = [...(places ?? []), place].filter(Boolean);
  return routeDay(candidate).loadMin <= CAPACITY_MIN;
}

export default optimizeItinerary;
