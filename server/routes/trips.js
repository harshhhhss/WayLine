import { Router } from 'express';
import mongoose from 'mongoose';

import { isConnected } from '../db.js';
import Trip from '../models/Trip.js';
import { GeminiError } from '../services/gemini.js';
import { planTrip } from '../services/planner.js';
import { summarizeCost, nightsForDays } from '../services/costs.js';
import {
  buildCalendar,
  bookingsToEvents,
  itineraryToEvents,
} from '../services/ics.js';
import { config } from '../config/index.js';
import { hasAffiliate } from '../services/providers/deeplinks.js';
import { isDateString, todayISO } from '../services/providers/time.js';

const router = Router();

const BUDGETS = ['low', 'medium', 'high'];
const PACES = ['relaxed', 'balanced', 'packed'];
export const ALLOWED_INTERESTS = [
  'History',
  'Food',
  'Nature',
  'Art & Museums',
  'Nightlife',
  'Shopping',
  'Adventure',
  'Photography',
];

export const BOOKING_STATUSES = ['to_book', 'booked', 'skipped'];

const MIN_DAYS = 1;
const MAX_DAYS = 10;
const MAX_CITIES = 6;
/** Total days across every city. */
const MAX_TOTAL_DAYS = 20;
const MAX_TRAVELLERS = 12;

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

