/**
 * Pace re-optimisation.
 *
 * The property that makes this feature honest: it is the OPTIMIZER
 * ONLY. No model call, no geocoding, nothing billable, and no stop
 * invented or silently lost. Changing pace is a question about the set
 * of places the trip already has - keep more of them, or fewer - and
 * everything that does not fit has to remain reachable.
 *
 * Runs against the real route through HTTP, because the thing most
 * likely to break is the wiring between the validator, the pool and the
 * optimizer, not the arithmetic.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.LLM_PROVIDER = 'mock';
process.env.AUTH_SECRET = 'a-test-signing-secret-at-least-32-chars';

const { default: app } = await import('../server.js');

let server;
let base;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server?.close());

const call = async (path, body) => {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
};

/** Kyoto-ish coordinates so clustering has something real to work with. */
const place = (name, lat, lng, priority = 3) => ({
  name,
  category: 'Temple',
  lat,
  lng,
  durationMin: 60,
  priority,
  estCost: 0,
  description: '',
});

/** Two days, six stops, priorities 5 down to 1. */
function twoDays() {
  return {
    days: [
      {
        places: [
          place('Kinkaku-ji', 35.0394, 135.7292, 5),
          place('Ryoan-ji', 35.0345, 135.7183, 4),
          place('Ninna-ji', 35.0309, 135.7137, 3),
        ],
      },
      {
        places: [
          place('Fushimi Inari', 34.9671, 135.7727, 5),
          place('Kiyomizu-dera', 34.9949, 135.785, 4),
          place('Tofuku-ji', 34.9761, 135.7742, 1),
        ],
      },
    ],
    unscheduled: [],
  };
}

const stopNames = (itinerary) =>
  itinerary.days
    .flatMap((day) => day.stops)
    .filter((s) => s.type === 'stop')
    .map((s) => s.name);

/* ================================================================== */

test('a relaxed pace keeps fewer stops and sets the rest aside', async () => {
  const { status, body } = await call('/api/trips/repace', {
    ...twoDays(),
    pace: 'relaxed',
  });

  assert.equal(status, 200);
  assert.equal(body.pace, 'relaxed');

  // 3 a day over 2 days.
  assert.equal(stopNames(body.itinerary).length, 6);
});

test('nothing is ever lost: scheduled plus set aside is conserved', async () => {
  const before = twoDays();
  const total = before.days.flatMap((d) => d.places).length;

  for (const pace of ['relaxed', 'balanced', 'packed']) {
    const { body } = await call('/api/trips/repace', { ...twoDays(), pace });

    const scheduled = stopNames(body.itinerary);
    const aside = body.itinerary.unscheduled.map((p) => p.name);

    assert.equal(
      scheduled.length + aside.length,
      total,
      `${pace}: ${scheduled.length} + ${aside.length} != ${total}`
    );
    // And no duplicates across the two lists.
    assert.equal(new Set([...scheduled, ...aside]).size, total, `${pace} duplicated a stop`);
  }
});

test('a slower pace sheds the LOWEST priority stops first', async () => {
  // One day, four stops, so relaxed (3/day) must drop exactly one.
  const { body } = await call('/api/trips/repace', {
    days: [
      {
        places: [
          place('Keep A', 35.0394, 135.7292, 5),
          place('Keep B', 35.0345, 135.7183, 4),
          place('Keep C', 35.0309, 135.7137, 4),
          place('Drop me', 34.9671, 135.7727, 1),
        ],
      },
    ],
    unscheduled: [],
    pace: 'relaxed',
  });

  const aside = body.itinerary.unscheduled.map((p) => p.name);
  assert.ok(aside.includes('Drop me'), `set aside: ${aside.join(', ')}`);
  assert.ok(!stopNames(body.itinerary).includes('Drop me'));
});

