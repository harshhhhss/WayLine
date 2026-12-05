/**
 * The client recomputes trip costs locally so that ticking a train updates the
 * total instantly, which means the arithmetic exists in two places:
 *
 *   server/services/costs.js   <- source of truth, unit-tested
 *   client/src/cost.js         <- copy, for instant feedback
 *
 * A silent divergence between them would show the user one total and bill the
 * summary from another. This file imports both and asserts they agree, so the
 * duplication cannot rot unnoticed.
 *
 * client/src/cost.js is deliberately free of React and of any browser API, so
 * it imports cleanly into Node for exactly this purpose.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeCost, nightsForDays } from '../services/costs.js';
import { recomputeCost } from '../../client/src/cost.js';

const offer = (over = {}) => ({
  id: 'o1',
  priceINR: 1500,
  source: 'estimate',
  ...over,
});

const hotel = (over = {}) => ({
  id: 'h1',
  pricePerNight: 3800,
  source: 'estimate',
  ...over,
});

/** Build the pair of inputs that should describe the same trip. */
function bothWays({
  travellers = 2,
  days = 3,
  budget = 'medium',
  transport = [],
  stay = null,
  activityCosts = [500, 300],
  cap = null,
} = {}) {
  const itinerary = { days: activityCosts.map((totalCost) => ({ totalCost })) };

  const trip = { travellers, days, budget, itinerary };

  const chosen = {};
  transport.forEach((o, i) => {
    chosen[i === 0 ? 'inbound' : `leg-${i - 1}`] = o;
  });
  if (stay) chosen['stay-0'] = stay;

  const server = summarizeCost({
    transportOffers: transport,
    stays: stay
      ? [
          {
            pricePerNight: stay.pricePerNight,
            nights: nightsForDays(days),
            rooms: 1,
            source: stay.source,
          },
        ]
      : [],
    itinerary,
    travellers,
    days,
    budget,
    budgetPerPerson: cap,
  });

  const client = recomputeCost(trip, chosen, cap);

  return { server, client };
}

/** Compare the figures, ignoring the explanatory prose. */
function assertAgree(server, client, label) {
  assert.equal(client.perPerson, server.perPerson, `${label}: per person`);
  assert.equal(client.total, server.total, `${label}: total`);
  assert.equal(client.travellers, server.travellers, `${label}: travellers`);
  assert.equal(client.days, server.days, `${label}: days`);
  assert.equal(client.currency, server.currency, `${label}: currency`);
  assert.equal(client.source, server.source, `${label}: weakest source`);
  assert.equal(client.estimated, server.estimated, `${label}: estimated flag`);

  assert.equal(
    client.buckets.length,
    server.buckets.length,
    `${label}: bucket count`
  );

  for (const serverBucket of server.buckets) {
    const clientBucket = client.buckets.find((b) => b.key === serverBucket.key);
    assert.ok(clientBucket, `${label}: client has a ${serverBucket.key} bucket`);
    assert.equal(
      clientBucket.perPerson,
      serverBucket.perPerson,
      `${label}: ${serverBucket.key} per person`
    );
    assert.equal(
      clientBucket.total,
      serverBucket.total,
      `${label}: ${serverBucket.key} total`
    );
    assert.equal(
      clientBucket.source,
      serverBucket.source,
      `${label}: ${serverBucket.key} source`
    );
  }

  if (server.budget === null) {
    assert.equal(client.budget, null, `${label}: no budget either side`);
  } else {
    assert.deepEqual(client.budget, server.budget, `${label}: budget status`);
  }
}

test('cost parity: nothing chosen yet', () => {
  const { server, client } = bothWays();
  assertAgree(server, client, 'nothing chosen');
});

test('cost parity: one transport pick', () => {
  const { server, client } = bothWays({ transport: [offer()] });
  assertAgree(server, client, 'one transport');
});

test('cost parity: transport and a stay', () => {
  const { server, client } = bothWays({
    transport: [offer()],
    stay: hotel(),
  });
  assertAgree(server, client, 'transport and stay');
});

test('cost parity: several legs', () => {
  const { server, client } = bothWays({
    transport: [
      offer({ id: 'a', priceINR: 1200 }),
      offer({ id: 'b', priceINR: 800 }),
      offer({ id: 'c', priceINR: 2400 }),
    ],
    stay: hotel(),
  });
  assertAgree(server, client, 'several legs');
});

test('cost parity: a mock price drags the whole summary down to mock', () => {
  const { server, client } = bothWays({
    transport: [offer({ source: 'mock' })],
    stay: hotel({ source: 'estimate' }),
  });
  assert.equal(server.source, 'mock');
  assertAgree(server, client, 'mock present');
});

test('cost parity: solo traveller', () => {
  const { server, client } = bothWays({ travellers: 1, stay: hotel() });
  assertAgree(server, client, 'solo');
});

test('cost parity: a large party sharing one room', () => {
  const { server, client } = bothWays({ travellers: 6, stay: hotel() });
  assertAgree(server, client, 'party of six');
});

test('cost parity: every budget tier', () => {
  for (const budget of ['low', 'medium', 'high']) {
    const { server, client } = bothWays({ budget, stay: hotel() });
    assertAgree(server, client, `budget ${budget}`);
  }
});

test('cost parity: a one-day trip', () => {
  const { server, client } = bothWays({ days: 1, activityCosts: [400] });
  assertAgree(server, client, 'one day');
});

test('cost parity: a long trip', () => {
  const { server, client } = bothWays({
    days: 12,
    activityCosts: Array.from({ length: 12 }, () => 250),
    transport: [offer()],
    stay: hotel(),
  });
  assertAgree(server, client, 'twelve days');
});

test('cost parity: within budget', () => {
  const { server, client } = bothWays({
    transport: [offer()],
    stay: hotel(),
    cap: 100000,
  });
  assert.equal(server.budget.overBudget, false);
  assertAgree(server, client, 'within budget');
});

test('cost parity: over budget', () => {
  const { server, client } = bothWays({
    transport: [offer({ priceINR: 20000 })],
    stay: hotel({ pricePerNight: 15000 }),
    cap: 5000,
  });
  assert.equal(server.budget.overBudget, true);
  assertAgree(server, client, 'over budget');
});

test('cost parity: no budget set stays null on both sides', () => {
  const { server, client } = bothWays({ cap: null });
  assert.equal(server.budget, null);
  assert.equal(client.budget, null);
});

test('cost parity: unpriced picks contribute nothing on either side', () => {
  const { server, client } = bothWays({
    transport: [offer({ priceINR: null })],
    stay: hotel({ pricePerNight: null }),
  });
  const bucket = (summary, key) => summary.buckets.find((b) => b.key === key);
  assert.equal(bucket(server, 'transport').perPerson, 0);
  assert.equal(bucket(client, 'transport').perPerson, 0);
  assertAgree(server, client, 'unpriced picks');
});

test('cost parity: the food allowance matches tier for tier', () => {
  // The constant is copied between the two modules; this is what catches a
  // change made in one and forgotten in the other.
  for (const budget of ['low', 'medium', 'high']) {
    for (const days of [1, 3, 7]) {
      const { server, client } = bothWays({ budget, days, activityCosts: [] });
      const foodOf = (s) => s.buckets.find((b) => b.key === 'food').perPerson;
      assert.equal(
        foodOf(client),
        foodOf(server),
        `food for ${budget} over ${days} days`
      );
    }
  }
});
