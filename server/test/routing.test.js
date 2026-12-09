/**
 * The routing boundary.
 *
 * The property that matters most here is not accuracy, it is that a routing
 * provider can never fail a plan. Routing is an enrichment: if Mapbox is
 * down, over quota, slow or misconfigured, the itinerary must still come out
 * using the straight-line estimate the optimizer has always used. Every
 * failure mode below therefore asserts the same thing - a usable matrix came
 * back anyway, and `source` says it was an estimate.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  travelMatrix,
  selectAdapter,
  noneAdapter,
  mapboxAdapter,
  osrmAdapter,
} from '../services/routing/index.js';

const KYOTO = [
  { lat: 35.0394, lng: 135.7292 }, // Kinkaku-ji
  { lat: 34.9671, lng: 135.7727 }, // Fushimi Inari
  { lat: 34.9949, lng: 135.785 }, // Kiyomizu-dera
];

const ok = (body) => async () => ({
  ok: true,
  status: 200,
  json: async () => body,
});

/* ------------------------------------------------------------------ *
 * The estimate
 * ------------------------------------------------------------------ */

test('the estimate returns a square matrix with a zero diagonal', async () => {
  const result = await noneAdapter.matrix(KYOTO);

  assert.equal(result.durations.length, 3);
  for (let i = 0; i < 3; i += 1) {
    assert.equal(result.durations[i].length, 3);
    assert.equal(result.durations[i][i], 0, 'diagonal must be zero');
  }
  assert.equal(result.source, 'estimate');
});

test('the estimate is symmetric, because a straight line has no direction', async () => {
  const { durations } = await noneAdapter.matrix(KYOTO);
  assert.equal(durations[0][1], durations[1][0]);
  assert.equal(durations[0][2], durations[2][0]);
});

test('the estimate is plausible for a known distance', async () => {
  // Kinkaku-ji to Fushimi Inari is roughly 9 km apart as the crow flies.
  const { durations, distances } = await noneAdapter.matrix([KYOTO[0], KYOTO[1]]);
  const km = distances[0][1] / 1000;
  const minutes = durations[0][1] / 60;

  // With the 1.3 detour factor, 8-16 km of road is the believable band.
  assert.ok(km > 8 && km < 16, `${km} km is not plausible`);
  assert.ok(minutes > 15 && minutes < 50, `${minutes} min is not plausible`);
});

test('fewer than two points has no matrix to build', async () => {
  assert.equal(await noneAdapter.matrix([KYOTO[0]]), null);
  assert.equal(await noneAdapter.matrix([]), null);
  assert.equal(await noneAdapter.matrix(null), null);
});

test('points with broken coordinates are dropped before use', async () => {
  const result = await noneAdapter.matrix([
    KYOTO[0],
    { lat: 999, lng: 0 },
    { lat: null, lng: null },
    KYOTO[1],
  ]);
  assert.equal(result.durations.length, 2);
});

/* ------------------------------------------------------------------ *
 * Selection
 * ------------------------------------------------------------------ */

test('a provider with no key falls back to the estimate', () => {
  assert.equal(selectAdapter({}, 'mapbox'), noneAdapter);
  assert.equal(selectAdapter({}, 'osrm'), noneAdapter);
});

test('a provider with its key is selected', () => {
  assert.equal(selectAdapter({ MAPBOX_TOKEN: 'pk.x' }, 'mapbox'), mapboxAdapter);
  assert.equal(selectAdapter({ OSRM_URL: 'http://osrm:5000' }, 'osrm'), osrmAdapter);
});

test('an unknown provider name falls back rather than throwing', () => {
  assert.equal(selectAdapter({}, 'teleportation'), noneAdapter);
});

test('OSRM has no default URL, so it cannot silently use the public demo', () => {
  // The demo server at router.project-osrm.org is explicitly not for
  // production; defaulting to it would ship a licence breach as a nicety.
  assert.equal(osrmAdapter.available({}), false);
  assert.equal(osrmAdapter.available({ OSRM_URL: '  ' }), false);
});

