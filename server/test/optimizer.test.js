import test from 'node:test';
import assert from 'node:assert/strict';

import {
  optimizeItinerary,
  clusterPlaces,
  routeDay,
  CAPACITY_MIN,
  DAY_END_MIN,
} from '../services/optimizer.js';

/* ------------------------------------------------------------------ *
 * helpers
 * ------------------------------------------------------------------ */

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

function clockToMin(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function stopsOnly(day) {
  return day.stops.filter((s) => s.type === 'stop');
}

function names(day) {
  return stopsOnly(day).map((s) => s.name);
}

// Two tight groups ~450 km apart: Paris-ish and Munich-ish.
const PARIS = [
  place({ name: 'Louvre', lat: 48.8606, lng: 2.3376, priority: 5 }),
  place({ name: 'Eiffel Tower', lat: 48.8584, lng: 2.2945, priority: 4 }),
  place({ name: 'Notre-Dame', lat: 48.853, lng: 2.3499, priority: 4 }),
];
const MUNICH = [
  place({ name: 'Marienplatz', lat: 48.1374, lng: 11.5755, priority: 5 }),
  place({ name: 'Englischer Garten', lat: 48.1642, lng: 11.6056, priority: 3 }),
  place({ name: 'Deutsches Museum', lat: 48.1298, lng: 11.5832, priority: 4 }),
];

/* ------------------------------------------------------------------ *
 * 1. Two geographic clusters split correctly across 2 days
 * ------------------------------------------------------------------ */

test('two geographic clusters are split across 2 days', () => {
  const { days, unscheduled } = optimizeItinerary([...PARIS, ...MUNICH], 2);

  assert.equal(days.length, 2);
  assert.equal(unscheduled.length, 0);

  const sets = days.map((d) => new Set(names(d)));
  const parisNames = PARIS.map((p) => p.name);
  const munichNames = MUNICH.map((p) => p.name);

  const parisDay = sets.findIndex((s) => s.has('Louvre'));
  const munichDay = parisDay === 0 ? 1 : 0;

  // No day mixes the two cities.
  for (const n of parisNames) assert.ok(sets[parisDay].has(n), `${n} in Paris day`);
  for (const n of munichNames) assert.ok(sets[munichDay].has(n), `${n} in Munich day`);
  assert.equal(sets[parisDay].size, 3);
  assert.equal(sets[munichDay].size, 3);
});

test('clusterPlaces keeps distant groups apart and covers every place', () => {
  const clusters = clusterPlaces([...PARIS, ...MUNICH], 2);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].length + clusters[1].length, 6);
  for (const cluster of clusters) {
    const cities = new Set(cluster.map((p) => (p.lng < 6 ? 'paris' : 'munich')));
    assert.equal(cities.size, 1, 'a cluster must not mix cities');
  }
});

test('each day starts at its highest-priority stop', () => {
  const { days } = optimizeItinerary([...PARIS, ...MUNICH], 2);
  for (const day of days) {
    const stops = stopsOnly(day);
    const top = Math.max(...stops.map((s) => s.priority));
    assert.equal(stops[0].priority, top);
  }
});

/* ------------------------------------------------------------------ *
 * 2. Overload: stops are dropped and the day still ends on time
 * ------------------------------------------------------------------ */

test('an overloaded single day sheds stops and ends by 19:00', () => {
  // 10 x 240 min = 2400 min of sightseeing crammed into one day.
  const crowd = Array.from({ length: 10 }, (_, i) =>
    place({
      name: `Big ${i + 1}`,
      lat: 48.86 + i * 0.001,
      lng: 2.33 + i * 0.001,
      durationMin: 240,
      priority: i + 1 > 5 ? 5 : i + 1,
    })
  );

  const { days, unscheduled } = optimizeItinerary(crowd, 1);

  assert.equal(days.length, 1);
  assert.ok(unscheduled.length > 0, 'some stops must not fit');
  assert.equal(stopsOnly(days[0]).length + unscheduled.length, 10);

  assert.ok(
    days[0].endMin <= DAY_END_MIN,
    `day ended at ${days[0].endTime}, expected <= 19:00`
  );
  assert.ok(clockToMin(days[0].endTime) <= DAY_END_MIN);

  // What was dropped is lower priority than what was kept.
  const keptMin = Math.min(...stopsOnly(days[0]).map((s) => s.priority));
  const droppedMax = Math.max(...unscheduled.map((s) => s.priority));
  assert.ok(droppedMax <= keptMin);

  for (const dropped of unscheduled) {
    assert.equal(typeof dropped.reason, 'string');
  }
});

