/**
 * Itinerary analysis.
 *
 * These three functions produce claims a user reads as fact - "this order
 * saves 47 minutes", "stay near Gion", "move the garden to the afternoon".
 * The tests therefore care less about exact arithmetic than about the
 * conditions under which a claim may be made at all:
 *
 *   - no suggestion order recorded  -> say nothing, rather than measure
 *     against a baseline that flatters the result;
 *   - two stops                     -> say nothing, because A-B and B-A
 *     are the same route and any "saving" would be fabricated;
 *   - a cost rather than a saving   -> report it, do not hide it;
 *   - an unclassifiable stop        -> leave it alone, do not guess.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  whyThisOrder,
  explainItinerary,
  rainPlanForDay,
  rainPlan,
  bestBase,
  shelterOf,
  analyseTrip,
} from '../services/insights.js';

/* ------------------------------------------------------------------ *
 * Fixtures - real Kyoto coordinates, so distances are realistic
 * ------------------------------------------------------------------ */

const P = {
  kinkakuji: { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292, category: 'Temple' },
  ryoanji: { name: 'Ryoan-ji', lat: 35.0345, lng: 135.7183, category: 'Temple' },
  fushimi: { name: 'Fushimi Inari', lat: 34.9671, lng: 135.7727, category: 'Shrine' },
  kiyomizu: { name: 'Kiyomizu-dera', lat: 34.9949, lng: 135.785, category: 'Temple' },
  bamboo: { name: 'Arashiyama Bamboo Grove', lat: 35.017, lng: 135.6716, category: 'Nature' },
  nishiki: { name: 'Nishiki Market', lat: 35.005, lng: 135.7649, category: 'Food' },
  museum: { name: 'Kyoto National Museum', lat: 34.9903, lng: 135.7731, category: 'Art & Museums' },
  maruyama: { name: 'Maruyama Park', lat: 35.0036, lng: 135.7819, category: 'Nature' },
};

/** Build a day. `order` is the visiting order; `suggested` the model's. */
function day(number, keys, suggested = keys) {
  return {
    day: number,
    stops: keys.map((key, index) => ({
      ...P[key],
      type: 'stop',
      order: index + 1,
      suggestedIndex: suggested.indexOf(key),
      localName: '',
      geo: { status: 'confirmed' },
    })),
  };
}

/* ================================================================== *
 * Why this order
 * ================================================================== */

test('a day in a better order than suggested reports the saving', () => {
  // Suggested order zig-zags across the city; the visited order does not.
  const suggested = ['kinkakuji', 'fushimi', 'ryoanji', 'kiyomizu'];
  const visited = ['kinkakuji', 'ryoanji', 'kiyomizu', 'fushimi'];

  const result = whyThisOrder(day(1, visited, suggested));

  assert.ok(result, 'expected an explanation');
  assert.equal(result.stops, 4);
  assert.ok(result.savedKm > 0, `expected a saving, got ${result.savedKm} km`);
  assert.ok(result.savedMin > 0);
  assert.equal(result.improved, true);
  // The optimized route must be the shorter one, by construction.
  assert.ok(result.optimized.km < result.suggested.km);
});

test('a day already in the suggested order reports no saving, not a fake one', () => {
  const keys = ['kinkakuji', 'ryoanji', 'nishiki'];
  const result = whyThisOrder(day(1, keys, keys));

  assert.equal(result.savedKm, 0);
  assert.equal(result.savedMin, 0);
  assert.equal(result.improved, false);
  assert.equal(result.optimized.km, result.suggested.km);
});

test('the sequence records where each stop moved from and to', () => {
  const suggested = ['fushimi', 'kinkakuji', 'ryoanji'];
  const visited = ['kinkakuji', 'ryoanji', 'fushimi'];

  const { sequence } = whyThisOrder(day(1, visited, suggested));

  assert.deepEqual(
    sequence.map((s) => [s.name, s.from, s.to]),
    [
      ['Kinkaku-ji', 2, 1],
      ['Ryoan-ji', 3, 2],
      ['Fushimi Inari', 1, 3],
    ]
  );
});

test('two stops explain nothing, because both orders are the same route', () => {
  assert.equal(whyThisOrder(day(1, ['kinkakuji', 'fushimi'])), null);
});

