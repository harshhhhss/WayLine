/**
 * The geocoding circuit breaker.
 *
 * Two kinds of test here, and the second kind matters more.
 *
 * The first kind exercises the state machine: closed -> open on repeated
 * failure, open -> half-open after the cooldown, half-open -> closed on a
 * successful probe or back to open on a failed one.
 *
 * The second kind pins the CONSTRAINT: a breaker may only skip a provider.
 * It must never change how a result is scored, matched or labelled, and
 * with every provider healthy the verification statuses must be identical
 * to what they were before the breaker existed. That is the test that stops
 * a future change to this file quietly altering what "verified" means.
 *
 * The clock is injected throughout, so nothing sleeps.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CircuitBreaker,
  CLOSED,
  OPEN,
  HALF_OPEN,
  DEFAULT_THRESHOLD,
  DEFAULT_COOLDOWN_MS,
} from '../services/geocoding/breaker.js';

import {
  geocodePlaces,
  verifyPlace,
  resetRateGates,
  STATUS_CONFIRMED,
  STATUS_UNCONFIRMED,
} from '../services/geocode.js';

/** A breaker with a clock we control. */
function makeBreaker(options = {}) {
  const clock = { t: 1_000_000 };
  const breaker = new CircuitBreaker({
    threshold: 3,
    cooldownMs: 60_000,
    now: () => clock.t,
    ...options,
  });
  return { breaker, clock };
}

test.beforeEach(() => {
  resetRateGates();
});

/* ================================================================== *
 * CLOSED
 * ================================================================== */

test('a breaker starts closed and allows everything', () => {
  const { breaker } = makeBreaker();

  assert.equal(breaker.state('photon'), CLOSED);
  for (let i = 0; i < 50; i += 1) {
    assert.equal(breaker.allow('photon'), true);
  }
});

test('failures below the threshold do not open it', () => {
  const { breaker } = makeBreaker();

  breaker.recordFailure('photon');
  breaker.recordFailure('photon');

  assert.equal(breaker.state('photon'), CLOSED);
  assert.equal(breaker.allow('photon'), true);
});

test('a success resets the consecutive count', () => {
  const { breaker } = makeBreaker();

  // Flaky but usable: fail, fail, succeed, fail, fail. Never 3 in a row,
  // so it must stay closed - tripping on cumulative failures would
  // eventually take out a provider that works most of the time.
  breaker.recordFailure('photon');
  breaker.recordFailure('photon');
  breaker.recordSuccess('photon');
  breaker.recordFailure('photon');
  breaker.recordFailure('photon');

  assert.equal(breaker.state('photon'), CLOSED);
});

test('breakers are independent per provider', () => {
  const { breaker } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');

  assert.equal(breaker.state('photon'), OPEN);
  assert.equal(breaker.state('nominatim'), CLOSED);
  assert.equal(breaker.allow('nominatim'), true);
});

/* ================================================================== *
 * OPEN
 * ================================================================== */

test('the threshold opens the breaker', () => {
  const { breaker } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');

  assert.equal(breaker.state('photon'), OPEN);
  assert.equal(breaker.allow('photon'), false);
});

test('an open breaker skips instantly, for the whole cooldown', () => {
  const { breaker, clock } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');

  clock.t += 59_000;
  assert.equal(breaker.allow('photon'), false);
  assert.equal(breaker.state('photon'), OPEN);
});

test('the remaining cooldown is reported and counts down', () => {
  const { breaker, clock } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  assert.equal(breaker.cooldownRemaining('photon'), 60_000);

  clock.t += 20_000;
  assert.equal(breaker.cooldownRemaining('photon'), 40_000);

  clock.t += 50_000;
  assert.equal(breaker.cooldownRemaining('photon'), 0);
});

test('a custom threshold is honoured', () => {
  const { breaker } = makeBreaker({ threshold: 1 });

  breaker.recordFailure('photon');
  assert.equal(breaker.state('photon'), OPEN);
});

/* ================================================================== *
 * HALF-OPEN
 * ================================================================== */

test('the cooldown expiring moves it to half-open', () => {
  const { breaker, clock } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  clock.t += 60_000;

  assert.equal(breaker.state('photon'), HALF_OPEN);
});

test('half-open lets exactly one probe through', () => {
  const { breaker, clock } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  clock.t += 60_000;

  assert.equal(breaker.allow('photon'), true, 'the probe should be allowed');
  // A recovering provider gets ONE caller's patience, not everybody's.
  assert.equal(breaker.allow('photon'), false);
  assert.equal(breaker.allow('photon'), false);
});