test('overflow moves to a nearby day with room instead of being dropped', () => {
  // Day A is jammed; a second cluster ~6 km away is nearly empty.
  const jammed = Array.from({ length: 3 }, (_, i) =>
    place({
      name: `Jam ${i + 1}`,
      lat: 48.86 + i * 0.002,
      lng: 2.33 + i * 0.002,
      durationMin: 240,
      priority: 5 - i,
    })
  );
  const spare = [
    place({ name: 'Spare', lat: 48.9, lng: 2.4, durationMin: 60, priority: 5 }),
  ];

  const { days, unscheduled } = optimizeItinerary([...jammed, ...spare], 2);

  const total =
    days.reduce((n, d) => n + stopsOnly(d).length, 0) + unscheduled.length;
  assert.equal(total, 4);
  assert.equal(unscheduled.length, 0, 'the nearby day had room for the shed stop');

  for (const day of days) {
    assert.ok(routeDay(stopsOnly(day)).loadMin <= CAPACITY_MIN);
    assert.ok(day.endMin <= DAY_END_MIN, `day ${day.day} ends at ${day.endTime}`);
  }
});

test('a day too far to reach is not used as overflow space', () => {
  // Same jam, but the spare day is ~450 km away: an 18 hour round trip of
  // travel cannot fit in a 540 minute day, so the stop is dropped instead.
  const jammed = Array.from({ length: 3 }, (_, i) =>
    place({
      name: `Jam ${i + 1}`,
      lat: 48.86 + i * 0.002,
      lng: 2.33 + i * 0.002,
      durationMin: 240,
      priority: 5 - i,
    })
  );
  const faraway = [
    place({ name: 'Faraway', lat: 48.1374, lng: 11.5755, durationMin: 60, priority: 5 }),
  ];

  const { days, unscheduled } = optimizeItinerary([...jammed, ...faraway], 2);

  assert.equal(unscheduled.length, 1);
  assert.equal(unscheduled[0].name, 'Jam 3', 'the lowest-priority stop is shed');
  assert.equal(days.reduce((n, d) => n + stopsOnly(d).length, 0), 3);
  for (const day of days) {
    assert.ok(day.endMin <= DAY_END_MIN);
  }
});

test('no scheduled day exceeds the capacity budget', () => {
  const many = Array.from({ length: 24 }, (_, i) =>
    place({
      name: `Stop ${i + 1}`,
      lat: 48.85 + (i % 6) * 0.01,
      lng: 2.3 + Math.floor(i / 6) * 0.01,
      durationMin: 120,
      priority: (i % 5) + 1,
    })
  );

  const { days } = optimizeItinerary(many, 3);
  for (const day of days) {
    const load = routeDay(stopsOnly(day)).loadMin;
    assert.ok(load <= CAPACITY_MIN, `day ${day.day} load ${load} > ${CAPACITY_MIN}`);
    assert.ok(day.endMin <= DAY_END_MIN);
  }
});

/* ------------------------------------------------------------------ *
 * 3. Lunch
 * ------------------------------------------------------------------ */

test('a full day contains exactly one 60 minute lunch block at/after 12:00', () => {
  const full = Array.from({ length: 4 }, (_, i) =>
    place({
      name: `Sight ${i + 1}`,
      lat: 48.86 + i * 0.005,
      lng: 2.33 + i * 0.005,
      durationMin: 120,
      priority: 4,
    })
  );

  const { days } = optimizeItinerary(full, 1);
  const lunches = days[0].stops.filter((s) => s.type === 'lunch');

  assert.equal(lunches.length, 1);
  assert.equal(lunches[0].durationMin, 60);
  assert.ok(clockToMin(lunches[0].startTime) >= 12 * 60);
  assert.equal(
    clockToMin(lunches[0].endTime) - clockToMin(lunches[0].startTime),
    60
  );
  assert.deepEqual(days[0].lunch, {
    startTime: lunches[0].startTime,
    endTime: lunches[0].endTime,
  });
});