/* ------------------------------------------------------------------ *
 * Live adapters, with injected fetch
 * ------------------------------------------------------------------ */

test('Mapbox durations are returned when the call succeeds', async () => {
  const durations = [[0, 1800, 2400], [1800, 0, 900], [2400, 900, 0]];

  const result = await travelMatrix(KYOTO, {
    provider: 'mapbox',
    env: { MAPBOX_TOKEN: 'pk.x' },
    fetchImpl: ok({ code: 'Ok', durations, distances: null }),
  });

  assert.deepEqual(result.durations, durations);
  assert.equal(result.source, 'live');
  assert.equal(result.provider, 'mapbox');
});

test('the Mapbox request carries the coordinates in lng,lat order', async () => {
  let seen = '';
  await travelMatrix(KYOTO, {
    provider: 'mapbox',
    env: { MAPBOX_TOKEN: 'pk.x' },
    fetchImpl: async (url) => {
      seen = String(url);
      return { ok: true, status: 200, json: async () => ({ code: 'Ok', durations: [[0]] }) };
    },
  });

  // lng first is the single most common way to get this wrong, and it
  // fails silently by routing somewhere in the ocean.
  assert.ok(seen.includes('135.7292,35.0394'), seen);
});

test('OSRM durations are returned when the call succeeds', async () => {
  const durations = [[0, 1200], [1200, 0]];

  const result = await travelMatrix([KYOTO[0], KYOTO[1]], {
    provider: 'osrm',
    env: { OSRM_URL: 'http://osrm:5000/' },
    fetchImpl: ok({ code: 'Ok', durations }),
  });

  assert.deepEqual(result.durations, durations);
  assert.equal(result.provider, 'osrm');
});

/* ------------------------------------------------------------------ *
 * Failure - every one of these must still produce a usable matrix
 * ------------------------------------------------------------------ */

const FAILURES = {
  'the provider is unreachable': async () => {
    throw new Error('ECONNREFUSED');
  },
  'the provider returns 500': async () => ({ ok: false, status: 500, json: async () => ({}) }),
  'the provider is over quota': async () => ({ ok: false, status: 429, json: async () => ({}) }),
  'the provider reports an error code': ok({ code: 'NoRoute' }),
  'the provider returns no durations': ok({ code: 'Ok' }),
  'the provider returns nonsense': ok('not json at all'),
};

for (const [name, fetchImpl] of Object.entries(FAILURES)) {
  test(`when ${name}, the estimate is used instead`, async () => {
    const result = await travelMatrix(KYOTO, {
      provider: 'mapbox',
      env: { MAPBOX_TOKEN: 'pk.x' },
      fetchImpl,
    });

    assert.ok(result, 'a plan must never be lost to a routing failure');
    assert.equal(result.source, 'estimate');
    assert.equal(result.durations.length, 3);
  });
}

test('too many points declines rather than silently truncating the day', async () => {
  // A half-real matrix is worse than a consistent estimate: nobody can
  // reason about a schedule where some legs are measured and some are not.
  const many = Array.from({ length: 30 }, (_, i) => ({
    lat: 35 + i * 0.01,
    lng: 135 + i * 0.01,
  }));

  let called = false;
  const result = await travelMatrix(many, {
    provider: 'mapbox',
    env: { MAPBOX_TOKEN: 'pk.x' },
    fetchImpl: async () => {
      called = true;
      return { ok: true, status: 200, json: async () => ({ code: 'Ok', durations: [] }) };
    },
  });

  assert.equal(called, false, 'should not have called Mapbox at all');
  assert.equal(result.source, 'estimate');
  assert.equal(result.durations.length, 30);
});

test('a slow provider does not hang forever', async () => {
  const result = await travelMatrix(KYOTO, {
    provider: 'mapbox',
    env: { MAPBOX_TOKEN: 'pk.x' },
    fetchImpl: (url, options) =>
      new Promise((_resolve, reject) => {
        // Mimic fetch: reject when the caller's AbortSignal fires.
        options.signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        );
      }),
    timeoutMs: 50,
  });

  assert.equal(result.source, 'estimate');
});
