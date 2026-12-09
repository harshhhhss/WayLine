/**
 * POST /api/trips/insights
 *
 * Analysis of an itinerary the client already holds: why the days are in
 * the order they are, a wet-weather rearrangement, and where to stay.
 *
 * WHY THIS IS A ROUTE RATHER THAN CLIENT CODE
 * Every number it returns is computed with the optimizer's own distance and
 * travel-time functions, imported from it. Reimplementing those in the
 * browser would create a second definition of "how long does this take",
 * and the two would drift - which is exactly the bug class the reschedule
 * route was created to avoid.
 *
 * Pure and cheap: no model call, no network, no database.
 */

import { Router } from 'express';

import { analyseTrip } from '../services/insights.js';
import { validateRescheduleRequest } from './reschedule.js';
import { scheduleDays } from '../services/optimizer.js';

const router = Router();

router.post('/insights', (req, res) => {
  const { errors, value } = validateRescheduleRequest(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  // Schedule first so the analysis sees the same ordering the user sees.
  const scheduled = scheduleDays(value.days.map((day) => day.places));
  const days = scheduled.days.map((day, index) => ({
    ...day,
    day: day.day,
    city: value.days[index].city || undefined,
    date: value.days[index].date || null,
  }));

  return res.json(analyseTrip({ itinerary: { days } }));
});

export default router;
