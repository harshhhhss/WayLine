/**
 * Destination autocomplete.
 *
 * A thin wrapper over the geocoder the planner already uses for
 * verification - same backends, same rate gate. Deliberately not a second
 * geocoding path, so what the box suggests is exactly what verification will
 * later be able to find.
 */

import { Router } from 'express';

import { suggestDestinations } from '../services/geocode.js';

const router = Router();

const MIN_QUERY = 2;
const MAX_QUERY = 120;
const MAX_LIMIT = 8;

/**
 * GET /api/places/suggest?q=kyo&limit=6
 *
 * Always 200 with a list, even an empty one: an autocomplete that returns
 * errors makes the field feel broken while someone is mid-word.
 */
router.get('/suggest', async (req, res) => {
  const raw = typeof req.query.q === 'string' ? req.query.q : '';
  const query = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);

  if (query.length < MIN_QUERY) {
    return res.json({ query, suggestions: [], reason: 'too-short' });
  }

  const limit = Math.min(
    MAX_LIMIT,
    Math.max(1, Number.parseInt(req.query.limit, 10) || 6)
  );

  try {
    const suggestions = await suggestDestinations(query, { limit });
    // A short cache is enough to stop a user retyping the same prefix from
    // hitting the upstream again, without holding stale data for long.
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({ query, suggestions });
  } catch (err) {
    // suggestDestinations already swallows upstream failures; this is a
    // belt-and-braces guard so the field never shows an error.
    console.warn(`[places] suggest failed for "${query}": ${err.message}`);
    return res.json({ query, suggestions: [], reason: 'unavailable' });
  }
});

export default router;
