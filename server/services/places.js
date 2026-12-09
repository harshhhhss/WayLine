/**
 * Turns whatever the LLM returned into a trustworthy list of places.
 *
 * Nothing downstream of here is allowed to assume the model behaved: every
 * field is coerced, clamped or the entry is dropped.
 */

import { haversineKm, medianPoint } from '../utils/geo.js';

/** Entries farther than this from the median location are treated as hallucinations. */
export const MAX_KM_FROM_MEDIAN = 60;

/** Two places this close together are considered the same place. */
const DUPLICATE_RADIUS_KM = 0.05;

const COST_BY_BUDGET = { low: 5, medium: 15, high: 40 };

export const MIN_DURATION_MIN = 30;
export const MAX_DURATION_MIN = 240;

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

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function validCoordinate(lat, lng) {
  if (lat === null || lng === null) return false;
  if (lat < -90 || lat > 90) return false;
  if (lng < -180 || lng > 180) return false;
  // Null Island: almost always a placeholder rather than a real place.
  if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) return false;
  return true;
}

/** Normalise one raw entry, or return null if it is unusable. */
export function normalizePlace(raw, { budget = 'medium', suggestedIndex = null } = {}) {
  if (!raw || typeof raw !== 'object') return null;

  const name = cleanString(raw.name ?? raw.place ?? raw.title);
  if (!name) return null;

  const lat = finiteNumber(raw.lat ?? raw.latitude);
  const lng = finiteNumber(raw.lng ?? raw.lon ?? raw.longitude);
  if (!validCoordinate(lat, lng)) return null;

  const durationRaw = finiteNumber(raw.durationMin ?? raw.duration);
  const durationMin = Math.round(
    clamp(durationRaw ?? 90, MIN_DURATION_MIN, MAX_DURATION_MIN)
  );

  const priorityRaw = finiteNumber(raw.priority);
  const priority = Math.round(clamp(priorityRaw ?? 3, 1, 5));

  const costRaw = finiteNumber(raw.estCost ?? raw.cost ?? raw.price);
  const estCost =
    Math.round(
      clamp(costRaw ?? COST_BY_BUDGET[budget] ?? 15, 0, 10_000) * 100
    ) / 100;

  return {
    name,
    category: cleanString(raw.category ?? raw.type, 'Attraction'),
    lat,
    lng,
    durationMin,
    priority,
    estCost,
    description: cleanString(raw.description ?? raw.summary, '').slice(0, 300),
    /**
     * The name the place carries locally and in OpenStreetMap.
     *
     * Kept because gazetteer search is monolingual: "Hallstatt Salt Mine"
     * matches nothing, while "Salzwelten Hallstatt" resolves immediately.
     * Empty when the model had nothing to add, or was unsure.
     */
    localName: cleanString(raw.localName ?? raw.local_name, '').slice(0, 160),
    /**
     * Where this place sat in the model's own list, before anything
     * reordered it.
     *
     * Pure metadata - nothing reads it to make a decision. It exists so the
     * trip page can answer "why this order?" with a real number: the route
     * as suggested, against the route as optimized, over the same stops.
     * Without it the only available baselines are random or arbitrary, and
     * a "saved you 40 minutes" claim measured against an arbitrary baseline
     * is exactly the kind of invented number this product exists to avoid.
     */
    suggestedIndex: Number.isInteger(suggestedIndex) ? suggestedIndex : null,
  };
}

function dedupe(places) {
  const kept = [];
  const seenNames = new Set();

  for (const place of places) {
    const nameKey = place.name.toLowerCase();
    if (seenNames.has(nameKey)) continue;

    const nearDuplicate = kept.some(
      (existing) => haversineKm(existing, place) < DUPLICATE_RADIUS_KM
    );
    if (nearDuplicate) continue;

    seenNames.add(nameKey);
    kept.push(place);
  }

  return kept;
}

/**
 * Full sanitation pass.
 * @returns {{places: Array<object>, stats: object}}
 */
export function sanitizePlaces(rawList, { budget = 'medium' } = {}) {
  const received = Array.isArray(rawList) ? rawList.length : 0;
  const list = Array.isArray(rawList) ? rawList : [];

  const normalized = [];
  list.forEach((raw, index) => {
    const place = normalizePlace(raw, { budget, suggestedIndex: index });
    if (place) normalized.push(place);
  });
  const droppedInvalid = received - normalized.length;

  // Hallucination guard: keep only what sits near the median location.
  const anchor = medianPoint(normalized);
  const nearby = anchor
    ? normalized.filter(
        (place) => haversineKm(anchor, place) <= MAX_KM_FROM_MEDIAN
      )
    : [];
  const droppedFarAway = normalized.length - nearby.length;

  const places = dedupe(nearby);
  const droppedDuplicates = nearby.length - places.length;

  return {
    places,
    stats: {
      received,
      kept: places.length,
      droppedInvalid,
      droppedFarAway,
      droppedDuplicates,
      anchor,
    },
  };
}

export default sanitizePlaces;
