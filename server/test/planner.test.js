/**
 * Multi-city trip assembly.
 *
 * The LLM call is injected, so these tests cover the stitching - day
 * renumbering, calendar dates, travel legs between cities, and the rule that
 * one city failing must not lose the others - with no network and no API key.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { planTrip } from '../services/planner.js';

/** Places clustered tightly around a point, so clustering is predictable. */
function placesAround(lat, lng, count, label) {
  return Array.from({ length: count }, (_unused, i) => ({
    name: `${label} ${i + 1}`,
    category: 'History',
    // Spread over ~2km so they land in one city but distinct spots.
    lat: lat + i * 0.004,
    lng: lng + i * 0.004,
    durationMin: 90,
    priority: 5 - (i % 4),
    estCost: 200,
    description: `${label} stop ${i + 1}`,
  }));
}

const CITY_FIXTURES = {
  Delhi: placesAround(28.6139, 77.209, 8, 'Delhi'),
  Jaipur: placesAround(26.9124, 75.7873, 8, 'Jaipur'),
  Agra: placesAround(27.1767, 78.0081, 6, 'Agra'),
};

/** Stand-in for gemini.suggestPlaces. */
async function fakeSuggest({ destination }) {
  const places = CITY_FIXTURES[destination];
  if (!places) throw new Error(`no fixture for ${destination}`);
  return places;
}

/**
 * Stand-in for geocode.geocodePlaces.
 *
 * The planner tests are about stitching cities together, not about the
 * gazetteer, and they must never reach the network - injecting this is what
 * keeps the suite offline and fast.
 */
async function fakeVerify(places, { fallbackAnchor } = {}) {
  return {
    places: places.map((place) => ({
      ...place,
      geo: { status: 'confirmed', provider: 'stub', movedKm: 0 },
    })),
    stats: {
      total: places.length,
      confirmed: places.length,
      corrected: 0,
      unconfirmed: 0,
      unchecked: 0,
      verified: places.length,
    },
    anchor: fallbackAnchor ?? null,
  };
}

const BASE = {
  budget: 'medium',
  pace: 'balanced',
  interests: ['History'],
  travellers: 2,
};

