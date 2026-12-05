/**
 * Client-side cost recompute.
 *
 * WHY THIS DUPLICATES THE SERVER: picking a train or a hotel must update the
 * total instantly - a round trip per checkbox would feel broken. So the same
 * arithmetic lives here.
 *
 * THE RULE THAT KEEPS THEM HONEST: `server/services/costs.js` is the source of
 * truth and is the version that is unit-tested. The constants below are copied
 * from it and must be changed in both places together. If the two ever
 * disagree, the server is right.
 *
 * The shape returned here is exactly the shape `summarizeCost` returns, so
 * CostSummary cannot tell which one produced it.
 */

/** Must match FOOD_PER_DAY_BY_BUDGET in server/services/costs.js. */
const FOOD_PER_DAY_BY_BUDGET = { low: 400, medium: 1000, high: 2500 };

const SOURCE_LIVE = 'live';
const SOURCE_ESTIMATE = 'estimate';
const SOURCE_MOCK = 'mock';

function positiveInt(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

/** The least trustworthy source wins: mock < estimate < live. */
function weakestSource(sources) {
  const list = sources.filter(Boolean);
  if (!list.length) return null;
  if (list.includes(SOURCE_MOCK)) return SOURCE_MOCK;
  if (list.includes(SOURCE_ESTIMATE)) return SOURCE_ESTIMATE;
  return SOURCE_LIVE;
}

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
 * @param {object|null} trip     the planned trip
 * @param {object} chosen        {inbound, leg-N, stay-N} -> offer/hotel
 * @param {number|null} budgetPerPerson
 */
export function recomputeCost(trip, chosen = {}, budgetPerPerson = null) {
  const travellers = Math.max(1, Number(trip?.travellers) || 1);
  const days = Math.max(1, Number(trip?.days) || 1);
  const budgetTier = trip?.budget ?? 'medium';

  /* ---------------------------- transport --------------------------- */
  const transportPicks = Object.entries(chosen)
    .filter(([key]) => key === 'inbound' || key.startsWith('leg-'))
    .map(([, offer]) => offer)
    .filter(Boolean);

  const transportPerPerson = transportPicks.reduce(
    (sum, offer) => sum + positiveInt(offer.priceINR),
    0
  );
  const transportSource = weakestSource(
    transportPicks
      .filter((offer) => Number.isFinite(offer.priceINR))
      .map((offer) => offer.source)
  );

  /* ------------------------------ stay ------------------------------ */
  // One night fewer than days: a 3-day trip is 2 nights.
  const nights = Math.max(1, days - 1);
  const stayPicks = Object.entries(chosen)
    .filter(([key]) => key.startsWith('stay-'))
    .map(([, hotel]) => hotel)
    .filter(Boolean);

  // Rates are per room per night, so they divide across travellers.
  const rooms = 1;
  const stayTotal = stayPicks.reduce(
    (sum, hotel) => sum + positiveInt(hotel.pricePerNight) * nights * rooms,
    0
  );
  const stayPerPerson = Math.round(stayTotal / travellers);
  const staySource = weakestSource(
    stayPicks
      .filter((hotel) => Number.isFinite(hotel.pricePerNight))
      .map((hotel) => hotel.source)
  );

  /* --------------------------- activities --------------------------- */
  const activitiesPerPerson = (trip?.itinerary?.days ?? []).reduce(
    (sum, day) => sum + positiveInt(day.totalCost),
    0
  );

  /* ------------------------------ food ------------------------------ */
  const foodPerDay =
    FOOD_PER_DAY_BY_BUDGET[budgetTier] ?? FOOD_PER_DAY_BY_BUDGET.medium;
  const foodPerPerson = foodPerDay * days;

  const buckets = [
    bucket(
      'transport',
      transportPerPerson,
      travellers,
      transportSource,
      transportPicks.length
        ? transportSource === SOURCE_MOCK
          ? 'Sample fares - not real prices.'
          : 'The fares you selected, per person.'
        : 'Pick a transport option to include it.'
    ),
    bucket(
      'stay',
      stayPerPerson,
      travellers,
      staySource,
      stayPicks.length
        ? `Estimated rate for ${nights} night${nights === 1 ? '' : 's'}, split across travellers.`
        : 'Pick a stay to include it.'
    ),
    bucket(
      'activities',
      activitiesPerPerson,
      travellers,
      SOURCE_ESTIMATE,
      'Entry and activity costs suggested by the model.'
    ),
    bucket(
      'food',
      foodPerPerson,
      travellers,
      SOURCE_ESTIMATE,
      `Allowance of ${foodPerDay} per person per day (${budgetTier} budget).`
    ),
  ];

  const perPerson = buckets.reduce((sum, item) => sum + item.perPerson, 0);
  const total = buckets.reduce((sum, item) => sum + item.total, 0);

  // Number(null) is 0, so test for a real value before treating it as a cap.
  const capGiven =
    budgetPerPerson !== null &&
    budgetPerPerson !== undefined &&
    budgetPerPerson !== '' &&
    Number.isFinite(Number(budgetPerPerson));
  const cap = capGiven ? Math.max(0, Math.round(Number(budgetPerPerson))) : null;

  return {
    currency: 'INR',
    travellers,
    days,
    buckets,
    perPerson,
    total,
    source: weakestSource(buckets.map((item) => item.source)),
    estimated: buckets.some((item) => item.estimated),
    budget:
      cap === null
        ? null
        : {
            perPerson: cap,
            usedPerPerson: perPerson,
            remainingPerPerson: cap - perPerson,
            usedPercent: cap > 0 ? Math.round((perPerson / cap) * 1000) / 10 : null,
            overBudget: cap - perPerson < 0,
            overBy: cap - perPerson < 0 ? perPerson - cap : 0,
          },
    disclaimer:
      'Every figure here is an estimate unless badged Live. ' +
      'Prices change - confirm on the provider site before booking.',
  };
}

export default recomputeCost;