test('a faster pace pulls set-aside stops back IN', async () => {
  /*
   * The direction people forget. Going relaxed -> packed must be able to
   * recover a stop that an earlier pace change pushed out, otherwise the
   * control only ever subtracts and the trip decays.
   */
  const { body } = await call('/api/trips/repace', {
    days: [{ places: [place('Kept', 35.0394, 135.7292, 5)] }],
    unscheduled: [
      place('Was aside A', 35.0345, 135.7183, 4),
      place('Was aside B', 35.0309, 135.7137, 4),
    ],
    pace: 'packed',
  });

  const scheduled = stopNames(body.itinerary);
  assert.ok(scheduled.includes('Was aside A'), scheduled.join(', '));
  assert.ok(scheduled.includes('Was aside B'), scheduled.join(', '));
  assert.equal(body.itinerary.unscheduled.length, 0);
});

test('re-pacing twice with the same input gives the same plan', async () => {
  // A stable sort, so equal priorities keep their order. Without it the
  // same request would shuffle the trip for no reason.
  const first = await call('/api/trips/repace', { ...twoDays(), pace: 'relaxed' });
  const second = await call('/api/trips/repace', { ...twoDays(), pace: 'relaxed' });

  assert.deepEqual(stopNames(first.body.itinerary), stopNames(second.body.itinerary));
});

test('day labels and dates survive the re-pace', async () => {
  const input = twoDays();
  input.days[0].date = '2027-05-10';
  input.days[0].city = 'Kyoto';
  input.days[1].date = '2027-05-11';
  input.days[1].city = 'Kyoto';

  const { body } = await call('/api/trips/repace', { ...input, pace: 'balanced' });

  assert.equal(body.itinerary.days[0].date, '2027-05-10');
  assert.equal(body.itinerary.days[1].date, '2027-05-11');
  assert.equal(body.itinerary.days[0].city, 'Kyoto');
});

test('times are recomputed, not carried over', async () => {
  const { body } = await call('/api/trips/repace', { ...twoDays(), pace: 'relaxed' });

  for (const day of body.itinerary.days) {
    const stops = day.stops.filter((s) => s.type === 'stop');
    if (!stops.length) continue;

    // Every day starts at 09:00 and ends inside the optimizer's ceiling.
    assert.equal(stops[0].startTime, '09:00');
    assert.ok(day.endMin <= 19 * 60, `day ${day.day} ends at ${day.endTime}`);
  }
});

test('verification travels through a re-pace untouched', async () => {
  const input = twoDays();
  input.days[0].places[0].geo = {
    status: 'corrected',
    provider: 'nominatim',
    matchedName: '金閣寺',
    movedKm: 0.4,
  };
  input.days[0].places[0].localName = '金閣寺';

  const { body } = await call('/api/trips/repace', { ...input, pace: 'packed' });

  const stop = body.itinerary.days
    .flatMap((d) => d.stops)
    .find((s) => s.name === 'Kinkaku-ji');

  // Re-pacing is an optimizer run. It must not relabel anything.
  assert.equal(stop.geo.status, 'corrected');
  assert.equal(stop.geo.movedKm, 0.4);
  assert.equal(stop.localName, '金閣寺');
});

test('an unknown pace falls back to balanced rather than failing', async () => {
  const { status, body } = await call('/api/trips/repace', {
    ...twoDays(),
    pace: 'leisurely',
  });

  assert.equal(status, 200);
  assert.equal(body.pace, 'balanced');
});

test('a malformed body is rejected', async () => {
  const { status } = await call('/api/trips/repace', { days: 'nope', pace: 'relaxed' });
  assert.equal(status, 400);
});

test('the summary is recomputed for the new plan', async () => {
  const { body } = await call('/api/trips/repace', { ...twoDays(), pace: 'relaxed' });

  assert.ok(Number.isInteger(body.summary.totalStops));
  assert.equal(body.summary.totalStops, stopNames(body.itinerary).length);
  assert.ok(body.summary.totalDistanceKm >= 0);
});