test('a single city plans exactly as before, with continuous day numbers', async () => {
  const plan = await planTrip(
    { ...BASE, cities: [{ name: 'Jaipur', days: 3 }] },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  assert.equal(plan.cities.length, 1);
  assert.equal(plan.totalDays, 3);
  assert.deepEqual(plan.itinerary.days.map((d) => d.day), [1, 2, 3]);
  assert.deepEqual(plan.travelLegs, [], 'one city has no travel legs');
  assert.ok(plan.summary.totalStops > 0);
  assert.equal(plan.cities[0].firstDay, 1);
  assert.equal(plan.cities[0].lastDay, 3);
});

test('two cities produce one continuous run of days', async () => {
  const plan = await planTrip(
    {
      ...BASE,
      cities: [
        { name: 'Delhi', days: 2 },
        { name: 'Jaipur', days: 3 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  assert.equal(plan.totalDays, 5);
  assert.deepEqual(
    plan.itinerary.days.map((d) => d.day),
    [1, 2, 3, 4, 5],
    'day numbers never restart at 1'
  );

  // Each day knows which city it belongs to.
  assert.deepEqual(
    plan.itinerary.days.map((d) => d.city),
    ['Delhi', 'Delhi', 'Jaipur', 'Jaipur', 'Jaipur']
  );
  assert.deepEqual(
    plan.itinerary.days.map((d) => d.cityIndex),
    [0, 0, 1, 1, 1]
  );

  assert.equal(plan.cities[0].firstDay, 1);
  assert.equal(plan.cities[0].lastDay, 2);
  assert.equal(plan.cities[1].firstDay, 3);
  assert.equal(plan.cities[1].lastDay, 5);
});

test('a travel leg sits between each pair of cities', async () => {
  const plan = await planTrip(
    {
      ...BASE,
      cities: [
        { name: 'Delhi', days: 2 },
        { name: 'Agra', days: 1 },
        { name: 'Jaipur', days: 2 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  assert.equal(plan.travelLegs.length, 2, 'three cities, two gaps');

  const [first, second] = plan.travelLegs;
  assert.equal(first.from, 'Delhi');
  assert.equal(first.to, 'Agra');
  assert.equal(first.afterDay, 2, 'follows Delhi\'s last day');
  assert.equal(second.from, 'Agra');
  assert.equal(second.to, 'Jaipur');
  assert.equal(second.afterDay, 3);

  // Delhi-Agra is ~180km: train territory, with options and a disclaimer.
  assert.equal(first.recommended, 'train');
  assert.ok(first.options.length >= 2);
  assert.ok(first.options.every((o) => o.source === 'estimate'));
  assert.match(first.disclaimer, /estimate/i);
});

test('travel legs price for the whole party', async () => {
  const solo = await planTrip(
    {
      ...BASE,
      travellers: 1,
      cities: [
        { name: 'Delhi', days: 1 },
        { name: 'Jaipur', days: 1 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );
  const pair = await planTrip(
    {
      ...BASE,
      travellers: 4,
      cities: [
        { name: 'Delhi', days: 1 },
        { name: 'Jaipur', days: 1 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  const soloTrain = solo.travelLegs[0].options.find((o) => o.mode === 'train');
  const partyTrain = pair.travelLegs[0].options.find((o) => o.mode === 'train');

  assert.equal(soloTrain.pricePerPersonINR, partyTrain.pricePerPersonINR);
  assert.equal(partyTrain.totalPriceINR, soloTrain.pricePerPersonINR * 4);
});

test('calendar dates run continuously across cities', async () => {
  const plan = await planTrip(
    {
      ...BASE,
      startDate: '2026-12-20',
      cities: [
        { name: 'Delhi', days: 2 },
        { name: 'Jaipur', days: 2 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  assert.deepEqual(
    plan.itinerary.days.map((d) => d.date),
    ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']
  );
  assert.equal(plan.startDate, '2026-12-20');
  assert.equal(plan.endDate, '2026-12-23');

  assert.equal(plan.cities[0].startDate, '2026-12-20');
  assert.equal(plan.cities[0].endDate, '2026-12-21');
  assert.equal(plan.cities[1].startDate, '2026-12-22');

  // The leg lands on the first day in the new city - no extra calendar day.
  assert.equal(plan.travelLegs[0].date, '2026-12-22');
});

test('dates cross a month boundary correctly', async () => {
  const plan = await planTrip(
    {
      ...BASE,
      startDate: '2026-12-30',
      cities: [
        { name: 'Delhi', days: 2 },
        { name: 'Jaipur', days: 2 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  assert.deepEqual(
    plan.itinerary.days.map((d) => d.date),
    ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']
  );
});

test('without a start date no dates are invented', async () => {
  const plan = await planTrip(
    { ...BASE, cities: [{ name: 'Jaipur', days: 2 }] },
    { suggest: fakeSuggest, verify: fakeVerify }
  );
  assert.equal(plan.startDate, null);
  assert.equal(plan.endDate, null);
  assert.ok(plan.itinerary.days.every((d) => d.date === null));
});

test('one failing city does not lose the others', async () => {
  const plan = await planTrip(
    {
      ...BASE,
      cities: [
        { name: 'Delhi', days: 2 },
        { name: 'Atlantis', days: 2 },
        { name: 'Jaipur', days: 2 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  const failed = plan.cities.find((c) => c.name === 'Atlantis');
  assert.match(failed.error, /no fixture for Atlantis/);
  assert.equal(failed.summary.totalStops, 0);

  // The other two still planned, and day numbering still accounts for the gap.
  assert.equal(plan.cities[0].error, null);
  assert.equal(plan.cities[2].error, null);
  assert.ok(plan.summary.totalStops > 0);
  assert.equal(plan.totalDays, 6);
  assert.equal(plan.cities[2].firstDay, 5);
});

test('a city whose places are all unusable reports an error, not a crash', async () => {
  const plan = await planTrip(
    { ...BASE, cities: [{ name: 'Delhi', days: 1 }, { name: 'Junk', days: 1 }] },
    {
      verify: fakeVerify,
      suggest: async ({ destination }) =>
        destination === 'Junk'
          ? [{ name: '', lat: 999, lng: 'x' }]
          : CITY_FIXTURES.Delhi,
    }
  );

  assert.match(plan.cities[1].error, /No usable places/);
  assert.equal(plan.cities[0].error, null);
});

test('every city failing throws a 502 listing each reason', async () => {
  await assert.rejects(
    () =>
      planTrip(
        {
          ...BASE,
          cities: [
            { name: 'Atlantis', days: 1 },
            { name: 'ElDorado', days: 1 },
          ],
        },
        { suggest: fakeSuggest, verify: fakeVerify }
      ),
    (err) => {
      assert.equal(err.status, 502);
      assert.equal(err.cityErrors.length, 2);
      assert.match(err.message, /None of the requested cities/);
      return true;
    }
  );
});

test('a single failing city reports its own reason, not the generic one', async () => {
  await assert.rejects(
    () =>
      planTrip(
        { ...BASE, cities: [{ name: 'Atlantis', days: 2 }] },
        { suggest: fakeSuggest, verify: fakeVerify }
      ),
    /no fixture for Atlantis/
  );
});

test('unscheduled places keep their city attribution', async () => {
  // One day for eight places guarantees overflow.
  const plan = await planTrip(
    {
      ...BASE,
      pace: 'packed',
      cities: [
        { name: 'Delhi', days: 1 },
        { name: 'Jaipur', days: 1 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  for (const place of plan.itinerary.unscheduled) {
    assert.ok(['Delhi', 'Jaipur'].includes(place.city));
    assert.ok(Number.isInteger(place.cityIndex));
  }
});

test('the trip summary is the sum of its days', async () => {
  const plan = await planTrip(
    {
      ...BASE,
      cities: [
        { name: 'Delhi', days: 2 },
        { name: 'Jaipur', days: 2 },
      ],
    },
    { suggest: fakeSuggest, verify: fakeVerify }
  );

  const dayStops = plan.itinerary.days.reduce(
    (n, day) => n + day.stops.filter((s) => s.type === 'stop').length,
    0
  );
  assert.equal(plan.summary.totalStops, dayStops);

  const cityStops = plan.cities.reduce((n, c) => n + c.summary.totalStops, 0);
  assert.equal(plan.summary.totalStops, cityStops, 'city totals agree');
});

test('planning is deterministic for the same input', async () => {
  const input = {
    ...BASE,
    startDate: '2026-12-20',
    cities: [
      { name: 'Delhi', days: 2 },
      { name: 'Jaipur', days: 2 },
    ],
  };
  const a = await planTrip(input, { suggest: fakeSuggest, verify: fakeVerify });
  const b = await planTrip(input, { suggest: fakeSuggest, verify: fakeVerify });
  assert.deepEqual(a.itinerary, b.itinerary);
  assert.deepEqual(a.travelLegs, b.travelLegs);
});

/* ------------------------------------------------------------------ *
 * Global failures keep their own HTTP status
 *
 * A missing API key, a rate limit or an upstream timeout fails every city for
 * the same reason. Flattening those into a generic 502 loses the only
 * information the caller can act on - and broke the documented 503 for a
 * missing GEMINI_API_KEY.
 * ------------------------------------------------------------------ */

function statusError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

test('a missing API key surfaces as 503, not a generic 502', async () => {
  await assert.rejects(
    () =>
      planTrip(
        {
          ...BASE,
          cities: [
            { name: 'Delhi', days: 2 },
            { name: 'Jaipur', days: 2 },
          ],
        },
        {
          verify: fakeVerify,
          suggest: async () => {
            throw statusError('GEMINI_API_KEY is not set.', 503);
          },
        }
      ),
    (err) => {
      assert.equal(err.status, 503, 'the config status is preserved');
      assert.match(err.message, /GEMINI_API_KEY/);
      return true;
    }
  );
});

test('a rate limit surfaces as 429', async () => {
  await assert.rejects(
    () =>
      planTrip(
        { ...BASE, cities: [{ name: 'Delhi', days: 1 }, { name: 'Jaipur', days: 1 }] },
        {
          verify: fakeVerify,
          suggest: async () => {
            throw statusError('Rate limited.', 429);
          },
        }
      ),
    (err) => {
      assert.equal(err.status, 429);
      return true;
    }
  );
});

test('genuinely different per-city failures still give a 502 with both reasons', async () => {
  await assert.rejects(
    () =>
      planTrip(
        { ...BASE, cities: [{ name: 'Atlantis', days: 1 }, { name: 'Jaipur', days: 1 }] },
        {
          verify: fakeVerify,
          suggest: async ({ destination }) => {
            // Different statuses: not one global cause, so 502 is right.
            throw statusError(`failed for ${destination}`, destination === 'Jaipur' ? 504 : 502);
          },
        }
      ),
    (err) => {
      assert.equal(err.status, 502);
      assert.equal(err.cityErrors.length, 2);
      return true;
    }
  );
});

test('a global failure does not leak the raw cause into the response', async () => {
  // `cause` is kept internally to preserve the status; it must not reach the
  // client as part of a city block.
  const plan = await planTrip(
    { ...BASE, cities: [{ name: 'Delhi', days: 1 }, { name: 'Atlantis', days: 1 }] },
    { suggest: fakeSuggest, verify: fakeVerify }
  );
  for (const city of plan.cities) {
    assert.equal(city.cause, undefined);
  }
});
