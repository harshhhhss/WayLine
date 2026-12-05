/**
 * Scheduling rules that were explicitly called out as risk points:
 *
 *   - no day may run past 19:00;
 *   - lunch must not be duplicated next to a midday food stop;
 *   - the "Did not fit" list may only hold places that genuinely could not fit.
 *
 * Kept separate from optimizer.test.js so the original suite stays untouched.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  optimizeItinerary,
  isFoodStop,
  CAPACITY_MIN,
  DAY_END_MIN,
} from '../services/optimizer.js';

let seq = 0;
function place(overrides = {}) {
  seq += 1;
  return {
    name: `Place ${seq}`,
    category: 'History',
    lat: 0,
    lng: 0,
    durationMin: 60,
    priority: 3,
    estCost: 10,
    description: 'A test place.',
    ...overrides,
  };
}

const stopsOnly = (day) => day.stops.filter((s) => s.type === 'stop');
const clockToMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/* ------------------------------------------------------------------ *
 * Lunch must not be duplicated next to a midday food stop
 * ------------------------------------------------------------------ */

test('a food stop over midday serves as lunch, with no extra lunch block', () => {
  const places = [
    place({ name: 'Sight A', lat: 48.86, lng: 2.33, durationMin: 90, priority: 5 }),
    place({ name: 'Sight B', lat: 48.862, lng: 2.332, durationMin: 90, priority: 4 }),
    place({
      name: 'Covered Market',
      category: 'Food',
      lat: 48.864,
      lng: 2.334,
      durationMin: 90,
      priority: 3,
    }),
  ];

  const { days } = optimizeItinerary(places, 1);
  const day = days[0];

  assert.equal(
    day.stops.filter((s) => s.type === 'lunch').length,
    0,
    'no separate lunch block was inserted'
  );

  const market = stopsOnly(day).find((s) => s.name === 'Covered Market');
  assert.ok(market, 'the food stop is still scheduled');
  assert.equal(market.servesLunch, true, 'and it is flagged as serving lunch');

  assert.equal(day.lunch.servedBy, 'Covered Market');
  assert.equal(day.lunch.startTime, market.startTime);
  assert.equal(day.lunch.endTime, market.endTime);
});

test('a day with no food stop still gets its lunch block', () => {
  const places = Array.from({ length: 4 }, (_unused, i) =>
    place({
      name: `Museum ${i + 1}`,
      category: 'Art & Museums',
      lat: 48.86 + i * 0.004,
      lng: 2.33 + i * 0.004,
      durationMin: 120,
      priority: 4,
    })
  );

  const { days } = optimizeItinerary(places, 1);
  const blocks = days[0].stops.filter((s) => s.type === 'lunch');

  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].durationMin, 60);
  assert.equal(days[0].lunch.servedBy, undefined, 'nothing stood in for it');
});

test('a breakfast-time food stop does not cancel lunch', () => {
  // Durations chosen so the clock crosses midday BETWEEN stops, which is the
  // only moment the optimizer inserts a lunch block: the cafe runs
  // 09:00-09:45, the next sight to 12:21, so the third stop starts after noon.
  const places = [
    place({
      name: 'Morning Cafe',
      category: 'Food',
      lat: 48.86,
      lng: 2.33,
      durationMin: 45,
      priority: 5,
    }),
    place({ name: 'Sight B', lat: 48.862, lng: 2.332, durationMin: 150, priority: 4 }),
    place({ name: 'Sight C', lat: 48.864, lng: 2.334, durationMin: 60, priority: 3 }),
  ];

  const { days } = optimizeItinerary(places, 1);
  const day = days[0];

  const cafe = stopsOnly(day).find((s) => s.name === 'Morning Cafe');
  assert.equal(cafe.servesLunch, false, 'a 09:00 cafe is not lunch');
  assert.equal(
    day.stops.filter((s) => s.type === 'lunch').length,
    1,
    'a real lunch break is still scheduled'
  );
  assert.ok(clockToMin(day.lunch.startTime) >= 12 * 60);
  assert.equal(day.lunch.servedBy, undefined, 'the cafe did not stand in for it');
});

test('a day whose last stop merely spans midday gets no lunch block', () => {
  // Documenting existing behaviour rather than asserting a wish: lunch is only
  // ever inserted BETWEEN stops, so a final stop that starts at 11:57 and runs
  // to 13:57 leaves the day without a break. Unchanged by the food-stop rule.
  const places = [
    place({ name: 'Sight A', lat: 48.86, lng: 2.33, durationMin: 45, priority: 5 }),
    place({ name: 'Sight B', lat: 48.862, lng: 2.332, durationMin: 120, priority: 4 }),
    place({ name: 'Sight C', lat: 48.864, lng: 2.334, durationMin: 120, priority: 3 }),
  ];

  const { days } = optimizeItinerary(places, 1);
  assert.equal(days[0].stops.filter((s) => s.type === 'lunch').length, 0);
  assert.equal(days[0].lunch, null);
});

test('only one thing is ever treated as lunch, however many food stops there are', () => {
  const places = [
    place({ name: 'Sight A', lat: 48.86, lng: 2.33, durationMin: 100, priority: 5 }),
    place({ name: 'Sight B', lat: 48.861, lng: 2.331, durationMin: 100, priority: 5 }),
    place({
      name: 'Market One',
      category: 'Food',
      lat: 48.862,
      lng: 2.332,
      durationMin: 60,
      priority: 4,
    }),
    place({
      name: 'Market Two',
      category: 'Street Food',
      lat: 48.863,
      lng: 2.333,
      durationMin: 60,
      priority: 3,
    }),
  ];

  const { days } = optimizeItinerary(places, 1);
  const day = days[0];

  const serving = stopsOnly(day).filter((s) => s.servesLunch).length;
  const blocks = day.stops.filter((s) => s.type === 'lunch').length;

  assert.equal(serving + blocks, 1, 'exactly one lunch, total');
});