test('a day with no suggestion order recorded explains nothing', () => {
  // The honest outcome: without the model's order there is no baseline
  // that is not arbitrary, and an arbitrary baseline makes the number a lie.
  const d = day(1, ['kinkakuji', 'ryoanji', 'fushimi']);
  for (const stop of d.stops) delete stop.suggestedIndex;

  assert.equal(whyThisOrder(d), null);
});

test('a partially-indexed day explains nothing rather than half-measuring', () => {
  const d = day(1, ['kinkakuji', 'ryoanji', 'fushimi']);
  delete d.stops[1].suggestedIndex;

  assert.equal(whyThisOrder(d), null);
});

test('lunch blocks and coordinate-less rows are ignored', () => {
  const d = day(1, ['kinkakuji', 'ryoanji', 'fushimi']);
  d.stops.splice(1, 0, { type: 'lunch', name: 'Lunch', startTime: '12:30' });

  const result = whyThisOrder(d);
  assert.equal(result.stops, 3);
});

test('explainItinerary totals only the days it could explain', () => {
  const itinerary = {
    days: [
      day(1, ['kinkakuji', 'ryoanji', 'kiyomizu', 'fushimi'], ['kinkakuji', 'fushimi', 'ryoanji', 'kiyomizu']),
      day(2, ['nishiki', 'museum']), // two stops: not explainable
    ],
  };

  const { days, total } = explainItinerary(itinerary);

  assert.equal(days.length, 2);
  assert.equal(days[1].explanation, null);
  assert.equal(total.daysExplained, 1);
  assert.ok(total.savedMin > 0);
});

test('an empty itinerary does not throw', () => {
  assert.doesNotThrow(() => explainItinerary({ days: [] }));
  assert.doesNotThrow(() => explainItinerary(null));
  assert.equal(explainItinerary(null).total.daysExplained, 0);
});

/* ================================================================== *
 * Shelter classification
 * ================================================================== */

test('indoor and outdoor places are told apart', () => {
  assert.equal(shelterOf({ category: 'Art & Museums', name: 'Kyoto National Museum' }), 'indoor');
  assert.equal(shelterOf({ category: 'Food', name: 'Nishiki Market' }), 'indoor');
  assert.equal(shelterOf({ category: 'Nature', name: 'Maruyama Park' }), 'outdoor');
  assert.equal(shelterOf({ category: 'Nature', name: 'Arashiyama Bamboo Grove' }), 'outdoor');
});

test('open-air wins when a stop reads as both', () => {
  // A temple is indoor-ish; a temple GARDEN is not. Being caught out in the
  // rain is the failure this feature exists to prevent, so the open-air
  // reading is the safer one.
  assert.equal(shelterOf({ category: 'Temple', name: 'Tenryu-ji Garden' }), 'outdoor');
});

test('an unclassifiable stop is unknown, not guessed', () => {
  assert.equal(shelterOf({ category: '', name: '' }), 'unknown');
  assert.equal(shelterOf({}), 'unknown');
  assert.equal(shelterOf({ category: 'Qwertyuiop', name: 'Zxcvbnm' }), 'unknown');
});

/* ================================================================== *
 * Rain plan
 * ================================================================== */

test('outdoor stops move later and indoor stops move earlier', () => {
  const d = day(1, ['bamboo', 'museum', 'nishiki']);
  const plan = rainPlanForDay(d);

  assert.equal(plan.changed, true);
  const names = plan.order.sort((a, b) => a.to - b.to).map((o) => o.name);
  assert.equal(names[names.length - 1], 'Arashiyama Bamboo Grove');
  assert.equal(plan.indoor, 2);
  assert.equal(plan.outdoor, 1);
});

test('nothing is ever dropped from a rain plan', () => {
  const d = day(1, ['bamboo', 'museum', 'nishiki', 'fushimi']);
  const plan = rainPlanForDay(d);

  assert.equal(plan.order.length, 4);
  for (const stop of d.stops) {
    assert.ok(
      plan.order.some((o) => o.name === stop.name),
      `${stop.name} vanished from the rain plan`
    );
  }
});