function cleanName(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/**
 * Normalize the two accepted request shapes into one.
 *
 * Legacy single city:  { destination, days }
 * Multi city:          { cities: [{ name, days }, ...] }
 *
 * The legacy form is still supported because it is the documented API and the
 * only shape the original client sent.
 */
function readCities(body, errors) {
  if (Array.isArray(body.cities)) {
    if (!body.cities.length) {
      errors.push('cities must contain at least one city.');
      return [];
    }
    if (body.cities.length > MAX_CITIES) {
      errors.push(`cities may contain at most ${MAX_CITIES} entries.`);
      return [];
    }

    const cities = [];
    body.cities.forEach((entry, index) => {
      const position = index + 1;
      const name = cleanName(entry?.name ?? entry?.destination);
      if (name.length < 2) {
        errors.push(`cities[${position}].name must be at least 2 characters.`);
      } else if (name.length > 120) {
        errors.push(`cities[${position}].name must be at most 120 characters.`);
      }

      const daysNumber = Number(entry?.days);
      if (!Number.isInteger(daysNumber)) {
        errors.push(`cities[${position}].days must be a whole number.`);
      } else if (daysNumber < MIN_DAYS || daysNumber > MAX_DAYS) {
        errors.push(
          `cities[${position}].days must be between ${MIN_DAYS} and ${MAX_DAYS}.`
        );
      }

      if (name.length >= 2 && Number.isInteger(daysNumber)) {
        cities.push({ name, days: daysNumber });
      }
    });

    const total = cities.reduce((sum, city) => sum + city.days, 0);
    if (total > MAX_TOTAL_DAYS) {
      errors.push(`the trip may not exceed ${MAX_TOTAL_DAYS} days in total.`);
    }

    return cities;
  }

  // Legacy single-destination form.
  const destination = cleanName(body.destination);
  if (destination.length < 2) {
    errors.push('destination must be at least 2 characters.');
  } else if (destination.length > 120) {
    errors.push('destination must be at most 120 characters.');
  }

  const daysNumber = Number(body.days);
  if (!Number.isFinite(daysNumber) || !Number.isInteger(daysNumber)) {
    errors.push('days must be a whole number.');
  } else if (daysNumber < MIN_DAYS || daysNumber > MAX_DAYS) {
    errors.push(`days must be between ${MIN_DAYS} and ${MAX_DAYS}.`);
  }

  return destination.length >= 2 && Number.isInteger(daysNumber)
    ? [{ name: destination, days: daysNumber }]
    : [];
}

export function validatePlanRequest(body = {}) {
  const errors = [];

  const cities = readCities(body, errors);

  const budget = typeof body.budget === 'string' ? body.budget.toLowerCase() : '';
  if (!BUDGETS.includes(budget)) {
    errors.push(`budget must be one of: ${BUDGETS.join(', ')}.`);
  }

  const pace = typeof body.pace === 'string' ? body.pace.toLowerCase() : '';
  if (!PACES.includes(pace)) {
    errors.push(`pace must be one of: ${PACES.join(', ')}.`);
  }

  let interests = [];
  if (body.interests === undefined || body.interests === null) {
    interests = [];
  } else if (!Array.isArray(body.interests)) {
    errors.push('interests must be an array.');
  } else if (body.interests.length > ALLOWED_INTERESTS.length) {
    errors.push(
      `interests may contain at most ${ALLOWED_INTERESTS.length} items.`
    );
  } else {
    const unknown = [];
    for (const raw of body.interests) {
      if (typeof raw !== 'string') {
        unknown.push(String(raw));
        continue;
      }
      const match = ALLOWED_INTERESTS.find(
        (allowed) => allowed.toLowerCase() === raw.trim().toLowerCase()
      );
      if (!match) unknown.push(raw);
      else if (!interests.includes(match)) interests.push(match);
    }
    if (unknown.length) {
      errors.push(
        `unknown interests: ${unknown.join(', ')}. Allowed: ${ALLOWED_INTERESTS.join(', ')}.`
      );
    }
  }

  /* ---------------------- optional trip settings ---------------------- */

  let startDate = '';
  if (body.startDate !== undefined && body.startDate !== null && body.startDate !== '') {
    if (!isDateString(body.startDate)) {
      errors.push('startDate must be a date in YYYY-MM-DD form.');
    } else {
      startDate = String(body.startDate).trim();
    }
  }

  let travellers = 1;
  if (body.travellers !== undefined && body.travellers !== null && body.travellers !== '') {
    const n = Number(body.travellers);
    if (!Number.isInteger(n) || n < 1 || n > MAX_TRAVELLERS) {
      errors.push(`travellers must be a whole number between 1 and ${MAX_TRAVELLERS}.`);
    } else {
      travellers = n;
    }
  }

  let budgetPerPerson = null;
  if (
    body.budgetPerPerson !== undefined &&
    body.budgetPerPerson !== null &&
    body.budgetPerPerson !== ''
  ) {
    const n = Number(body.budgetPerPerson);
    if (!Number.isFinite(n) || n < 0) {
      errors.push('budgetPerPerson must be a non-negative number of rupees.');
    } else {
      budgetPerPerson = Math.round(n);
    }
  }

  const origin = cleanName(body.origin);
  if (origin && origin.length > 120) {
    errors.push('origin must be at most 120 characters.');
  }

  return {
    errors,
    value: {
      cities,
      budget,
      pace,
      interests,
      startDate,
      travellers,
      budgetPerPerson,
      origin,
    },
  };
}

/* ------------------------------------------------------------------ *
 * POST /api/trips/plan
 * ------------------------------------------------------------------ */

/**
 * The plan pipeline, shared by /plan and /plan/stream.
 *
 * Extracted so the streaming route cannot drift from the plain one: both
 * produce exactly the same payload, and only differ in how they deliver it.
 *
 * @param {object} value  a validated request
 * @param {object} [options] {onStage} progress callback, passed to the planner
 */
/*
 * Exported so the public /v1 API plans through exactly the same code path
 * as the first-party client. A second planning implementation for the API
 * is how the two drift, and the API is the one with a published contract.
 */
export async function buildPlan(value, { onStage } = {}) {
  const {
    cities,
    budget,
    pace,
    interests,
    startDate,
    travellers,
    budgetPerPerson,
    origin,
  } = value;

  const plan = await planTrip(
    { cities, budget, pace, interests, startDate, travellers },
    onStage ? { onStage } : undefined
  );

  // Activities + food now; transport and stay are added once the user picks
  // them in the Getting there and Stay steps.
  const cost = summarizeCost({
    itinerary: plan.itinerary,
    travellers,
    days: plan.totalDays,
    budget,
    budgetPerPerson,
  });

  const destination = plan.cities.map((city) => city.name).join(' → ');

  const payload = {
    destination,
    cities: plan.cities,
    days: plan.totalDays,
    budget,
    pace,
    interests,
    origin,
    travellers,
    budgetPerPerson,
    startDate: plan.startDate,
    endDate: plan.endDate,
    nights: nightsForDays(plan.totalDays),
    itinerary: plan.itinerary,
    travelLegs: plan.travelLegs,
    summary: plan.summary,
    cost,
    meta: {
      model: process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
      /*
       * THE RESPONSE SAYS WHAT PRODUCED IT.
       *
       * On the public demo there is no model key, so the places come
       * from a curated sample library. That is a fine thing to show a
       * stranger and a terrible thing to let them mistake for a real
       * plan, so it is declared here, on the payload itself, rather
       * than left to be inferred from a health endpoint nobody reads.
       * The trip page renders it as a banner.
       */
      demoMode: config.LLM_PROVIDER === 'mock',
      multiCity: plan.cities.length > 1,
      // How much of this itinerary is actually backed by the gazetteer.
      geocoding: plan.geoStats,
      cityErrors: plan.cities
        .filter((city) => city.error)
        .map((city) => ({ city: city.name, error: city.error })),
      // Per-city sanitiser stats, so bad model output is still easy to spot.
      sanitation: plan.cities.map((city) => ({
        city: city.name,
        ...(city.stats ?? {}),
      })),
      geocodingByCity: plan.cities.map((city) => ({
        city: city.name,
        ...(city.geoStats ?? {}),
      })),
      affiliate: hasAffiliate(),
      saved: false,
    },
    disclaimer:
      'Prices and times are estimates unless badged Live. ' +
      'Confirm on the provider site before booking.',
  };

  if (isConnected()) {
    try {
      const saved = await Trip.create({
        destination,
        cities: plan.cities.map((city) => ({
          name: city.name,
          days: city.days,
          anchor: city.anchor,
          firstDay: city.firstDay,
          lastDay: city.lastDay,
          startDate: city.startDate,
          endDate: city.endDate,
        })),
        days: plan.totalDays,
        budget,
        pace,
        interests,
        origin,
        travellers,
        budgetPerPerson,
        startDate: plan.startDate,
        itinerary: plan.itinerary,
        travelLegs: plan.travelLegs,
        summary: plan.summary,
        model: payload.meta.model,
      });
      payload.id = saved._id.toString();
      payload.createdAt = saved.createdAt;
      payload.meta.saved = true;
    } catch (err) {
      console.warn(`[trips] could not save trip: ${err.message}`);
    }
  }

  return payload;
}

/** Map a planning failure onto an HTTP status and a safe message. */
export function mapPlanError(err) {
  if (err instanceof GeminiError) {
    return { status: err.status, error: err.message, details: err.details };
  }
  if (err?.status === 502 && err.cityErrors) {
    return { status: 502, error: err.message, details: err.cityErrors };
  }
  // Anything else is ours, not the user's: log it, say nothing specific.
  console.error('[trips] plan failed:', err?.stack ?? err);
  return {
    status: 500,
    error: 'Something went wrong while planning this trip.',
    details: undefined,
  };
}

router.post('/plan', async (req, res) => {
  const { errors, value } = validatePlanRequest(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  try {
    return res.status(201).json(await buildPlan(value));
  } catch (err) {
    const mapped = mapPlanError(err);
    return res
      .status(mapped.status)
      .json({ error: mapped.error, details: mapped.details });
  }
});

/* ------------------------------------------------------------------ *
 * POST /api/trips/plan/stream
 *
 * The same pipeline as /plan, but reporting progress as it goes.
 *
 * NDJSON over a POST rather than Server-Sent Events: EventSource is GET-only
 * and cannot carry a request body, so SSE would mean POSTing to create a job,
 * storing it, then opening a second connection to watch it. Streaming the
 * response of the POST itself needs no job store and cancels cleanly when the
 * client aborts the fetch.
 *
 * Each line is one JSON object:
 *   {"stage":"suggesting","city":"Kyoto"}
 *   {"stage":"verifying","city":"Kyoto","total":15}
 *   {"stage":"scheduling","city":"Kyoto","verified":14}
 *   {"result":{ ...the same payload /plan returns... }}
 *   {"error":"...","status":503}
 *
 * The stages are emitted by the planner as it actually reaches them - there
 * are no timers and nothing is simulated.
 * ------------------------------------------------------------------ */

router.post('/plan/stream', async (req, res) => {
  const { errors, value } = validatePlanRequest(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  /**
   * Client-disconnect detection.
   *
   * This must listen on the RESPONSE, not the request. Node emits 'close' on
   * `req` as soon as the request body stream ends - which, for a POST whose
   * body Express has already parsed, is immediately. Listening there marked
   * every stream as aborted after the first line and silently dropped the
   * rest.
   */
  let aborted = false;
  res.on('close', () => {
    aborted = true;
  });

  const send = (payload) => {
    if (aborted || res.writableEnded) return;
    res.write(`${JSON.stringify(payload)}\n`);
  };

  try {
    const payload = await buildPlan(value, {
      onStage: (stage, detail) => send({ stage, ...detail }),
    });
    send({ result: payload });
  } catch (err) {
    const mapped = mapPlanError(err);
    send({ error: mapped.error, status: mapped.status, details: mapped.details });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

/* ------------------------------------------------------------------ *
 * GET /api/trips  -  last 20
 * ------------------------------------------------------------------ */

router.get('/', async (req, res, next) => {
  if (!isConnected()) {
    return res.json({
      trips: [],
      persistence: false,
      message: 'MongoDB is not connected, so no trips are stored.',
    });
  }

  try {
    const trips = await Trip.find()
      .sort({ createdAt: -1 })
      .limit(20)
      .select(
        'destination days budget pace interests summary createdAt travellers startDate'
      )
      .lean();

    return res.json({
      trips: trips.map((t) => ({ ...t, id: t._id.toString(), _id: undefined })),
      persistence: true,
    });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------------ *
 * Bookings checklist
 *
 * Persisted in Mongo when it is available. When it is not, the client keeps
 * the same shape in localStorage - so the feature works either way, and this
 * endpoint simply reports that it cannot help.
 * ------------------------------------------------------------------ */

function validateBookingItems(body) {
  const errors = [];
  if (!Array.isArray(body?.items)) {
    errors.push('items must be an array.');
    return { errors, items: [] };
  }
  if (body.items.length > 200) {
    errors.push('items may contain at most 200 entries.');
    return { errors, items: [] };
  }

  const items = body.items.map((raw, index) => {
    const position = index + 1;

    const id = cleanName(raw?.id);
    if (!id) errors.push(`items[${position}].id is required.`);

    const status = cleanName(raw?.status) || 'to_book';
    if (!BOOKING_STATUSES.includes(status)) {
      errors.push(
        `items[${position}].status must be one of: ${BOOKING_STATUSES.join(', ')}.`
      );
    }

    const kind = cleanName(raw?.kind) || 'transport';
    if (!['transport', 'stay', 'activity', 'other'].includes(kind)) {
      errors.push(`items[${position}].kind is not recognised.`);
    }

    return {
      id,
      kind,
      status,
      title: cleanName(raw?.title).slice(0, 200),
      provider: cleanName(raw?.provider).slice(0, 80),
      confirmation: cleanName(raw?.confirmation).slice(0, 120),
      notes: typeof raw?.notes === 'string' ? raw.notes.slice(0, 2000) : '',
      priceINR: Number.isFinite(Number(raw?.priceINR))
        ? Math.max(0, Math.round(Number(raw.priceINR)))
        : null,
      start: cleanName(raw?.start),
      end: cleanName(raw?.end),
      date: cleanName(raw?.date),
      location: cleanName(raw?.location).slice(0, 200),
      deepLink: cleanName(raw?.deepLink).slice(0, 1000),
    };
  });

  return { errors, items };
}

/** PUT /api/trips/:id/bookings - replace the checklist. */
router.put('/:id/bookings', async (req, res, next) => {
  if (!isConnected()) {
    return res.status(503).json({
      error:
        'MongoDB is not connected, so the checklist cannot be saved server-side. ' +
        'The browser keeps it in local storage instead.',
      persistence: false,
    });
  }

  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid trip id.' });
  }

  const { errors, items } = validateBookingItems(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  try {
    const trip = await Trip.findByIdAndUpdate(
      req.params.id,
      { $set: { bookings: items } },
      { new: true, runValidators: true }
    ).lean();

    if (!trip) return res.status(404).json({ error: 'Trip not found.' });

    return res.json({ bookings: trip.bookings ?? [], persistence: true });
  } catch (err) {
    return next(err);
  }
});

/** GET /api/trips/:id/bookings */
router.get('/:id/bookings', async (req, res, next) => {
  if (!isConnected()) {
    return res.json({ bookings: [], persistence: false });
  }
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid trip id.' });
  }

  try {
    const trip = await Trip.findById(req.params.id).select('bookings').lean();
    if (!trip) return res.status(404).json({ error: 'Trip not found.' });
    return res.json({ bookings: trip.bookings ?? [], persistence: true });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------------ *
 * .ics export
 *
 * POST so it also works for a trip that was never saved (no Mongo): the client
 * posts the checklist it holds and gets a calendar back.
 * ------------------------------------------------------------------ */

/**
 * POST /api/trips/itinerary.ics
 *
 * The planned days as calendar events. POST because a trip need not be saved -
 * and because it needs a start date, which only the client knows it has.
 */
router.post('/itinerary.ics', (req, res) => {
  const { errors, items } = validateBookingItems(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  const tripName = cleanName(req.body?.tripName) || 'Trip';
  const events = itineraryToEvents(items, { tripName });

  if (!events.length) {
    return res.status(400).json({
      error:
        'Nothing to export. The trip needs a start date so each day has a ' +
        'real calendar date.',
    });
  }

  const ics = buildCalendar(events, { name: tripName });
  const filename = `${
    tripName.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase() || 'trip'
  }-itinerary.ics`;

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(ics);
});

router.post('/calendar.ics', (req, res) => {
  const { errors, items } = validateBookingItems(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  const tripName = cleanName(req.body?.tripName) || 'Trip';
  const events = bookingsToEvents(items, { tripName });

  if (!events.length) {
    return res.status(400).json({
      error:
        'Nothing to export. Checklist items need a departure time or a check-in date.',
    });
  }

  const ics = buildCalendar(events, { name: `${tripName} bookings` });
  const filename = `${tripName.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase() || 'trip'}-bookings.ics`;

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(ics);
});

/** GET /api/trips/:id/calendar.ics - for a saved trip. */
router.get('/:id/calendar.ics', async (req, res, next) => {
  if (!isConnected()) {
    return res
      .status(503)
      .json({ error: 'MongoDB is not connected, so saved trips are unavailable.' });
  }
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid trip id.' });
  }

  try {
    const trip = await Trip.findById(req.params.id)
      .select('destination bookings')
      .lean();
    if (!trip) return res.status(404).json({ error: 'Trip not found.' });

    const events = bookingsToEvents(trip.bookings ?? [], {
      tripName: trip.destination,
    });
    if (!events.length) {
      return res.status(400).json({
        error: 'Nothing to export yet - add dates to the checklist first.',
      });
    }

    const ics = buildCalendar(events, {
      name: `${trip.destination} bookings`,
    });
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="trip-${req.params.id}-bookings.ics"`
    );
    return res.send(ics);
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------------ *
 * GET /api/trips/:id
 *
 * LAST: a bare ':id' route would otherwise swallow '/calendar.ics'.
 * ------------------------------------------------------------------ */

router.get('/:id', async (req, res, next) => {
  if (!isConnected()) {
    return res
      .status(503)
      .json({ error: 'MongoDB is not connected, so saved trips are unavailable.' });
  }

  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid trip id.' });
  }

  try {
    const trip = await Trip.findById(req.params.id).lean();
    if (!trip) return res.status(404).json({ error: 'Trip not found.' });

    return res.json({ ...trip, id: trip._id.toString(), _id: undefined });
  } catch (err) {
    return next(err);
  }
});

export default router;
export { todayISO };
