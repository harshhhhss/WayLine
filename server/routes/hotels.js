/**
 * "Where to stay" - search stays near a point and pick the best base.
 *
 * Search and compare only. Every offer deep-links to the provider's own site.
 * Nightly rates from OpenStreetMap are budget-tier estimates, never quotes -
 * each one says so in its own `priceBasis`.
 */

import { Router } from 'express';

import { searchHotels } from '../services/providers/index.js';
import {
  filterHotels,
  pickBases,
  rankBases,
  sortHotels,
  HOTEL_SORTS,
  allStops,
  stopsOf,
} from '../services/stay.js';
import { hasAffiliate } from '../services/providers/deeplinks.js';
import { isDateString, daysBetween } from '../services/providers/time.js';

const router = Router();

const MAX_GUESTS = 16;
const MAX_ROOMS = 8;
const BUDGETS = ['low', 'medium', 'high'];

function cleanName(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function validateHotelRequest(body = {}) {
  const errors = [];

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.push('lat must be a number between -90 and 90.');
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    errors.push('lng must be a number between -180 and 180.');
  }

  const checkIn = cleanName(body.checkIn);
  const checkOut = cleanName(body.checkOut);
  if (checkIn && !isDateString(checkIn)) {
    errors.push('checkIn must be a date in YYYY-MM-DD form.');
  }
  if (checkOut && !isDateString(checkOut)) {
    errors.push('checkOut must be a date in YYYY-MM-DD form.');
  }
  if (isDateString(checkIn) && isDateString(checkOut)) {
    const nights = daysBetween(checkIn, checkOut);
    if (nights !== null && nights < 1) {
      errors.push('checkOut must be at least one day after checkIn.');
    }
  }

  let guests = 2;
  if (body.guests !== undefined && body.guests !== null && body.guests !== '') {
    const n = Number(body.guests);
    if (!Number.isInteger(n) || n < 1 || n > MAX_GUESTS) {
      errors.push(`guests must be a whole number between 1 and ${MAX_GUESTS}.`);
    } else {
      guests = n;
    }
  }

  let rooms = 1;
  if (body.rooms !== undefined && body.rooms !== null && body.rooms !== '') {
    const n = Number(body.rooms);
    if (!Number.isInteger(n) || n < 1 || n > MAX_ROOMS) {
      errors.push(`rooms must be a whole number between 1 and ${MAX_ROOMS}.`);
    } else {
      rooms = n;
    }
  }

  const budget = cleanName(body.budget).toLowerCase() || 'medium';
  if (!BUDGETS.includes(budget)) {
    errors.push(`budget must be one of: ${BUDGETS.join(', ')}.`);
  }

  const sort = cleanName(body.sort).toLowerCase() || 'best';
  if (!HOTEL_SORTS.includes(sort)) {
    errors.push(`sort must be one of: ${HOTEL_SORTS.join(', ')}.`);
  }

  let minStars = null;
  if (body.minStars !== undefined && body.minStars !== null && body.minStars !== '') {
    const n = Number(body.minStars);
    if (!Number.isFinite(n) || n < 1 || n > 5) {
      errors.push('minStars must be between 1 and 5.');
    } else {
      minStars = n;
    }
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

  let tiers = null;
  if (body.tiers !== undefined && body.tiers !== null) {
    if (!Array.isArray(body.tiers)) {
      errors.push('tiers must be an array.');
    } else {
      const unknown = body.tiers.filter(
        (tier) => !BUDGETS.includes(String(tier).toLowerCase())
      );
      if (unknown.length) {
        errors.push(`unknown tiers: ${unknown.join(', ')}.`);
      } else if (body.tiers.length) {
        tiers = [...new Set(body.tiers.map((t) => String(t).toLowerCase()))];
      }
    }
  }

  let radiusKm = 5;
  if (body.radiusKm !== undefined && body.radiusKm !== null && body.radiusKm !== '') {
    const n = Number(body.radiusKm);
    if (!Number.isFinite(n) || n < 0.5 || n > 25) {
      errors.push('radiusKm must be between 0.5 and 25.');
    } else {
      radiusKm = n;
    }
  }

  // The day structure the best-base pick is scored against. Optional: without
  // it we can still list stays, just not recommend a base.
  const days = Array.isArray(body.days) ? body.days : [];

  return {
    errors,
    value: {
      lat,
      lng,
      checkIn,
      checkOut,
      guests,
      rooms,
      budget,
      sort,
      minStars,
      maxPrice,
      tiers,
      radiusKm,
      city: cleanName(body.city).slice(0, 120),
      dayNumber: Number.isInteger(Number(body.dayNumber))
        ? Number(body.dayNumber)
        : null,
      days,
    },
  };
}

/* ------------------------------------------------------------------ *
 * POST /api/hotels/search
 * ------------------------------------------------------------------ */

router.post('/search', async (req, res, next) => {
  const { errors, value } = validateHotelRequest(req.body);
  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  const {
    lat,
    lng,
    checkIn,
    checkOut,
    guests,
    rooms,
    budget,
    sort,
    radiusKm,
    city,
    dayNumber,
    days,
  } = value;

  try {
    const result = await searchHotels({
      lat,
      lng,
      checkIn,
      checkOut,
      guests,
      rooms,
      budget,
      city,
      radiusKm,
    });

    // Score against the stops this stay has to serve: one day's stops when a
    // day is named, otherwise the whole trip's.
    const scoreAgainst =
      dayNumber !== null
        ? stopsOf(days.find((day) => day.day === dayNumber))
        : allStops(days);

    const ranked = rankBases(result.hotels, scoreAgainst);

    const filtered = filterHotels(ranked, {
      minStars: value.minStars,
      maxPrice: value.maxPrice,
      tiers: value.tiers,
    });

    const bases = pickBases(result.hotels, days);

    return res.json({
      city,
      checkIn,
      checkOut,
      guests,
      rooms,
      nights:
        isDateString(checkIn) && isDateString(checkOut)
          ? daysBetween(checkIn, checkOut)
          : null,
      hotels: sortHotels(filtered, sort),
      links: result.links,
      bestBase: dayNumber !== null
        ? bases.byDay.find((entry) => entry.day === dayNumber)?.base ?? null
        : bases.trip,
      bases,
      counts: {
        returned: filtered.length,
        beforeFilters: result.hotels.length,
      },
      sources: result.sources,
      providers: result.providers,
      affiliate: hasAffiliate(),
      // Say what this actually is, not what it usually is.
      disclaimer: result.sources.hasMock
        ? 'These are sample stays, not real places - no hotel provider is ' +
          'configured. Nightly rates are invented. Set HOTEL_PROVIDERS=osm ' +
          'for real places from OpenStreetMap.'
        : 'Stay data comes from OpenStreetMap; nightly rates are budget-tier ' +
          'estimates, not quotes. Check the real price on the provider site.',
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