test('an all-indoor day says so and changes nothing', () => {
  const plan = rainPlanForDay(day(1, ['museum', 'nishiki']));

  assert.equal(plan.changed, false);
  assert.match(plan.note, /under cover/i);
});

test('an all-outdoor day says so and changes nothing', () => {
  // Note the fixture: NOT Fushimi Inari. It is tagged "Shrine", which this
  // classifier reads as indoor - defensibly, since most shrines have a
  // hall, even though Fushimi's draw is an open-air mountain path. A
  // classifier working from a category string cannot know that, and the
  // honest response is to use a day that is unambiguously open-air rather
  // than to special-case one famous landmark.
  const plan = rainPlanForDay(day(1, ['bamboo', 'maruyama']));

  assert.equal(plan.changed, false);
  assert.match(plan.note, /nothing indoors/i);
});

test('the rain plan reports its distance cost even when it is worse', () => {
  const plan = rainPlanForDay(day(1, ['bamboo', 'museum', 'nishiki']));

  assert.ok(Number.isFinite(plan.km.before));
  assert.ok(Number.isFinite(plan.km.after));
  // Sheltering usually costs distance. Hiding that would be the same sin
  // as inventing a saving.
  assert.ok(plan.km.after >= 0);
});

test('a rain plan is never presented as a forecast', () => {
  const result = rainPlan({ days: [day(1, ['bamboo', 'museum'])] });
  assert.equal(result.isForecast, false);
});

test('a one-stop day has no rain plan', () => {
  assert.equal(rainPlanForDay(day(1, ['museum'])), null);
  assert.equal(rainPlanForDay({ stops: [] }), null);
});

/* ================================================================== *
 * Best base
 * ================================================================== */

test('the recommended base is a real stop, never an averaged point', () => {
  const itinerary = {
    days: [
      day(1, ['kinkakuji', 'ryoanji']),
      day(2, ['kiyomizu', 'nishiki']),
      day(3, ['fushimi', 'museum']),
    ],
  };

  const base = bestBase(itinerary);

  assert.ok(base, 'expected a base');
  // A centroid of these would land in a random back street; a medoid is
  // always one of the places we actually verified.
  const everyStop = itinerary.days.flatMap((d) => d.stops);
  assert.ok(
    everyStop.some(
      (s) => s.lat === base.anchor.lat && s.lng === base.anchor.lng
    ),
    'the anchor is not one of the trip stops'
  );
  assert.ok(base.nearest.name);
});

test('the base minimises travel, and the comparison proves it', () => {
  const itinerary = {
    days: [day(1, ['kinkakuji', 'ryoanji']), day(2, ['fushimi', 'kiyomizu'])],
  };

  const base = bestBase(itinerary);

  assert.ok(base.comparedWith, 'expected a worst-case comparison');
  assert.ok(
    base.totalMin <= base.comparedWith.totalMin,
    'the chosen base is not the cheapest'
  );
  assert.ok(base.savedMinPerDay >= 0);
});

test('the basis is stated, so the number is not mistaken for a route', () => {
  const base = bestBase({ days: [day(1, ['kinkakuji', 'ryoanji'])] });
  assert.match(base.basis, /straight line/i);
  assert.match(base.basis, /estimate/i);
});

test('a trip with too little to go on returns no base', () => {
  assert.equal(bestBase({ days: [] }), null);
  assert.equal(bestBase(null), null);
  assert.equal(bestBase({ days: [day(1, ['museum'])] }), null);
});

/* ================================================================== *
 * Together
 * ================================================================== */

test('analyseTrip accepts a trip or a bare itinerary', () => {
  const itinerary = {
    days: [day(1, ['kinkakuji', 'ryoanji', 'kiyomizu'], ['kiyomizu', 'kinkakuji', 'ryoanji'])],
  };

  const fromTrip = analyseTrip({ itinerary });
  const fromItinerary = analyseTrip(itinerary);

  assert.deepEqual(fromTrip.order.total, fromItinerary.order.total);
  assert.ok(fromTrip.rain);
});

test('analyseTrip survives junk without throwing', () => {
  for (const junk of [null, undefined, {}, { itinerary: {} }, { days: null }]) {
    assert.doesNotThrow(() => analyseTrip(junk), `threw on ${JSON.stringify(junk)}`);
  }
});