test('timeline is chronological and gaps equal travel time', () => {
  const full = Array.from({ length: 4 }, (_, i) =>
    place({
      name: `Sight ${i + 1}`,
      lat: 48.86 + i * 0.01,
      lng: 2.33 + i * 0.01,
      durationMin: 100,
      priority: 3,
    })
  );

  const { days } = optimizeItinerary(full, 1);
  const items = days[0].stops;

  assert.equal(items[0].startTime, '09:00');
  for (let i = 1; i < items.length; i += 1) {
    assert.ok(
      items[i].startMin >= items[i - 1].endMin,
      'items must not overlap'
    );
  }

  const stops = stopsOnly(days[0]);
  const travelSum = stops.reduce((n, s) => n + s.travelFromPrevMin, 0);
  assert.equal(stops[0].travelFromPrevMin, 0);
  assert.equal(days[0].totalTravelMin, travelSum);
  assert.equal(days[0].endMin, items[items.length - 1].endMin);
});

test('a short morning-only day needs no lunch block', () => {
  const { days } = optimizeItinerary(
    [place({ name: 'Quick stop', lat: 48.86, lng: 2.33, durationMin: 30 })],
    1
  );
  assert.equal(days[0].stops.filter((s) => s.type === 'lunch').length, 0);
  assert.equal(days[0].lunch, null);
  assert.equal(days[0].endTime, '09:30');
});

/* ------------------------------------------------------------------ *
 * 4. Edge cases
 * ------------------------------------------------------------------ */

test('a single place yields a single scheduled stop', () => {
  const { days, unscheduled } = optimizeItinerary(
    [place({ name: 'Solo', lat: 41.9028, lng: 12.4964, durationMin: 90, estCost: 25 })],
    1
  );

  assert.equal(days.length, 1);
  assert.equal(unscheduled.length, 0);
  assert.equal(stopsOnly(days[0]).length, 1);
  assert.equal(days[0].stops[0].startTime, '09:00');
  assert.equal(days[0].endTime, '10:30');
  assert.equal(days[0].totalTravelMin, 0);
  assert.equal(days[0].distanceKm, 0);
  assert.equal(days[0].totalCost, 25);
});

test('more days than places leaves later days empty but well formed', () => {
  const { days, unscheduled } = optimizeItinerary(
    [
      place({ name: 'One', lat: 41.9028, lng: 12.4964 }),
      place({ name: 'Two', lat: 41.9009, lng: 12.4833 }),
    ],
    5
  );

  assert.equal(days.length, 5);
  assert.equal(unscheduled.length, 0);
  assert.equal(
    days.reduce((n, d) => n + stopsOnly(d).length, 0),
    2
  );

  const empty = days.filter((d) => d.stops.length === 0);
  assert.equal(empty.length, 3);
  for (const day of empty) {
    assert.equal(day.endTime, '09:00');
    assert.equal(day.totalTravelMin, 0);
    assert.equal(day.totalCost, 0);
    assert.equal(day.distanceKm, 0);
    assert.equal(day.lunch, null);
  }
  days.forEach((d, i) => assert.equal(d.day, i + 1));
});

test('duplicate coordinates schedule with zero travel distance', () => {
  const dupes = Array.from({ length: 4 }, (_, i) =>
    place({ name: `Twin ${i + 1}`, lat: 35.6895, lng: 139.6917, durationMin: 60 })
  );

  const { days, unscheduled } = optimizeItinerary(dupes, 2);

  assert.equal(unscheduled.length, 0);
  assert.equal(
    days.reduce((n, d) => n + stopsOnly(d).length, 0),
    4
  );
  for (const day of days) {
    assert.equal(day.distanceKm, 0);
    // Only the 5 minute buffer per leg, no distance component.
    assert.equal(day.totalTravelMin, Math.max(0, stopsOnly(day).length - 1) * 5);
  }
});

test('an empty place list produces empty days and no crash', () => {
  const { days, unscheduled } = optimizeItinerary([], 3);
  assert.equal(days.length, 3);
  assert.equal(unscheduled.length, 0);
  for (const day of days) assert.equal(day.stops.length, 0);
});

test('day count is clamped to at least one day', () => {
  const { days } = optimizeItinerary([place({ lat: 1, lng: 1 })], 0);
  assert.equal(days.length, 1);
});

test('the optimizer is deterministic across repeated runs', () => {
  const input = [...PARIS, ...MUNICH];
  const a = optimizeItinerary(input, 2);
  const b = optimizeItinerary(input, 2);
  assert.deepEqual(a, b);
});

test('input order does not change the resulting plan', () => {
  const forward = optimizeItinerary([...PARIS, ...MUNICH], 2);
  const reversed = optimizeItinerary([...MUNICH, ...PARIS].reverse(), 2);
  const key = (r) =>
    r.days
      .map((d) => names(d).slice().sort().join('|'))
      .sort()
      .join(' // ');
  assert.equal(key(forward), key(reversed));
});
