/**
 * The public API, v1.
 *
 * Mounted at /v1. Authenticated with an API key, never with a session -
 * see middleware/tenant.js.
 *
 * TWO THINGS THAT MAKE THIS DIFFERENT FROM THE INTERNAL ROUTES
 *
 * 1. The response shape is a CONTRACT. Internal routes may change with
 *    the client that calls them; this one is integrated against by other
 *    people's code, so it is versioned, documented in openapi.json, and
 *    shaped deliberately rather than by whatever the planner happened to
 *    return. `toPublicItinerary` below is that boundary.
 *
 * 2. Every stop carries its PROVENANCE, and the itinerary carries a
 *    verification score. That is the product's whole claim, and an API
 *    that returned a plan without saying which parts were checked would be
 *    selling the one thing Wayline does not do.
 */

import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

import { config } from '../config/index.js';
import { requireApiKey } from '../middleware/tenant.js';
import { getStore } from '../stores/index.js';
import { record, costOf } from '../services/metering.js';
import { buildPlan, mapPlanError, validatePlanRequest } from './trips.js';
import { isLlmConfigured } from '../services/llm/index.js';
import { isConnected } from '../db.js';
import { openApiDocument } from '../docs/openapi.js';

const router = Router();

/* ------------------------------------------------------------------ *
 * Rate limiting, per key
 * ------------------------------------------------------------------ */

/**
 * Keyed by API key rather than IP.
 *
 * An agency integrating this calls from a handful of servers, so an
 * IP-keyed limit would be shared by every one of their customers at once.
 * The key is the tenant, and the tenant is what should be limited.
 */
const perKeyLimiter = rateLimit({
  windowMs: config.RATE_LIMIT_WINDOW_MS,
  limit: Math.max(5, Math.ceil(config.RATE_LIMIT_MAX / 6)),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) =>
    req.auth?.keyId ? `key:${req.auth.keyId}` : `ip:${ipKeyGenerator(req.ip)}`,
  message: {
    error: 'Rate limit exceeded for this API key.',
    docs: '/v1/openapi.json',
  },
});

/* ------------------------------------------------------------------ *
 * The response contract
 * ------------------------------------------------------------------ */

/**
 * Turn an internal plan into the documented v1 shape.
 *
 * Explicit field-by-field, not a spread. A spread would mean any field
 * added internally leaks into a published contract, and removing it later
 * is a breaking change for somebody.
 */
export function toPublicItinerary(plan, { id = null } = {}) {
  const geo = plan?.meta?.geocoding || {};

  const stop = (s) => ({
    name: s.name,
    localName: s.localName || null,
    category: s.category || null,
    startTime: s.startTime,
    endTime: s.endTime,
    durationMinutes: s.durationMin,
    travelFromPreviousMinutes: s.travelFromPrevMin ?? 0,
    location: { lat: s.lat, lng: s.lng },
    estimatedCost: s.estCost ?? 0,
    /*
     * The provenance of this one stop. The whole point of the product, so
     * it is a first-class part of the contract rather than a detail.
     */
    verification: {
      status: s.geo?.status ?? 'unchecked',
      verified: s.geo?.status === 'confirmed' || s.geo?.status === 'corrected',
      source: s.geo?.provider ?? null,
      matchedName: s.geo?.matchedName || null,
      movedKm: Number.isFinite(s.geo?.movedKm) ? s.geo.movedKm : null,
      note: s.geo?.reason || null,
    },
  });

  return {
    id,
    destination: plan.destination,
    days: plan.days,
    startDate: plan.startDate || null,
    endDate: plan.endDate || null,
    travellers: plan.travellers,
    pace: plan.pace,
    budget: plan.budget,
    interests: plan.interests || [],

    /** The headline claim, with its denominator. */
    verificationScore: {
      verified: geo.verified ?? 0,
      total: geo.total ?? 0,
      confirmed: geo.confirmed ?? 0,
      corrected: geo.corrected ?? 0,
      unconfirmed: geo.unconfirmed ?? 0,
      unchecked: geo.unchecked ?? 0,
    },

    summary: {
      stops: plan.summary?.totalStops ?? 0,
      distanceKm: plan.summary?.totalDistanceKm ?? 0,
      travelMinutes: plan.summary?.totalTravelMin ?? 0,
      estimatedCost: plan.summary?.totalCost ?? 0,
      currency: 'INR',
    },

    itinerary: (plan.itinerary?.days || []).map((day) => ({
      day: day.day,
      date: day.date || null,
      city: day.city || null,
      endsAt: day.endTime || null,
      distanceKm: day.distanceKm ?? 0,
      stops: (day.stops || []).filter((s) => s.type === 'stop').map(stop),
      lunch: day.lunch
        ? { startTime: day.lunch.startTime, endTime: day.lunch.endTime }
        : null,
    })),

    unscheduled: (plan.itinerary?.unscheduled || []).map((p) => ({
      name: p.name,
      reason: p.reason || null,
    })),

    /*
     * Stated in every response, not buried in the docs. An integrator
     * rendering these numbers in their own UI needs to know they are
     * estimates, and the only way to be sure they saw it is to put it in
     * the payload.
     */
    disclaimer:
      'Times, distances and costs are estimates, not quotes. Opening hours ' +
      'and availability are not checked. Only places marked verified were ' +
      'found in OpenStreetMap.',
  };
}

