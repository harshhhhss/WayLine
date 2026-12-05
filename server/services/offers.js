/**
 * Sorting and filtering for transport offers.
 *
 * Pure functions over a normalized Offer[]. No I/O, no provider knowledge -
 * the registry has already flattened everything into one comparable shape, and
 * this module only ever reorders or removes.
 *
 * A note on missing values: offers legitimately lack a price (the LLM was not
 * confident) or a time. Those offers must never silently win a "cheapest"
 * sort, so anything with a missing sort key is pushed to the end rather than
 * treated as zero.
 */

import { finiteNumber } from './providers/types.js';

export const SORTS = ['cheapest', 'fastest', 'best'];

/** Relative weight of price vs duration in the "best value" score. */
const VALUE_WEIGHT_PRICE = 0.6;
const VALUE_WEIGHT_DURATION = 0.4;

/** Stable tiebreak so equal offers never reshuffle between renders. */
function tiebreak(a, b) {
  return (
    String(a.departTime ?? '').localeCompare(String(b.departTime ?? '')) ||
    String(a.id).localeCompare(String(b.id))
  );
}

/** Comparator that keeps offers missing `key` at the end, in both directions. */
function byNumberAsc(key) {
  return (a, b) => {
    const av = a[key];
    const bv = b[key];
    const aMissing = !Number.isFinite(av);
    const bMissing = !Number.isFinite(bv);
    if (aMissing && bMissing) return tiebreak(a, b);
    if (aMissing) return 1;
    if (bMissing) return -1;
    return av - bv || tiebreak(a, b);
  };
}

/**
 * Min-max normalize a field to [0, 1] across the set.
 * Returns a function; offers missing the field score 1 (worst).
 */
function normalizer(offers, key) {
  const values = offers
    .map((offer) => offer[key])
    .filter((value) => Number.isFinite(value));

  if (!values.length) return () => 0;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;

  return (offer) => {
    const value = offer[key];
    if (!Number.isFinite(value)) return 1;
    return span === 0 ? 0 : (value - min) / span;
  };
}

/**
 * "Best value": the offer closest to being both cheap and quick, scored
 * against the rest of the set. Lower is better.
 */
export function valueScore(offers) {
  const priceOf = normalizer(offers, 'priceINR');
  const durationOf = normalizer(offers, 'durationMin');
  return (offer) =>
    priceOf(offer) * VALUE_WEIGHT_PRICE +
    durationOf(offer) * VALUE_WEIGHT_DURATION;
}

/**
 * @param {Array<object>} offers
 * @param {'cheapest'|'fastest'|'best'} sort
 * @returns {Array<object>} a new, sorted array
 */
export function sortOffers(offers, sort = 'best') {
  const list = Array.isArray(offers) ? [...offers] : [];

  if (sort === 'cheapest') return list.sort(byNumberAsc('priceINR'));
  if (sort === 'fastest') return list.sort(byNumberAsc('durationMin'));

  const score = valueScore(list);
  return list.sort((a, b) => score(a) - score(b) || tiebreak(a, b));
}

/** "HH:MM" -> minutes since midnight, or null. */
function clockToMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Departure minute-of-day for an offer, or null when it has no time. */
function departureMinuteOfDay(offer) {
  if (typeof offer.departTime !== 'string') return null;
  return clockToMinutes(offer.departTime.slice(11, 16));
}

/**
 * @typedef {object} OfferFilters
 * @property {string[]} [modes]      keep only these modes
 * @property {number}   [maxPrice]   INR per person; offers with no price are kept
 * @property {string}   [departFrom] "HH:MM" earliest departure
 * @property {string}   [departTo]   "HH:MM" latest departure
 * @property {string[]} [sources]    keep only these source badges
 */

/**
 * Apply filters. Anything absent from `filters` is simply not applied.
 *
 * Offers with no price survive a `maxPrice` filter on purpose: "under 2000"
 * should not quietly delete the services whose fare we honestly do not know.
 *
 * @param {Array<object>} offers
 * @param {OfferFilters} filters
 * @returns {Array<object>}
 */
export function filterOffers(offers, filters = {}) {
  const list = Array.isArray(offers) ? offers : [];
  const { modes, maxPrice, departFrom, departTo, sources } = filters;

  const modeSet =
    Array.isArray(modes) && modes.length ? new Set(modes) : null;
  const sourceSet =
    Array.isArray(sources) && sources.length ? new Set(sources) : null;

  const from = clockToMinutes(departFrom);
  const to = clockToMinutes(departTo);
  // finiteNumber, not Number(): Number(null) is 0, which would turn "no price
  // cap" into a zero cap and filter out every offer that has a price.
  const cap = finiteNumber(maxPrice);

  return list.filter((offer) => {
    if (modeSet && !modeSet.has(offer.mode)) return false;
    if (sourceSet && !sourceSet.has(offer.source)) return false;

    if (cap !== null && Number.isFinite(offer.priceINR) && offer.priceINR > cap) {
      return false;
    }

    if (from !== null || to !== null) {
      const depart = departureMinuteOfDay(offer);
      // No departure time means no window to compare against: keep it.
      if (depart !== null) {
        // A window that wraps midnight (22:00-06:00) is treated as a union.
        if (from !== null && to !== null && from > to) {
          if (depart < from && depart > to) return false;
        } else {
          if (from !== null && depart < from) return false;
          if (to !== null && depart > to) return false;
        }
      }
    }

    return true;
  });
}

/** Filter then sort, the order the API always wants. */
export function selectOffers(offers, { sort = 'best', ...filters } = {}) {
  return sortOffers(filterOffers(offers, filters), sort);
}

/** The cheapest offer that actually has a price, or null. */
export function cheapestPriced(offers) {
  const priced = (Array.isArray(offers) ? offers : []).filter((offer) =>
    Number.isFinite(offer.priceINR)
  );
  if (!priced.length) return null;
  return priced.sort(byNumberAsc('priceINR'))[0];
}

export default { sortOffers, filterOffers, selectOffers, cheapestPriced };