test('every food-ish category is recognised', () => {
  for (const category of [
    'Food',
    'food',
    'Restaurant',
    'Cafe',
    'Market',
    'Street Food',
    'Bakery',
    'Dining',
    'Bistro',
    'Izakaya',
    'Tea House',
  ]) {
    assert.equal(isFoodStop({ category }), true, `${category} counts as food`);
  }
  for (const category of ['History', 'Art & Museums', 'Nature', 'Shopping', '']) {
    assert.equal(isFoodStop({ category }), false, `${category} does not`);
  }
  assert.equal(isFoodStop(null), false);
  assert.equal(isFoodStop({}), false);
});

/* ------------------------------------------------------------------ *
 * The 19:00 rule, stated directly
 * ------------------------------------------------------------------ */

test('no scheduled day ever runs past 19:00, across many shapes of input', () => {
  for (const count of [1, 3, 5, 8, 12, 20]) {
    for (const durationMin of [30, 60, 120, 240]) {
      for (const dayCount of [1, 2, 3]) {
        const places = Array.from({ length: count }, (_unused, i) =>
          place({
            name: `P${i}`,
            category: i % 3 === 0 ? 'Food' : 'History',
            lat: 48.86 + i * 0.01,
            lng: 2.33 + i * 0.01,
            durationMin,
            priority: (i % 5) + 1,
          })
        );

        const { days } = optimizeItinerary(places, dayCount);
        for (const day of days) {
          assert.ok(
            day.endMin <= DAY_END_MIN,
            `count=${count} duration=${durationMin} days=${dayCount}: ` +
              `day ${day.day} ended at ${day.endTime}, past 19:00`
          );
        }
      }
    }
  }
});

test('absorbing lunch into a food stop never pushes a day past 19:00', () => {
  // All-food day: lunch is absorbed, freeing 60 minutes. The capacity budget
  // assumes lunch happens, so the day must finish earlier - never later.
  const places = Array.from({ length: 6 }, (_unused, i) =>
    place({
      name: `Eatery ${i}`,
      category: 'Food',
      lat: 48.86 + i * 0.003,
      lng: 2.33 + i * 0.003,
      durationMin: 90,
      priority: 4,
    })
  );

  const { days } = optimizeItinerary(places, 1);
  assert.ok(days[0].endMin <= DAY_END_MIN, `ended ${days[0].endTime}`);
});

/* ------------------------------------------------------------------ *
 * "Did not fit" honesty
 * ------------------------------------------------------------------ */

test('nothing is listed as unscheduled while a day still had room for it', () => {
  const places = Array.from({ length: 4 }, (_unused, i) =>
    place({ name: `Small ${i}`, lat: 48.86 + i * 0.002, lng: 2.33, durationMin: 60 })
  );

  const { days, unscheduled } = optimizeItinerary(places, 1);
  assert.deepEqual(unscheduled, [], 'everything fitted');
  assert.equal(stopsOnly(days[0]).length, 4);
});

test('a place that really cannot fit is the only kind that is dropped', () => {
  // Six 240-minute stops is 1440 minutes of sightseeing for a 540-minute day.
  const places = Array.from({ length: 6 }, (_unused, i) =>
    place({
      name: `Long ${i}`,
      lat: 48.86 + i * 0.002,
      lng: 2.33,
      durationMin: 240,
      priority: 5 - (i % 5),
    })
  );

  const { days, unscheduled } = optimizeItinerary(places, 1);

  assert.ok(unscheduled.length > 0, 'something had to give');
  assert.ok(days[0].endMin <= DAY_END_MIN);

  const scheduledMin = stopsOnly(days[0]).reduce((n, s) => n + s.durationMin, 0);
  for (const dropped of unscheduled) {
    assert.ok(
      scheduledMin + dropped.durationMin > CAPACITY_MIN,
      `${dropped.name} was dropped but would have fitted`
    );
    assert.equal(dropped.reason, 'No day had enough remaining time');
  }
});

/* ------------------------------------------------------------------ *
 * Gazetteer verification survives scheduling
 * ------------------------------------------------------------------ */

test('a geo block reaches the scheduled stop and the unscheduled list alike', () => {
  const geo = { status: 'corrected', provider: 'photon', movedKm: 24.6 };
  const places = [
    place({ name: 'Verified', lat: 48.86, lng: 2.33, durationMin: 60, geo }),
    ...Array.from({ length: 5 }, (_unused, i) =>
      place({
        name: `Filler ${i}`,
        lat: 48.86,
        lng: 2.33,
        durationMin: 240,
        priority: 5,
        geo: { status: 'unconfirmed', provider: 'photon', movedKm: null },
      })
    ),
  ];

  const { days, unscheduled } = optimizeItinerary(places, 1);
  const all = [...stopsOnly(days[0]), ...unscheduled];

  const verified = all.find((s) => s.name === 'Verified');
  assert.ok(verified, 'the place is somewhere in the output');
  assert.deepEqual(verified.geo, geo, 'its verification travelled with it');

  assert.ok(
    all.every((s) => s.geo && typeof s.geo.status === 'string'),
    'every stop carries a status, scheduled or not'
  );
});

test('a place with no geo block schedules with geo null rather than undefined', () => {
  const { days } = optimizeItinerary([place({ name: 'Plain', durationMin: 60 })], 1);
  assert.equal(stopsOnly(days[0])[0].geo, null);
});