/* ------------------------------------------------------------------ *
 * Health and docs - unauthenticated on purpose
 * ------------------------------------------------------------------ */

/**
 * GET /v1/health
 *
 * No API key required: a load balancer and an integrator's monitoring
 * both need it, and it carries nothing sensitive - no provider names, no
 * configuration, no secret values. Just whether the service can plan.
 */
router.get('/health', (req, res) => {
  const ready = isLlmConfigured();

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'degraded',
    version: 'v1',
    planning: ready ? 'available' : 'unavailable',
    persistence: isConnected() ? 'durable' : 'ephemeral',
    timestamp: new Date().toISOString(),
  });
});

/** GET /v1/openapi.json - the machine-readable contract. */
router.get('/openapi.json', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(openApiDocument());
});

/* ------------------------------------------------------------------ *
 * Itineraries
 * ------------------------------------------------------------------ */

router.use(requireApiKey(), perKeyLimiter);

/**
 * POST /v1/itineraries
 *
 * Synchronous: plans, verifies and schedules, then returns the result.
 * A plan takes seconds rather than milliseconds, which is why the
 * documented timeout guidance is 60s and why the streaming endpoint
 * exists internally for the first-party client.
 */
router.post('/itineraries', async (req, res, next) => {
  const started = Date.now();

  try {
    /*
     * Validated with the SAME validator the internal route uses. A second
     * validation path for the public API would be a second set of limits
     * to keep in step, and the public one is where hostile input arrives.
     */
    /*
     * Documented defaults, applied at the API boundary.
     *
     * The internal validator requires budget and pace because the
     * first-party form always sends them. A published API should not: an
     * integrator reading openapi.json sees only `cities` marked required,
     * and that promise has to be true. Defaulting here keeps the shared
     * validator - and its limits - exactly as the internal route has them.
     */
    const withDefaults = {
      budget: 'medium',
      pace: 'balanced',
      travellers: 2,
      interests: [],
      ...(req.body || {}),
    };

    const { errors, value } = validatePlanRequest(withDefaults);
    if (errors.length) {
      return res.status(400).json({
        error: 'Invalid request.',
        details: errors,
        docs: '/v1/openapi.json',
        requestId: req.id,
      });
    }

    const plan = await buildPlan(value);

    const store = getStore();
    const saved = await store.saveTrip({ orgId: req.auth.orgId, trip: plan });

    const body = toPublicItinerary(plan, { id: saved.id });

    record({
      orgId: req.auth.orgId,
      keyId: req.auth.keyId,
      operation: 'itinerary.create',
      ok: true,
      ms: Date.now() - started,
      environment: req.auth.environment,
      cost: costOf(plan),
    });

    res.setHeader('Location', `/v1/itineraries/${saved.id}`);
    return res.status(201).json(body);
  } catch (error) {
    record({
      orgId: req.auth.orgId,
      keyId: req.auth.keyId,
      operation: 'itinerary.create',
      ok: false,
      ms: Date.now() - started,
      environment: req.auth.environment,
    });

    const mapped = mapPlanError(error);
    if (mapped) {
      return res.status(mapped.status).json({
        error: mapped.error,
        details: mapped.details,
        requestId: req.id,
      });
    }
    return next(error);
  }
});

/**
 * GET /v1/itineraries/:id
 *
 * The store enforces the tenant scope, so a key from one organization
 * cannot read another's itinerary even if it guesses the id - and a 404
 * rather than a 403, because "exists but not yours" is itself information.
 */
router.get('/itineraries/:id', async (req, res, next) => {
  const started = Date.now();

  try {
    const found = await getStore().findTrip(req.auth.orgId, req.params.id);

    record({
      orgId: req.auth.orgId,
      keyId: req.auth.keyId,
      operation: 'itinerary.read',
      ok: Boolean(found),
      ms: Date.now() - started,
      environment: req.auth.environment,
    });

    if (!found) {
      return res.status(404).json({ error: 'No such itinerary.', requestId: req.id });
    }

    return res.json(toPublicItinerary(found.trip, { id: found.id }));
  } catch (error) {
    return next(error);
  }
});

/** GET /v1/itineraries - the organization's own, newest first. */
router.get('/itineraries', async (req, res, next) => {
  const started = Date.now();

  try {
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const rows = await getStore().listTrips(req.auth.orgId, { limit });

    record({
      orgId: req.auth.orgId,
      keyId: req.auth.keyId,
      operation: 'itinerary.list',
      ok: true,
      ms: Date.now() - started,
      environment: req.auth.environment,
    });

    return res.json({
      itineraries: rows.map((row) => ({
        id: row.id,
        destination: row.trip?.destination,
        days: row.trip?.days,
        createdAt: row.createdAt,
        verificationScore: {
          verified: row.trip?.meta?.geocoding?.verified ?? 0,
          total: row.trip?.meta?.geocoding?.total ?? 0,
        },
      })),
      limit,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
