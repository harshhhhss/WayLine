/**
 * Geocoder tests.
 *
 * `fetch` is stubbed throughout, for two reasons: Photon is a free public
 * service that should not be hit by a test suite, and its availability from
 * any given network is not guaranteed (it dropped out entirely while this was
 * being written).
 *
 * The canned responses below are the real shapes Photon returned for these
 * queries - GeoJSON [lon, lat] order, `properties.osm_value`, local-script or
 * English names - including the three mismatches that drove the ranking fix.
 */

import test from 'node:test';
import { CircuitBreaker } from '../services/geocoding/breaker.js';
import assert from 'node:assert/strict';

import {
  geocodePlaces,
  verifyPlace,
  geocodeDestination,
  buildQueries,
  featureToPoint,
  pickBestCandidate,
  kindTier,
  summarizeGeocoding,
  CONFIRM_RADIUS_KM,
  MAX_KM_FROM_ANCHOR,
  MAX_CONCURRENCY,
  BACKENDS,
  backendOrder,
  resetRateGates,
  DEFAULT_BACKEND_ORDER,
  STATUS_CONFIRMED,
  STATUS_CORRECTED,
  STATUS_UNCONFIRMED,
  STATUS_UNCHECKED,
} from '../services/geocode.js';

/**
 * Clear the process-wide geocoder state between tests.
 *
 * `resetRateGates` clears both the per-backend rate gates and the circuit
 * breaker. Several tests below deliberately make a backend fail - enough
 * times, in a row, to trip the breaker - and without this reset the next
 * test's lookups are skipped rather than attempted, so a perfectly good
 * place arrives `unchecked` in a test that has nothing to do with outages.
 *
 * The other geocoder test files already did this; this one did not, which
 * is exactly why it was the only file that broke.
 */
test.beforeEach(() => {
  resetRateGates();
});

/**
 * A breaker that can never open.
 *
 * Most tests in this file are about MATCHING - what counts as a
 * confirmation, where the anchor gate sits, how statuses differ - and the
 * circuit breaker is not what they are exercising. Several of them
 * deliberately make a provider fail, which with the shipped threshold of 2
 * trips the breaker part-way through and changes what the REST of the test
 * is measuring.
 *
 * Passing this isolates the concern. Breaker behaviour has its own file,
 * test/geocode-breaker.test.js, where it is tested properly.
 */
const noBreaker = () => new CircuitBreaker({ threshold: Number.MAX_SAFE_INTEGER });

const KYOTO = { lat: 35.0115754, lng: 135.7681441 };

