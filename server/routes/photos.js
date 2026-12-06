/**
 * Photographs for a place.
 *
 * Like the autocomplete route, this one never returns an error status. A
 * missing photograph is an ordinary outcome - the article may not exist, or
 * its lead image may be non-free - and the client draws a colour block in
 * that case. Returning 404 or 503 here would just mean every caller had to
 * special-case a situation that is not exceptional.
 */

import { Router } from 'express';

import { findPlacePhoto, findCommonsFile } from '../services/photos.js';

const router = Router();

const MAX_QUERY = 160;

/*
 * A day in the browser cache, and a week at any shared cache.
 *
 * These URLs point at upload.wikimedia.org and are content-addressed by
 * filename and width, so they are stable for as long as nobody replaces the
 * file on Commons. Caching hard is both faster for us and politer to
 * Wikimedia, who ask that clients not re-request unchanged media.
 */
const CACHE_HEADER = 'public, max-age=86400, s-maxage=604800';

/**
 * GET /api/photos?place=Kyoto&w=640
 * GET /api/photos?file=File:Kinkakuji.jpg&w=1280
 *
 * Always 200. `photo` is either an object carrying url, author and licence,
 * or null. `w` is snapped to a Commons render bucket by the service - see the
 * note on WIDTHS there about why asking for an arbitrary width is costly.
 */
router.get('/', async (req, res) => {
  const place = typeof req.query.place === 'string' ? req.query.place.trim() : '';
  const file = typeof req.query.file === 'string' ? req.query.file.trim() : '';
  const width = Number.parseInt(req.query.w, 10) || undefined;

  if (!place && !file) {
    return res.json({ photo: null, reason: 'no-query' });
  }

  try {
    const photo = file
      ? await findCommonsFile(file.slice(0, MAX_QUERY), { width })
      : await findPlacePhoto(place.slice(0, MAX_QUERY), { width });

    if (photo) res.setHeader('Cache-Control', CACHE_HEADER);
    return res.json({ photo: photo || null, reason: photo ? 'ok' : 'none' });
  } catch (err) {
    // findPlacePhoto already swallows upstream failures; belt and braces.
    console.warn(`[photos] route failed: ${err.message}`);
    return res.json({ photo: null, reason: 'unavailable' });
  }
});

export default router;