test('a successful probe closes the breaker', () => {
  const { breaker, clock } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  clock.t += 60_000;

  breaker.allow('photon');
  breaker.recordSuccess('photon');

  assert.equal(breaker.state('photon'), CLOSED);
  assert.equal(breaker.allow('photon'), true);
});

test('a failed probe re-opens immediately, without re-reaching the threshold', () => {
  const { breaker, clock } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  clock.t += 60_000;

  breaker.allow('photon');
  breaker.recordFailure('photon');

  // The probe existed to ask "is it back yet". The answer was no, so there
  // is nothing to be gained by letting two more requests find out slowly.
  assert.equal(breaker.state('photon'), OPEN);
  assert.equal(breaker.cooldownRemaining('photon'), 60_000);
});

test('a failed probe starts a fresh cooldown rather than resuming the old one', () => {
  const { breaker, clock } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  clock.t += 60_000;
  breaker.allow('photon');
  breaker.recordFailure('photon');

  clock.t += 59_000;
  assert.equal(breaker.state('photon'), OPEN);

  clock.t += 1_000;
  assert.equal(breaker.state('photon'), HALF_OPEN);
});

test('a breaker recovers over a realistic outage and restoration', () => {
  const { breaker, clock } = makeBreaker();

  // Down.
  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  assert.equal(breaker.state('photon'), OPEN);

  // Still down after the first cooldown.
  clock.t += 60_000;
  assert.equal(breaker.allow('photon'), true);
  breaker.recordFailure('photon');
  assert.equal(breaker.state('photon'), OPEN);

  // Back up by the second.
  clock.t += 60_000;
  assert.equal(breaker.allow('photon'), true);
  breaker.recordSuccess('photon');
  assert.equal(breaker.state('photon'), CLOSED);
});

/* ================================================================== *
 * Bookkeeping
 * ================================================================== */

test('describe reports state without disturbing it', () => {
  const { breaker } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  breaker.recordFailure('nominatim');

  const snapshot = breaker.describe();

  assert.equal(snapshot.photon.state, OPEN);
  assert.equal(snapshot.nominatim.state, CLOSED);
  assert.equal(snapshot.nominatim.failures, 1);
  // Reading must not consume the probe slot.
  assert.equal(breaker.allow('nominatim'), true);
});

test('reset forgets everything', () => {
  const { breaker } = makeBreaker();

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  breaker.reset();

  assert.equal(breaker.state('photon'), CLOSED);
  assert.deepEqual(breaker.describe(), {});
});

test('the shipped defaults are the documented ones', () => {
  // 2, not 3: the threshold is the number of ~26-second requests a user
  // waits through before the breaker starts helping.
  assert.equal(DEFAULT_THRESHOLD, 2);
  assert.equal(DEFAULT_COOLDOWN_MS, 60_000);
});

test('the threshold stays configurable', () => {
  const strict = new CircuitBreaker({ threshold: 1, now: () => 0 });
  strict.recordFailure('photon');
  assert.equal(strict.state('photon'), OPEN);

  const patient = new CircuitBreaker({ threshold: 5, now: () => 0 });
  for (let i = 0; i < 4; i += 1) patient.recordFailure('photon');
  assert.equal(patient.state('photon'), CLOSED);
  patient.recordFailure('photon');
  assert.equal(patient.state('photon'), OPEN);
});

test('state changes are reported to a listener', () => {
  const seen = [];
  const { breaker, clock } = makeBreaker({
    onChange: (name, from, to) => seen.push(`${name}:${from}->${to}`),
  });

  for (let i = 0; i < 3; i += 1) breaker.recordFailure('photon');
  clock.t += 60_000;
  breaker.state('photon');
  breaker.allow('photon');
  breaker.recordSuccess('photon');

  assert.deepEqual(seen, [
    'photon:closed->open',
    'photon:open->half-open',
    'photon:half-open->closed',
  ]);
});

/* ================================================================== *
 * THE CONSTRAINT: skipping only. Never scoring, matching or labelling.
 * ================================================================== */

const KYOTO = { lat: 35.0115754, lng: 135.7681441 };

