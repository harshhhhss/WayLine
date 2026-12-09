/**
 * POST /api/trips/reschedule
 *
 * Re-runs the clock after the user edits a day: a stop removed, or an
 * unscheduled place dropped back in.
 *
 * WHY THIS IS A SERVER ROUTE AND NOT CLIENT CODE
 * Scheduling is the optimizer's job and lives in exactly one place. Removing a
 * stop in the browser and patching the times locally would mean a second,
 * divergent implementation of routing, travel time, lunch placement and the
 * 19:00 ceiling - four things that are already right here and tested.
 *
 * Day membership is taken as given, because that was the user's decision. The
 * order within each day and every time are recomputed.
 */

import { Router } from 'express';

import { scheduleDays } from '../services/optimizer.js';

const router = Router();

const MAX_DAYS = 20;
const MAX_PLACES_PER_DAY = 40;
const MIN_DURATION_MIN = 15;
const MAX_DURATION_MIN = 600;

function cleanString(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed || fallback;
}

function finiteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

/**
 * Coerce one place for rescheduling.
 *
 * Note what is NOT applied here: the hallucination guard from places.js. These
 * places have already been sanitised and geocoded once; re-running a
 * median-distance filter on a single edited day would throw away legitimate
 * outlying stops just because the user removed their neighbours.
 */
function readPlace(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const name = cleanString(raw.name);
  if (!name) return null;

  const lat = finiteNumber(raw.lat);
  const lng = finiteNumber(raw.lng);
  if (lat === null || lng === null) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  return {
    name,
    category: cleanString(raw.category, 'Attraction'),
    lat,
    lng,
    /*
     * Both of these are carried through an edit, and both were being lost.
     *
     * `localName` is what the "show to driver" card is made of - dropping
     * it meant the local script silently disappeared the first time anyone
     * removed a stop, which is exactly when a traveller is most likely to
     * be editing.
     *
     * `suggestedIndex` is the baseline for "why this order". Without it the
     * explanation goes quiet after any edit, which reads as the feature
     * being broken rather than as the data being gone.
     */
    localName: cleanString(raw.localName).slice(0, 160),
    suggestedIndex: Number.isInteger(raw.suggestedIndex)
      ? raw.suggestedIndex
      : null,
    durationMin: Math.round(
      clamp(finiteNumber(raw.durationMin) ?? 60, MIN_DURATION_MIN, MAX_DURATION_MIN)
    ),
    priority: Math.round(clamp(finiteNumber(raw.priority) ?? 3, 1, 5)),
    estCost: Math.max(0, Math.round(finiteNumber(raw.estCost) ?? 0)),
    description: cleanString(raw.description).slice(0, 300),
    // Carry the verification through an edit - a removed neighbour does not
    // make a verified place unverified.
    geo:
      raw.geo && typeof raw.geo === 'object'
        ? {
            status: cleanString(raw.geo.status, 'unchecked'),
            provider: cleanString(raw.geo.provider, 'photon'),
            matchedName: cleanString(raw.geo.matchedName),
            movedKm: finiteNumber(raw.geo.movedKm),
            reason: cleanString(raw.geo.reason).slice(0, 300),
          }
        : null,
  };
}

export function validateRescheduleRequest(body = {}) {
  const errors = [];

  if (!Array.isArray(body.days)) {
    errors.push('days must be an array.');
    return { errors, value: null };
  }
  if (!body.days.length) {
    errors.push('days must contain at least one day.');
    return { errors, value: null };
  }
  if (body.days.length > MAX_DAYS) {
    errors.push(`days may contain at most ${MAX_DAYS} entries.`);
    return { errors, value: null };
  }

  const days = [];

  body.days.forEach((day, index) => {
    const position = index + 1;
    const places = Array.isArray(day?.places) ? day.places : null;

    if (!places) {
      errors.push(`days[${position}].places must be an array.`);
      return;
    }
    if (places.length > MAX_PLACES_PER_DAY) {
      errors.push(
        `days[${position}].places may contain at most ${MAX_PLACES_PER_DAY} entries.`
      );
      return;
    }

    days.push({
      // Labels the client already holds; echoed back so the day keeps them.
      city: cleanString(day?.city),
      date: cleanString(day?.date),
      cityIndex: finiteNumber(day?.cityIndex),
      places: places.map(readPlace).filter(Boolean),
    });
  });

  const unscheduled = Array.isArray(body.unscheduled)
    ? body.unscheduled.map(readPlace).filter(Boolean)
    : [];

  return { errors, value: { days, unscheduled } };
}

function summarize(days) {
  const round = (n) => Math.round(n * 100) / 100;
  return {
    totalStops: days.reduce(
      (n, day) => n + day.stops.filter((s) => s.type === 'stop').length,
      0
    ),
    totalCost: round(days.reduce((n, day) => n + (day.totalCost ?? 0), 0)),
    totalDistanceKm: round(days.reduce((n, day) => n + (day.distanceKm ?? 0), 0)),
    totalTravelMin: days.reduce((n, day) => n + (day.totalTravelMin ?? 0), 0),
  };
}

router.post('/reschedule', (req, res) => {
  const { errors, value } = validateRescheduleRequest(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  const scheduled = scheduleDays(value.days.map((day) => day.places));

  // Put the city and date labels back on each day.
  const days = scheduled.days.map((day, index) => ({
    ...day,
    city: value.days[index].city || undefined,
    date: value.days[index].date || null,
    cityIndex: value.days[index].cityIndex ?? undefined,
  }));

  return res.json({
    itinerary: {
      days,
      // Anything the user took out stays out until they put it back; it is
      // returned so the "Did not fit" list stays in sync.
      unscheduled: value.unscheduled.map((place) => ({
        type: 'stop',
        ...place,
        reason: 'Removed from the plan',
      })),
    },
    summary: summarize(days),
  });
});

export default router;
