/**
 * What the trip costs.
 *
 * Four buckets - transport, stay, activities, food - summed per person and in
 * total, in INR. Every component records whether it was a live quote, an
 * estimate or sample data, because a total built from three estimates and one
 * live price must not be presented as a price.
 *
 * Pure arithmetic, no I/O - safe to unit test.
 *
 * Rounding rule: component subtotals are rounded to the rupee, and the total is
 * the sum of those rounded subtotals. The alternative - rounding the total
 * independently - lets the bars disagree with the figure above them by a rupee,
 * which looks like a bug to a user even when it is not.
 */

import { SOURCE_ESTIMATE, SOURCE_LIVE, SOURCE_MOCK } from './providers/types.js';

/** Daily food allowance per person, in INR, by budget tier. */
export const FOOD_PER_DAY_BY_BUDGET = { low: 400, medium: 1000, high: 2500 };

export const BUCKETS = ['transport', 'stay', 'activities', 'food'];

function toInt(value) {
  return Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0;
}

function positiveInt(value) {
  return Math.max(0, toInt(value));
}

/** The least trustworthy source in a set wins - mock < estimate < live. */
export function weakestSource(sources) {
  const list = (Array.isArray(sources) ? sources : []).filter(Boolean);
  if (!list.length) return null;
  if (list.includes(SOURCE_MOCK)) return SOURCE_MOCK;
  if (list.includes(SOURCE_ESTIMATE)) return SOURCE_ESTIMATE;
  return SOURCE_LIVE;
}

/**
 * Build one cost bucket.
 * @param {string} key
 * @param {number} perPerson  INR per person for the whole trip
 * @param {number} travellers
 * @param {string|null} source
 * @param {string} basis  human text explaining where the number came from
 */
function bucket(key, perPerson, travellers, source, basis) {
  const each = positiveInt(perPerson);
  return {
    key,
    perPerson: each,
    total: each * travellers,
    source,
    basis,
    estimated: source !== SOURCE_LIVE,
  };
}

/**
 * @typedef {object} CostInput
 * @property {Array<object>} [transportOffers]  selected offers, one per leg
 * @property {Array<object>} [stays]  [{pricePerNight, nights, rooms, source}]
 * @property {object} [itinerary]  {days:[{totalCost}]} - activity costs in INR
 * @property {number} [travellers]
 * @property {number} [days]
 * @property {'low'|'medium'|'high'} [budget]
 * @property {number|null} [budgetPerPerson]  the user's cap, INR per person
 */

/**
 * Summarize a trip's cost.
 *
 * @param {CostInput} input
 * @returns {object} the full breakdown
 */
export function summarizeCost({
  transportOffers = [],
  stays = [],
  itinerary = null,
  travellers = 1,
  days = 1,
  budget = 'medium',
  budgetPerPerson = null,
} = {}) {
  const heads = Math.max(1, toInt(travellers) || 1);
  const nightCount = Math.max(1, toInt(days) || 1);

  /* ---------------------------- transport --------------------------- */
  // Offer prices are per person, as every provider quotes them.
  const transportPerPerson = (Array.isArray(transportOffers) ? transportOffers : [])
    .reduce((sum, offer) => sum + positiveInt(offer?.priceINR), 0);

  const transportSource = weakestSource(
    (Array.isArray(transportOffers) ? transportOffers : [])
      .filter((offer) => Number.isFinite(offer?.priceINR))
      .map((offer) => offer.source)
  );

  /* ------------------------------ stay ------------------------------ */
  // Room rates are per room per night, so they divide across travellers.
  let stayTotal = 0;
  const staySources = [];
  for (const stay of Array.isArray(stays) ? stays : []) {
    const rate = positiveInt(stay?.pricePerNight);
    if (!rate) continue;
    const nights = Math.max(1, toInt(stay?.nights) || 1);
    const rooms = Math.max(1, toInt(stay?.rooms) || 1);
    stayTotal += rate * nights * rooms;
    staySources.push(stay?.source);
  }
  const stayPerPerson = Math.round(stayTotal / heads);
  const staySource = weakestSource(staySources);

  /* --------------------------- activities --------------------------- */
  // The optimizer's estCost figures, which are per person.
  const activitiesPerPerson = (itinerary?.days ?? []).reduce(
    (sum, day) => sum + positiveInt(day?.totalCost),
    0
  );

  /* ------------------------------ food ------------------------------ */
  const foodPerDay =
    FOOD_PER_DAY_BY_BUDGET[budget] ?? FOOD_PER_DAY_BY_BUDGET.medium;
  const foodPerPerson = foodPerDay * nightCount;

  const buckets = [
    bucket(
      'transport',
      transportPerPerson,
      heads,
      transportSource,
      transportSource === SOURCE_MOCK
        ? 'Sample fares - not real prices.'
        : 'Selected fares, per person.'
    ),
    bucket(
      'stay',
      stayPerPerson,
      heads,
      staySource,
      staySource === SOURCE_MOCK
        ? 'Sample room rates - not real prices.'
        : 'Nightly rate estimates, split across travellers.'
    ),
    bucket(
      'activities',
      activitiesPerPerson,
      heads,
      SOURCE_ESTIMATE,
      'Entry and activity costs suggested by the model.'
    ),
    bucket(
      'food',
      foodPerPerson,
      heads,
      SOURCE_ESTIMATE,
      `Allowance of ${foodPerDay} INR per person per day (${budget} budget).`
    ),
  ];

  const perPerson = buckets.reduce((sum, item) => sum + item.perPerson, 0);
  const total = buckets.reduce((sum, item) => sum + item.total, 0);

  // Number(null) and Number('') are both 0, which would turn "no budget set"
  // into a zero cap and flag every trip as over budget. Demand a real number.
  const capGiven =
    budgetPerPerson !== null &&
    budgetPerPerson !== undefined &&
    budgetPerPerson !== '' &&
    Number.isFinite(Number(budgetPerPerson));

  const cap = capGiven ? Math.max(0, Math.round(Number(budgetPerPerson))) : null;

  return {
    currency: 'INR',
    travellers: heads,
    days: nightCount,
    buckets,
    perPerson,
    total,
    // The whole total is only as good as its weakest component.
    source: weakestSource(buckets.map((item) => item.source)),
    estimated: buckets.some((item) => item.estimated),
    budget: cap === null ? null : buildBudgetStatus(cap, perPerson),
    disclaimer:
      'Every figure here is an estimate unless badged Live. ' +
      'Prices change - confirm on the provider site before booking.',
  };
}

/** Where the trip sits against the user's cap. */
function buildBudgetStatus(capPerPerson, perPerson) {
  const remaining = capPerPerson - perPerson;
  return {
    perPerson: capPerPerson,
    usedPerPerson: perPerson,
    remainingPerPerson: remaining,
    // Guard against a zero cap, which would divide to Infinity.
    usedPercent:
      capPerPerson > 0
        ? Math.round((perPerson / capPerPerson) * 1000) / 10
        : null,
    overBudget: remaining < 0,
    overBy: remaining < 0 ? Math.abs(remaining) : 0,
  };
}

/**
 * Nights for a stay, given the trip length. A 3-day trip is 2 nights unless
 * the traveller explicitly says otherwise.
 */
export function nightsForDays(days) {
  const count = Math.max(1, toInt(days) || 1);
  return Math.max(1, count - 1);
}

export default { summarizeCost, nightsForDays, weakestSource };