function feature(name, lat, lng, osm_value = 'attraction') {
  return {
    type: 'Feature',
    properties: { name, osm_value, osm_key: 'tourism' },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

/** A healthy Photon that always answers. */
const healthyPhoton = async () => ({
  ok: true,
  status: 200,
  json: async () => ({
    features: [feature('Kinkaku-ji', 35.0394, 135.7292)],
  }),
});

test('with every provider healthy the breaker never opens', async () => {
  const { breaker } = makeBreaker();

  const places = Array.from({ length: 12 }, () => ({
    name: 'Kinkaku-ji',
    lat: 35.0394,
    lng: 135.7292,
  }));

  await geocodePlaces(places, {
    destination: 'Kyoto',
    anchor: KYOTO,
    fetchImpl: healthyPhoton,
    env: { GEOCODER_PROVIDERS: 'photon' },
    breaker,
  });

  assert.equal(breaker.state('photon'), CLOSED);
  assert.deepEqual(breaker.describe().photon.failures, 0);
});

test('a healthy chain produces the same statuses with and without a breaker', async () => {
  /*
   * The guarantee in the brief, tested directly: identical verification
   * output when nothing is failing. One run with a breaker, one with a
   * breaker that can never open, compared field by field.
   */
  const places = [
    { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
    { name: 'Nowhere At All', lat: 35.02, lng: 135.75 },
  ];

  const fetchImpl = async (url) =>
    String(url).includes('Nowhere')
      ? { ok: true, status: 200, json: async () => ({ features: [] }) }
      : healthyPhoton();

  const options = {
    destination: 'Kyoto',
    anchor: KYOTO,
    fetchImpl,
    env: { GEOCODER_PROVIDERS: 'photon' },
  };

  resetRateGates();
  const withBreaker = await geocodePlaces(places, {
    ...options,
    breaker: makeBreaker().breaker,
  });

  resetRateGates();
  const withoutBreaker = await geocodePlaces(places, {
    ...options,
    // threshold of Infinity: present, but can never open.
    breaker: makeBreaker({ threshold: Number.MAX_SAFE_INTEGER }).breaker,
  });

  const statuses = (result) => result.places.map((p) => p.geo.status);
  const coords = (result) => result.places.map((p) => `${p.lat},${p.lng}`);

  assert.deepEqual(statuses(withBreaker), statuses(withoutBreaker));
  assert.deepEqual(coords(withBreaker), coords(withoutBreaker));
  assert.deepEqual(withBreaker.stats, withoutBreaker.stats);

  // And the statuses are the real ones, not two identical wrong answers.
  assert.equal(withBreaker.places[0].geo.status, STATUS_CONFIRMED);
  assert.equal(withBreaker.places[1].geo.status, STATUS_UNCONFIRMED);
});

test('an open breaker skips a provider without relabelling anything', async () => {
  const { breaker } = makeBreaker({ threshold: 1 });

  // Photon is dead; Nominatim answers.
  let photonCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('photon')) {
      photonCalls += 1;
      throw new Error('ECONNRESET');
    }
    return {
      ok: true,
      status: 200,
      json: async () => [
        {
          lat: '35.0394',
          lon: '135.7292',
          name: 'Kinkaku-ji',
          display_name: 'Kinkaku-ji, Kyoto',
          category: 'tourism',
          type: 'attraction',
          addresstype: 'tourism',
        },
      ],
    };
  };

  const env = { GEOCODER_PROVIDERS: 'photon,nominatim' };
  const options = { destination: 'Kyoto', anchor: KYOTO, fetchImpl, env, breaker };

  const first = await verifyPlace(
    { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
    options
  );
  const callsAfterFirst = photonCalls;

  const second = await verifyPlace(
    { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
    options
  );

  // Photon was not contacted the second time.
  assert.equal(photonCalls, callsAfterFirst, 'photon should have been skipped');
  assert.equal(breaker.state('photon'), OPEN);

  // And the ANSWER is unchanged: same status, same provider, same place.
  assert.equal(first.geo.status, STATUS_CONFIRMED);
  assert.equal(second.geo.status, STATUS_CONFIRMED);
  assert.equal(second.geo.provider, 'nominatim');
  assert.equal(second.lat, first.lat);
  assert.equal(second.lng, first.lng);
});

test('when every provider is skipped the place is unconfirmed, not invented', async () => {
  const { breaker } = makeBreaker({ threshold: 1 });

  const fetchImpl = async () => {
    throw new Error('ECONNRESET');
  };
  const env = { GEOCODER_PROVIDERS: 'photon,nominatim' };
  const options = { destination: 'Kyoto', anchor: KYOTO, fetchImpl, env, breaker };

  await verifyPlace({ name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 }, options);

  // Both breakers are now open. The next lookup touches the network zero
  // times - and must still report honestly rather than claiming anything.
  let calls = 0;
  const counting = async () => {
    calls += 1;
    throw new Error('ECONNRESET');
  };

  const result = await verifyPlace(
    { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
    { ...options, fetchImpl: counting }
  );

  assert.equal(calls, 0, 'no provider should have been contacted');
  assert.notEqual(result.geo.status, STATUS_CONFIRMED);
  // The model's own coordinates are kept untouched, exactly as they are
  // when every provider fails the slow way.
  assert.equal(result.lat, 35.0394);
  assert.equal(result.lng, 135.7292);
});