/** Build a Photon-shaped feature. Note the [lon, lat] coordinate order. */
function feature(name, lat, lng, osm_value = 'attraction') {
  return {
    type: 'Feature',
    properties: { name, osm_value, osm_key: 'tourism', city: 'Kyoto' },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

function collection(features) {
  return { type: 'FeatureCollection', features };
}

/**
 * A fetch stub driven by a {substring: features} table.
 * Records every URL so tests can assert on query variants and concurrency.
 */
function stubFetch(table, { onCall } = {}) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (onCall) await onCall(url, calls.length);

    // URLSearchParams encodes a space as '+', and decodeURIComponent leaves
    // '+' alone - so decode, then undo the plus, or no key with a space in it
    // will ever match.
    const decoded = decodeURIComponent(String(url)).replace(/\+/g, ' ');
    const match = Object.keys(table).find((key) => decoded.includes(key));
    const value = match ? table[match] : [];

    if (value instanceof Error) throw value;
    if (typeof value === 'number') {
      return { ok: false, status: value, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => collection(value) };
  };
  impl.calls = calls;
  return impl;
}

/* ------------------------------------------------------------------ *
 * Coordinate parsing
 * ------------------------------------------------------------------ */

test('GeoJSON coordinates are read as [lon, lat], not [lat, lon]', () => {
  const point = featureToPoint(feature('Kinkaku-ji', 35.0395, 135.7295));
  assert.equal(point.lat, 35.0395);
  assert.equal(point.lng, 135.7295);
});

test('features without usable coordinates are rejected', () => {
  assert.equal(featureToPoint(null), null);
  assert.equal(featureToPoint({ geometry: { coordinates: [] } }), null);
  assert.equal(
    featureToPoint({ geometry: { coordinates: ['x', 'y'] } }),
    null
  );
  // Latitude 135 is impossible - this is a lat/lon swap at the source.
  assert.equal(
    featureToPoint({ geometry: { coordinates: [35.0, 135.7] } }),
    null,
    'a swapped pair is rejected rather than silently accepted'
  );
});

/* ------------------------------------------------------------------ *
 * Kind tiers - the ranking fix
 * ------------------------------------------------------------------ */

test('attractions outrank map furniture', () => {
  assert.equal(kindTier('place_of_worship'), 0);
  assert.equal(kindTier('castle'), 0);
  assert.equal(kindTier('suburb'), 0, 'a district is a valid answer');
  assert.equal(kindTier('boundary_stone'), 2);
  assert.equal(kindTier('memorial'), 2);
  assert.equal(kindTier('information'), 2);
  assert.equal(kindTier('something_unknown'), 1);
  assert.equal(kindTier(''), 1);
});

test('a boundary stone never beats the temple it names', () => {
  // Observed live: "Kiyomizu-dera" matched "Kiyomizu Temple boundary mark"
  // because the stone happened to be marginally closer to the model's guess.
  const best = pickBestCandidate(
    [
      feature('Kiyomizu Temple boundary mark', 34.99435, 135.78445, 'boundary_stone'),
      feature('Kiyomizu-dera', 34.9949, 135.785, 'place_of_worship'),
    ],
    { anchor: KYOTO, target: { lat: 34.99435, lng: 135.78445 } }
  );

  assert.equal(best.name, 'Kiyomizu-dera');
  assert.equal(best.tier, 0);
});

test('a memorial to a castle never beats the castle', () => {
  // Observed live: a Nijo Castle coordinate 25km out selected
  // "Former Nijo Castle Ruins" [memorial]. The castle must win regardless.
  const best = pickBestCandidate(
    [
      feature('Former Nijo Castle Ruins', 35.0199, 135.7579, 'memorial'),
      feature('Nijo Castle', 35.0142, 135.7481, 'castle'),
    ],
    { anchor: KYOTO, target: { lat: 35.2, lng: 135.6 } }
  );

  assert.equal(best.name, 'Nijo Castle');
});

test('within the same tier, the geocoder own ranking is respected', () => {
  const best = pickBestCandidate(
    [
      feature('First by relevance', 35.05, 135.8, 'attraction'),
      feature('Second but nearer', 35.0116, 135.7682, 'attraction'),
    ],
    { anchor: KYOTO, target: KYOTO }
  );
  assert.equal(best.name, 'First by relevance');
});

test('a namesake in another country is not eligible', () => {
  // Kyoto Gardens, Florida. Photon ranks it highly for a bare name.
  const best = pickBestCandidate(
    [feature('Kyoto Gardens', 26.7153, -80.0534, 'garden')],
    { anchor: KYOTO, target: KYOTO }
  );
  assert.equal(best, null, 'the anchor gate rejects it');
});

test('an empty or all-ineligible feature list yields no candidate', () => {
  assert.equal(pickBestCandidate([], { anchor: KYOTO }), null);
  assert.equal(pickBestCandidate(undefined, { anchor: KYOTO }), null);
});

/* ------------------------------------------------------------------ *
 * Query variants
 * ------------------------------------------------------------------ */

test('the destination-qualified query is tried before the bare name', () => {
  assert.deepEqual(buildQueries('Kinkaku-ji', 'Kyoto'), [
    'Kinkaku-ji, Kyoto',
    'Kinkaku-ji',
  ]);
});

test('a place that already names its city is not doubled up', () => {
  // "Kyoto Tower, Kyoto" is a worse query than "Kyoto Tower".
  assert.deepEqual(buildQueries('Kyoto Tower', 'Kyoto'), ['Kyoto Tower']);
  assert.deepEqual(buildQueries('Kyoto', 'Kyoto'), ['Kyoto']);
});

test('a nameless place produces no queries', () => {
  assert.deepEqual(buildQueries('', 'Kyoto'), []);
  assert.deepEqual(buildQueries(null, 'Kyoto'), []);
});

test('the bare-name variant rescues a place the qualified query misses', async () => {
  const fetchImpl = stubFetch({
    'Arashiyama Bamboo Grove, Kyoto': [],
    'Arashiyama Bamboo Grove': [
      feature('Arashiyama Bamboo Grove', 35.017, 135.6716, 'attraction'),
    ],
  });

  const result = await verifyPlace(
    { name: 'Arashiyama Bamboo Grove', lat: 35.017, lng: 135.6716 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CONFIRMED);
  assert.equal(result.geo.query, 'Arashiyama Bamboo Grove');
  assert.equal(fetchImpl.calls.length, 2, 'both variants were tried');
});

test('a tight first-variant match skips the second request', async () => {
  const fetchImpl = stubFetch({
    'Kinkaku-ji, Kyoto': [feature('Kinkaku-ji', 35.0395, 135.7295, 'place_of_worship')],
  });

  await verifyPlace(
    { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(fetchImpl.calls.length, 1, 'Photon was spared a second query');
});

test('when both variants match, the closer one wins', async () => {
  const fetchImpl = stubFetch({
    'Nishiki Market, Kyoto': [feature('Nishiki Far', 35.08, 135.82, 'marketplace')],
    'Nishiki Market': [feature('Nishiki Market', 35.005, 135.7656, 'marketplace')],
  });

  const result = await verifyPlace(
    { name: 'Nishiki Market', lat: 35.005, lng: 135.7649 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.matchedName, 'Nishiki Market');
  assert.equal(result.geo.status, STATUS_CONFIRMED);
});

/* ------------------------------------------------------------------ *
 * Statuses - the rule that matters
 * ------------------------------------------------------------------ */

test('a match at the model coordinates is confirmed', async () => {
  const fetchImpl = stubFetch({
    'Fushimi Inari Taisha': [
      feature('Fushimi Inari Taisha', 34.9672, 135.7734, 'place_of_worship'),
    ],
  });

  const result = await verifyPlace(
    { name: 'Fushimi Inari Taisha', lat: 34.9671, lng: 135.7727 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CONFIRMED);
  assert.ok(result.geo.movedKm < CONFIRM_RADIUS_KM);
  assert.equal(result.geo.matchedName, 'Fushimi Inari Taisha');
  // Gazetteer coordinates win even on a confirm; the move is sub-kilometre.
  assert.equal(result.lat, 34.9672);
});

test('a match far from the model coordinates is corrected, and the coordinates move', async () => {
  const fetchImpl = stubFetch({
    'Nijo Castle': [feature('Nijo Castle', 35.0142, 135.7481, 'castle')],
  });

  const result = await verifyPlace(
    { name: 'Nijo Castle', lat: 35.2, lng: 135.6 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CORRECTED);
  assert.equal(result.lat, 35.0142, 'the model coordinate was replaced');
  assert.equal(result.lng, 135.7481);
  assert.ok(result.geo.movedKm > CONFIRM_RADIUS_KM);
  assert.equal(result.geo.originalLat, 35.2, 'the original is kept for audit');
});

test('no gazetteer entry means unconfirmed, and the coordinates are left alone', async () => {
  const fetchImpl = stubFetch({ 'Zzzqqq Imaginary Temple': [] });

  const result = await verifyPlace(
    { name: 'Zzzqqq Imaginary Temple', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
  assert.equal(result.lat, 35.01, 'unverified coordinates are not touched');
  assert.equal(result.lng, 135.77);
  assert.equal(result.geo.matchedName, '');
});

test('a dead geocoder means unchecked, never verified', async () => {
  // THE critical rule: an unreachable geocoder is not evidence about a place.
  const fetchImpl = stubFetch({ 'Ginkaku-ji': new Error('fetch failed') });

  const result = await verifyPlace(
    { name: 'Ginkaku-ji', lat: 34.8, lng: 135.95 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_UNCHECKED);
  assert.notEqual(result.geo.status, STATUS_CONFIRMED);
  assert.notEqual(result.geo.status, STATUS_CORRECTED);
  assert.equal(result.lat, 34.8, 'coordinates untouched');
  assert.match(result.geo.reason, /unavailable/i);
});

test('unchecked and unconfirmed are distinguished', async () => {
  /*
   * A breaker EACH. These are two separate scenarios - "the geocoder was
   * unreachable" and "the geocoder answered, with nothing" - and sharing
   * one breaker lets the first poison the second: after two failures the
   * provider is skipped, so the second lookup never happens and comes back
   * `unchecked` rather than `unconfirmed`.
   *
   * That skipping is correct behaviour, and it is exactly what makes the
   * two statuses meaningful. It just is not what this test is measuring.
   */
  const dead = await verifyPlace(
    { name: 'A', lat: 35.01, lng: 135.77 },
    {
      anchor: KYOTO,
      destination: 'Kyoto',
      fetchImpl: stubFetch({ A: new Error('down') }),
      breaker: noBreaker(),
    }
  );
  const empty = await verifyPlace(
    { name: 'B', lat: 35.01, lng: 135.77 },
    {
      anchor: KYOTO,
      destination: 'Kyoto',
      fetchImpl: stubFetch({ B: [] }),
      breaker: noBreaker(),
    }
  );

  assert.equal(dead.geo.status, STATUS_UNCHECKED, 'geocoder said nothing at all');
  assert.equal(empty.geo.status, STATUS_UNCONFIRMED, 'geocoder said "no such place"');
});

test('a place with no name is unconfirmed without any request', async () => {
  const fetchImpl = stubFetch({});
  const result = await verifyPlace(
    { name: '  ', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );
  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
  assert.equal(fetchImpl.calls.length, 0);
});

test('a place the model gave no coordinates for can still be corrected', async () => {
  const fetchImpl = stubFetch({
    'Toji Temple': [feature('Toji', 34.9814, 135.7478, 'place_of_worship')],
  });

  const result = await verifyPlace(
    { name: 'Toji Temple', lat: null, lng: null },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CORRECTED);
  assert.equal(result.lat, 34.9814);
  assert.equal(result.geo.movedKm, null, 'nothing to measure a move against');
});

/* ------------------------------------------------------------------ *
 * Retry and backoff
 * ------------------------------------------------------------------ */

test('a transient 500 is retried and then succeeds', async () => {
  let callCount = 0;
  const fetchImpl = async (url) => {
    callCount += 1;
    if (callCount === 1) return { ok: false, status: 500, json: async () => ({}) };
    return {
      ok: true,
      status: 200,
      json: async () =>
        collection([feature('Gion', 35.0036, 135.7752, 'suburb')]),
    };
  };

  const result = await verifyPlace(
    { name: 'Gion', lat: 35.0036, lng: 135.7752 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CONFIRMED);
  assert.equal(callCount, 2, 'retried once, then succeeded');
});

test('a 429 is retried', async () => {
  let callCount = 0;
  const fetchImpl = async () => {
    callCount += 1;
    if (callCount <= 2) return { ok: false, status: 429, json: async () => ({}) };
    return {
      ok: true,
      status: 200,
      json: async () => collection([feature('X', 35.0116, 135.7681, 'attraction')]),
    };
  };

  const result = await verifyPlace(
    { name: 'X', lat: 35.0116, lng: 135.7681 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CONFIRMED);
  assert.equal(callCount, 3, 'backed off twice before succeeding');
});

test('a 400 is not retried - a malformed query will not fix itself', async () => {
  let callCount = 0;
  const fetchImpl = async () => {
    callCount += 1;
    return { ok: false, status: 400, json: async () => ({}) };
  };

  const result = await verifyPlace(
    { name: 'Bad Query', lat: 35.01, lng: 135.77 },
    {
      anchor: KYOTO,
      destination: 'Kyoto',
      fetchImpl,
      // One backend, so the count isolates the retry policy.
      env: { GEOCODER_PROVIDERS: 'photon' },
    }
  );

  assert.equal(result.geo.status, STATUS_UNCHECKED);
  // Two query variants, one attempt each, no retries.
  assert.equal(callCount, 2);
});

test('a hard failure on one backend hands over to the next', async () => {
  let photonCalls = 0;
  let nominatimCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('photon')) {
      photonCalls += 1;
      return { ok: false, status: 400, json: async () => ({}) };
    }
    nominatimCalls += 1;
    return { ok: false, status: 400, json: async () => ({}) };
  };

  const result = await verifyPlace(
    { name: 'Bad Query', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_UNCHECKED);
  assert.equal(photonCalls, 2, 'both variants tried on the first backend');
  assert.equal(nominatimCalls, 2, 'then both on the second');
});

test('retries are exhausted before giving up', async () => {
  let callCount = 0;
  const fetchImpl = async () => {
    callCount += 1;
    return { ok: false, status: 503, json: async () => ({}) };
  };

  const result = await verifyPlace(
    { name: 'Y', lat: 35.01, lng: 135.77 },
    {
      anchor: KYOTO,
      destination: 'Kyoto',
      fetchImpl,
      env: { GEOCODER_PROVIDERS: 'photon' },
    }
  );

  assert.equal(result.geo.status, STATUS_UNCHECKED);
  // 3 attempts per variant, 2 variants, one backend.
  assert.equal(callCount, 6);
});

/* ------------------------------------------------------------------ *
 * Batch behaviour
 * ------------------------------------------------------------------ */

test('concurrency never exceeds the cap', async () => {
  let inFlight = 0;
  let peak = 0;

  const fetchImpl = stubFetch(
    { '': [feature('Somewhere', 35.0116, 135.7681, 'attraction')] },
    {
      onCall: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight -= 1;
      },
    }
  );

  const places = Array.from({ length: 20 }, (_unused, i) => ({
    name: `Place ${i}`,
    lat: 35.0116,
    lng: 135.7681,
  }));

  await geocodePlaces(places, {
    destination: 'Kyoto',
    anchor: KYOTO,
    fetchImpl,
  });

  assert.ok(peak <= MAX_CONCURRENCY, `peak concurrency ${peak} <= ${MAX_CONCURRENCY}`);
  assert.ok(peak > 1, 'but it does run in parallel');
});

test('a concurrency request above the cap is clamped', async () => {
  let inFlight = 0;
  let peak = 0;
  const fetchImpl = stubFetch(
    { '': [feature('S', 35.0116, 135.7681, 'attraction')] },
    {
      onCall: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
      },
    }
  );

  await geocodePlaces(
    Array.from({ length: 12 }, (_u, i) => ({ name: `P${i}`, lat: 35.01, lng: 135.77 })),
    { destination: 'Kyoto', anchor: KYOTO, fetchImpl, concurrency: 50 }
  );

  assert.ok(peak <= MAX_CONCURRENCY, `clamped to ${MAX_CONCURRENCY}, saw ${peak}`);
});

test('batch results keep the input order', async () => {
  const fetchImpl = stubFetch({
    'Alpha': [feature('Alpha', 35.01, 135.77, 'attraction')],
    'Beta': [feature('Beta', 35.02, 135.78, 'attraction')],
    'Gamma': [feature('Gamma', 35.03, 135.79, 'attraction')],
  });

  const { places } = await geocodePlaces(
    [
      { name: 'Alpha', lat: 35.01, lng: 135.77 },
      { name: 'Beta', lat: 35.02, lng: 135.78 },
      { name: 'Gamma', lat: 35.03, lng: 135.79 },
    ],
    { destination: 'Kyoto', anchor: KYOTO, fetchImpl }
  );

  assert.deepEqual(places.map((p) => p.name), ['Alpha', 'Beta', 'Gamma']);
});

test('one dead lookup does not spoil the rest of the batch', async () => {
  const fetchImpl = stubFetch({
    'Good One': [feature('Good One', 35.01, 135.77, 'attraction')],
    'Dead One': new Error('socket hang up'),
    'Good Two': [feature('Good Two', 35.02, 135.78, 'attraction')],
  });

  const { places, stats } = await geocodePlaces(
    [
      { name: 'Good One', lat: 35.01, lng: 135.77 },
      { name: 'Dead One', lat: 35.015, lng: 135.775 },
      { name: 'Good Two', lat: 35.02, lng: 135.78 },
    ],
    { destination: 'Kyoto', anchor: KYOTO, fetchImpl }
  );

  assert.equal(places.length, 3);
  assert.equal(stats.confirmed, 2);
  assert.equal(stats.unchecked, 1);
});

test('stats add up and report what we actually stand behind', () => {
  const stats = summarizeGeocoding([
    { geo: { status: STATUS_CONFIRMED } },
    { geo: { status: STATUS_CONFIRMED } },
    { geo: { status: STATUS_CORRECTED } },
    { geo: { status: STATUS_UNCONFIRMED } },
    { geo: { status: STATUS_UNCHECKED } },
    {},
  ]);

  assert.equal(stats.total, 6);
  assert.equal(stats.confirmed, 2);
  assert.equal(stats.corrected, 1);
  assert.equal(stats.unconfirmed, 1);
  assert.equal(stats.unchecked, 1);
  assert.equal(stats.verified, 3, 'confirmed + corrected only');
  assert.equal(
    stats.confirmed + stats.corrected + stats.unconfirmed + stats.unchecked,
    5,
    'the place with no geo block is counted in total but in no status'
  );
});

test('an empty batch is handled without any request', async () => {
  const fetchImpl = stubFetch({});
  const { places, stats } = await geocodePlaces([], {
    destination: 'Kyoto',
    fetchImpl,
  });
  assert.deepEqual(places, []);
  assert.equal(stats.total, 0);
  assert.equal(fetchImpl.calls.length, 0);
});

/* ------------------------------------------------------------------ *
 * Destination anchor
 * ------------------------------------------------------------------ */

test('the destination resolves to a settlement, not a shop that shares the name', async () => {
  const fetchImpl = stubFetch({
    Kyoto: [
      feature('Kyoto Ramen Bar', 35.3, 135.9, 'restaurant'),
      feature('Kyoto', 35.0115754, 135.7681441, 'city'),
    ],
  });

  const anchor = await geocodeDestination('Kyoto', { fetchImpl });
  assert.equal(anchor.name, 'Kyoto');
  assert.equal(anchor.kind, 'city');
});

test('an unresolvable destination yields null rather than a guess', async () => {
  assert.equal(
    await geocodeDestination('Zzzqqq', { fetchImpl: stubFetch({ Zzzqqq: [] }) }),
    null
  );
  assert.equal(
    await geocodeDestination('Kyoto', {
      fetchImpl: stubFetch({ Kyoto: new Error('down') }),
    }),
    null
  );
  assert.equal(await geocodeDestination('', { fetchImpl: stubFetch({}) }), null);
});

test('the batch geocodes the destination when no anchor is supplied', async () => {
  const fetchImpl = stubFetch({
    'Kyoto&': [feature('Kyoto', 35.0115754, 135.7681441, 'city')],
    'Kinkaku-ji': [feature('Kinkaku-ji', 35.0395, 135.7295, 'place_of_worship')],
  });

  const { anchor } = await geocodePlaces(
    [{ name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 }],
    { destination: 'Kyoto', fetchImpl }
  );

  assert.ok(anchor, 'an anchor was resolved');
  assert.ok(Math.abs(anchor.lat - 35.0115754) < 0.01);
});

test('without an anchor, eligibility cannot be enforced but nothing crashes', async () => {
  // Photon unreachable for the destination, reachable for the place.
  const fetchImpl = stubFetch({
    'Kyoto&': new Error('down'),
    'Kinkaku-ji': [feature('Kinkaku-ji', 35.0395, 135.7295, 'place_of_worship')],
  });

  /*
   * The destination lookup fails and the place lookup succeeds, which is
   * the point of the test. With the shipped breaker the two failed
   * destination attempts open both providers, so the place lookup is
   * skipped - sensible in production, where an erroring provider really
   * is down, and wrong here, where the stub fails one query and serves
   * another.
   */
  const { places, anchor } = await geocodePlaces(
    [{ name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 }],
    { destination: 'Kyoto', fetchImpl, breaker: noBreaker() }
  );

  assert.equal(anchor, null);
  assert.equal(places[0].geo.status, STATUS_CONFIRMED);
});

test('the anchor gate is exactly MAX_KM_FROM_ANCHOR', () => {
  // ~0.9 degrees of latitude is about 100km: well outside.
  const far = pickBestCandidate(
    [feature('Far Away', KYOTO.lat + 0.9, KYOTO.lng, 'attraction')],
    { anchor: KYOTO, target: KYOTO }
  );
  assert.equal(far, null);

  // ~0.2 degrees is about 22km: inside.
  const near = pickBestCandidate(
    [feature('Near Enough', KYOTO.lat + 0.2, KYOTO.lng, 'attraction')],
    { anchor: KYOTO, target: KYOTO }
  );
  assert.ok(near);
  assert.ok(near.fromAnchorKm < MAX_KM_FROM_ANCHOR);
});
