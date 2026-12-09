/**
 * POST /api/trips/tweak
 *
 * Change a plan by describing the change in a sentence.
 *
 * The model proposes OPERATIONS; this route validates them against the plan
 * that exists, applies them deterministically, verifies anything newly
 * added through the same geocoder gate as every other stop, reschedules
 * with the same optimizer, and returns a diff of what actually happened.
 *
 * Nothing here trusts the model with a time, a coordinate or a verification
 * status. See services/tweak.js for why that division is the whole design.
 *
 * The response carries BOTH the new itinerary and the diff, and the client
 * keeps the previous one for undo - so a tweak is always reviewable and
 * always reversible without a second round trip.
 */

import { Router } from 'express';

import { scheduleDays } from '../services/optimizer.js';
import { geocodePlaces } from '../services/geocode.js';
import { generateJson } from '../services/gemini.js';
import { proposeTweak } from '../services/llm/index.js';
import { config } from '../config/index.js';
import { createLogger } from '../services/logger.js';
import { validateRescheduleRequest } from './reschedule.js';
import {
  buildTweakPrompt,
  parseTweakResponse,
  applyOperations,
  diffItineraries,
} from '../services/tweak.js';

const router = Router();
const log = createLogger({ module: 'tweak-route' });

const MAX_INSTRUCTION = 400;

/** Scheduled days -> the {places} shape applyOperations and the optimizer use. */
function toPlaceDays(days) {
  return days.map((day) => ({
    city: day.city,
    date: day.date,
    cityIndex: day.cityIndex,
    day: day.day,
    places: (day.stops || []).filter((stop) => stop.type === 'stop'),
  }));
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

function schedule(placeDays) {
  const scheduled = scheduleDays(placeDays.map((day) => day.places));
  return scheduled.days.map((day, index) => ({
    ...day,
    city: placeDays[index].city || undefined,
    date: placeDays[index].date || null,
    cityIndex: placeDays[index].cityIndex ?? undefined,
  }));
}

router.post('/tweak', async (req, res) => {
  const instruction =
    typeof req.body?.instruction === 'string'
      ? req.body.instruction.replace(/\s+/g, ' ').trim().slice(0, MAX_INSTRUCTION)
      : '';

  if (instruction.length < 3) {
    return res.status(400).json({
      error: 'Say what you would like changed.',
    });
  }

  const { errors, value } = validateRescheduleRequest(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  const destination =
    typeof req.body?.destination === 'string'
      ? req.body.destination.slice(0, 120)
      : '';

  // The "before" picture, scheduled the same way the "after" will be, so
  // the diff compares like with like rather than comparing a stored plan
  // against a freshly scheduled one.
  const beforeDays = schedule(value.days);

  /* ------------------------- ask the model ------------------------- */

  let proposal;
  try {
    /*
     * An adapter may implement tweaks directly - the deterministic one
     * does, so the feature works with no key, which is what CI and a
     * keyless demo need. Otherwise we take the normal path: build a
     * prompt and ask the model.
     */
    const direct = await proposeTweak({ instruction, days: beforeDays, destination });

    const payload =
      direct ??
      (await generateJson({
        prompt: buildTweakPrompt({
          days: beforeDays,
          instruction,
          destination,
        }),
      }));

    proposal = parseTweakResponse(payload);
  } catch (error) {
    log.warn('tweak model call failed', { error: error.message });
    return res.status(502).json({
      error:
        'The model could not be reached, so nothing was changed. Your plan is untouched.',
    });
  }

  if (proposal.refusal) {
    return res.json({
      refusal: proposal.refusal,
      applied: [],
      skipped: [],
      diff: null,
      itinerary: null,
    });
  }

  if (!proposal.operations.length) {
    return res.json({
      refusal:
        'That did not map onto a change this plan can make. Try naming a stop, or a day.',
      applied: [],
      skipped: [],
      diff: null,
      itinerary: null,
    });
  }

  /* ------------------------ apply, then verify ---------------------- */

  const placeDays = toPlaceDays(beforeDays);
  const { days: editedDays, applied, skipped, additions } = applyOperations(
    placeDays,
    proposal.operations
  );

  /*
   * Added places go through the same gate as every other stop.
   *
   * This is the line that keeps the product honest: a place the model
   * invented in response to "add a nice cafe nearby" will fail to geocode
   * and arrive marked `unconfirmed`, exactly as it would have done during
   * planning. It is NOT silently dropped - the user asked for it - but it
   * is never presented as verified.
   */
  const verifiedAdditions = [];

  if (additions.length) {
    const anchorStop = placeDays
      .flatMap((day) => day.places)
      .find((stop) => Number.isFinite(stop.lat));

    const candidates = additions.map(({ operation }) => ({
      name: operation.name,
      localName: operation.localName || '',
      category: operation.category || 'Attraction',
      durationMin: operation.minutes || 60,
      priority: 3,
      estCost: 0,
      description: '',
      // No coordinates. The model is not permitted to supply them, and the
      // geocoder is what decides where this is.
      lat: anchorStop?.lat ?? null,
      lng: anchorStop?.lng ?? null,
    }));

    try {
      const geocoded = await geocodePlaces(candidates, {
        destination,
        anchor: anchorStop ? { lat: anchorStop.lat, lng: anchorStop.lng } : null,
      });

      geocoded.places.forEach((place, index) => {
        const target = editedDays[additions[index].dayIndex];
        if (!target) return;
        target.places.push(place);
        verifiedAdditions.push({
          name: place.name,
          status: place.geo?.status ?? 'unchecked',
        });
      });
    } catch (error) {
      log.warn('could not verify an added place', { error: error.message });
      for (const { operation } of additions) {
        skipped.push({
          operation,
          reason: `"${operation.name}" could not be looked up, so it was not added.`,
        });
      }
    }
  }

  /* --------------------------- reschedule --------------------------- */

  const afterDays = schedule(editedDays);
  const diff = diffItineraries({ days: beforeDays }, { days: afterDays });

  log.info('tweak applied', {
    instruction,
    operations: proposal.operations.length,
    applied: applied.length,
    skipped: skipped.length,
    changed: !diff.empty,
  });

  return res.json({
    summary: proposal.summary || '',
    applied: applied.map((entry) => ({ op: entry.operation.op, name: entry.name })),
    skipped: skipped.map((entry) => ({
      op: entry.operation.op,
      name: entry.operation.name,
      reason: entry.reason,
    })),
    additions: verifiedAdditions,
    diff,
    itinerary: {
      days: afterDays,
      unscheduled: value.unscheduled.map((place) => ({
        type: 'stop',
        ...place,
        reason: 'Removed from the plan',
      })),
    },
    summaryStats: summarize(afterDays),
    model: config.LLM_PROVIDER,
  });
});

export default router;
