/**
 * "Getting there" - search every configured transport provider.
 *
 * This endpoint searches and compares. It does not book, hold, reserve or take
 * payment: each offer carries a deepLink to the provider's own site, and that
 * is where a booking happens.
 */

import { Router } from 'express';

import { searchTransport } from '../services/providers/index.js';
import { selectOffers, SORTS } from '../services/offers.js';
import { TRANSPORT_MODES } from '../services/providers/types.js';
import { hasAffiliate } from '../services/providers/deeplinks.js';
import { isDateString, todayISO } from '../services/providers/time.js';
import { haversineKm } from '../utils/geo.js';

const router = Router();

const MAX_PASSENGERS = 12;
const CLOCK_RE = /^(\d{1,2}):(\d{2})$/;

function cleanName(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function validateTransportRequest(body = {}) {
  const errors = [];

  const from = cleanName(body.from);
  if (from.length < 2) errors.push('from must be at least 2 characters.');
  else if (from.length > 120) errors.push('from must be at most 120 characters.');

  const to = cleanName(body.to);
  if (to.length < 2) errors.push('to must be at least 2 characters.');
  else if (to.length > 120) errors.push('to must be at most 120 characters.');

  if (from && to && from.toLowerCase() === to.toLowerCase()) {
    errors.push('from and to must be different places.');
  }

  const date = cleanName(body.date);
  if (!isDateString(date)) {
    errors.push('date must be a date in YYYY-MM-DD form.');
  } else if (date < todayISO()) {
    errors.push('date must not be in the past.');
  }

  let modes = ['train', 'bus'];
  if (body.modes !== undefined && body.modes !== null) {
    if (!Array.isArray(body.modes)) {
      errors.push('modes must be an array.');
    } else {
      const unknown = body.modes.filter(
        (mode) => !TRANSPORT_MODES.includes(String(mode).toLowerCase())
      );
      if (unknown.length) {
        errors.push(
          `unknown modes: ${unknown.join(', ')}. Allowed: ${TRANSPORT_MODES.join(', ')}.`
        );
      } else if (body.modes.length) {
        modes = [...new Set(body.modes.map((m) => String(m).toLowerCase()))];
      }
    }
  }

  let passengers = 1;
  if (body.passengers !== undefined && body.passengers !== null && body.passengers !== '') {
    const n = Number(body.passengers);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PASSENGERS) {
      errors.push(`passengers must be a whole number between 1 and ${MAX_PASSENGERS}.`);
    } else {
      passengers = n;
    }
  }

  const sort = cleanName(body.sort).toLowerCase() || 'best';
  if (!SORTS.includes(sort)) {
    errors.push(`sort must be one of: ${SORTS.join(', ')}.`);
  }

  let maxPrice = null;
  if (body.maxPrice !== undefined && body.maxPrice !== null && body.maxPrice !== '') {
    const n = Number(body.maxPrice);
    if (!Number.isFinite(n) || n < 0) {
      errors.push('maxPrice must be a non-negative number of rupees.');
    } else {
      maxPrice = n;
    }
  }

  const departFrom = cleanName(body.departFrom);
  if (departFrom && !CLOCK_RE.test(departFrom)) {
    errors.push('departFrom must be a time in HH:MM form.');
  }
  const departTo = cleanName(body.departTo);
  if (departTo && !CLOCK_RE.test(departTo)) {
    errors.push('departTo must be a time in HH:MM form.');
  }

  // Optional: lets the mock provider produce sensible durations, and is used
  // to label how far apart the two places actually are.
  let distanceKm = null;
  const fromLat = Number(body.fromLat);
  const fromLng = Number(body.fromLng);
  const toLat = Number(body.toLat);
  const toLng = Number(body.toLng);
  if (
    [fromLat, fromLng, toLat, toLng].every(
      (n) => Number.isFinite(n) && n !== 0
    )
  ) {
    distanceKm = haversineKm(
      { lat: fromLat, lng: fromLng },
      { lat: toLat, lng: toLng }
    );
  }

  return {
    errors,
    value: {
      from,
      to,
      date,
      modes,
      passengers,
      sort,
      maxPrice,
      departFrom,
      departTo,
      distanceKm,
    },
  };
}

/* ------------------------------------------------------------------ *
 * POST /api/transport/search
 * ------------------------------------------------------------------ */

router.post('/search', async (req, res, next) => {
  const { errors, value } = validateTransportRequest(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  const { from, to, date, modes, passengers, sort, distanceKm } = value;

  try {
    // One search per mode, each isolated: a dead train provider must not cost
    // the user their bus results.
    const perMode = await Promise.all(
      modes.map(async (mode) => ({
        mode,
        result: await searchTransport({
          mode,
          from,
          to,
          date,
          passengers,
          distanceKm,
        }),
      }))
    );

    const offers = perMode.flatMap((entry) => entry.result.offers);
    const links = perMode.flatMap((entry) => entry.result.links);

    const providers = perMode.flatMap((entry) =>
      entry.result.providers.map((provider) => ({
        ...provider,
        mode: entry.mode,
      }))
    );

    const selected = selectOffers(offers, {
      sort,
      maxPrice: value.maxPrice,
      departFrom: value.departFrom,
      departTo: value.departTo,
    });

    return res.json({
      from,
      to,
      date,
      passengers,
      sort,
      modes,
      distanceKm:
        distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
      offers: selected,
      links,
      counts: {
        returned: selected.length,
        beforeFilters: offers.length,
        byMode: Object.fromEntries(
          perMode.map((entry) => [entry.mode, entry.result.offers.length])
        ),
      },
      sources: {
        hasLive: offers.some((offer) => offer.source === 'live'),
        hasEstimate: offers.some((offer) => offer.source === 'estimate'),
        hasMock: offers.some((offer) => offer.source === 'mock'),
      },
      providers,
      affiliate: hasAffiliate(),
      disclaimer:
        'We search and compare only - booking happens on the provider site. ' +
        'Prices and availability may change; confirm before you pay.',
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
