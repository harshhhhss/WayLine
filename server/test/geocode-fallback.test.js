/**
 * The geocoder backend chain.
 *
 * WHY THIS EXISTS: photon.komoot.io refuses every connection with ECONNRESET
 * from the machine this was verified on - from curl and from Node alike -
 * while every other OpenStreetMap host answers normally. A single hard-coded
 * geocoder meant every place in an itinerary came back "unchecked". Nominatim
 * now stands behind Photon.
 *
 * The rule these tests defend: a fallback must not be a weaker standard of
 * proof. Nominatim results go through the same anchor gate and the same kind
 * tiers, and only a real match is ever reported as verified.
 *
 * `fetch` is stubbed throughout; the canned Nominatim payloads are the real
 * shapes that endpoint returned for these queries.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  verifyPlace,
  geocodeDestination,
  geocodePlaces,
  backendOrder,
  resetRateGates,
  normalizePlaceName,
  buildFallbackQueries,
  BACKENDS,
  DEFAULT_BACKEND_ORDER,
  STATUS_CONFIRMED,
  STATUS_CORRECTED,
  STATUS_UNCONFIRMED,
  STATUS_UNCHECKED,
} from '../services/geocode.js';

const KYOTO = { lat: 35.0115754, lng: 135.7681441 };

/** Nominatim jsonv2: lat/lon are STRINGS, and category/type are split. */
function nominatimResult(name, lat, lng, { category = 'amenity', type = 'place_of_worship', addresstype = '' } = {}) {
  return {
    place_id: 1,
    osm_type: 'way',
    lat: String(lat),
    lon: String(lng),
    category,
    type,
    addresstype,
    name,
    display_name: `${name}, Kyoto, Japan`,
  };
}

/**
 * A fetch stub where Photon always dies the way it actually dies, and
 * Nominatim answers from a table.
 */
function photonDeadStub(table) {
  const calls = { photon: 0, nominatim: 0 };
  const impl = async (url) => {
    const text = decodeURIComponent(String(url)).replace(/\+/g, ' ');

    if (text.includes('photon.komoot.io')) {
      calls.photon += 1;
      // Exactly what the real host does.
      const err = new TypeError('fetch failed');
      err.cause = { code: 'ECONNRESET' };
      throw err;
    }

    calls.nominatim += 1;
    const key = Object.keys(table).find((k) => text.includes(k));
    const value = key ? table[key] : [];
    if (value instanceof Error) throw value;
    return { ok: true, status: 200, json: async () => value };
  };
  impl.calls = calls;
  return impl;
}

// Rate gates are process-wide; clear them so one test cannot stall the next.
test.beforeEach(() => resetRateGates());

/* ------------------------------------------------------------------ *
 * Backend order
 * ------------------------------------------------------------------ */

test('the default order tries Photon first, then Nominatim', () => {
  assert.deepEqual(DEFAULT_BACKEND_ORDER, ['photon', 'nominatim']);
  assert.deepEqual(backendOrder({}), ['photon', 'nominatim']);
});

test('GEOCODER_PROVIDERS overrides the order and drops unknown names', () => {
  assert.deepEqual(backendOrder({ GEOCODER_PROVIDERS: 'nominatim' }), ['nominatim']);
  assert.deepEqual(backendOrder({ GEOCODER_PROVIDERS: 'nominatim,photon' }), [
    'nominatim',
    'photon',
  ]);
  assert.deepEqual(
    backendOrder({ GEOCODER_PROVIDERS: 'nominatim, bogus ,photon' }),
    ['nominatim', 'photon'],
    'an unknown backend is ignored rather than fatal'
  );
  // All-unknown falls back rather than leaving no geocoder at all.
  assert.deepEqual(backendOrder({ GEOCODER_PROVIDERS: 'bogus' }), DEFAULT_BACKEND_ORDER);
  assert.deepEqual(backendOrder({ GEOCODER_PROVIDERS: '   ' }), DEFAULT_BACKEND_ORDER);
});

/* ------------------------------------------------------------------ *
 * The fallback, end to end
 * ------------------------------------------------------------------ */

test('a place is still verified when Photon refuses every connection', async () => {
  const fetchImpl = photonDeadStub({
    'Kinkaku-ji': [nominatimResult('金閣寺', 35.0395293, 135.7295373)],
  });

  const result = await verifyPlace(
    { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CONFIRMED);
  assert.equal(result.geo.provider, 'nominatim', 'and it says which one answered');
  assert.ok(fetchImpl.calls.photon > 0, 'Photon was tried first');
  assert.ok(fetchImpl.calls.nominatim > 0, 'then Nominatim answered');
});

test('Nominatim string coordinates are parsed, not stringified', async () => {
  const fetchImpl = photonDeadStub({
    'Kiyomizu-dera': [nominatimResult('清水寺', 34.9948988, 135.7850506)],
  });

  const result = await verifyPlace(
    { name: 'Kiyomizu-dera', lat: 34.9949, lng: 135.785 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(typeof result.lat, 'number');
  assert.equal(typeof result.lng, 'number');
  assert.ok(Math.abs(result.lat - 34.9949) < 0.001);
  assert.ok(Math.abs(result.lng - 135.785) < 0.001);
});

test('the kind tiers still apply to Nominatim results', async () => {
  // The real failure this guards: a memorial to a castle outranking the castle.
  const fetchImpl = photonDeadStub({
    'Nijo Castle': [
      nominatimResult('Former Nijo Castle Ruins', 35.0199, 135.7579, {
        category: 'historic',
        type: 'memorial',
      }),
      nominatimResult('二条城', 35.0142, 135.7481, {
        category: 'historic',
        type: 'castle',
      }),
    ],
  });

  const result = await verifyPlace(
    { name: 'Nijo Castle', lat: 35.2, lng: 135.6 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CORRECTED);
  assert.equal(result.geo.matchedName, '二条城', 'the castle, not the memorial');
  assert.equal(result.lat, 35.0142);
});

test('the anchor gate still applies to Nominatim results', async () => {
  // Kyoto Gardens, Florida - a namesake far outside the destination.
  const fetchImpl = photonDeadStub({
    'Kyoto Gardens': [
      nominatimResult('Kyoto Gardens', 26.7153, -80.0534, {
        category: 'leisure',
        type: 'garden',
      }),
    ],
  });

  const result = await verifyPlace(
    { name: 'Kyoto Gardens', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED, 'not verified');
  assert.equal(result.lat, 35.01, 'and its coordinates are left alone');
});

test('an invented place is unconfirmed even with both backends reachable', async () => {
  // THE rule: a fallback adds reach, never leniency.
  const fetchImpl = photonDeadStub({ 'Zzzqqq Imaginary Temple': [] });

  const result = await verifyPlace(
    { name: 'Zzzqqq Imaginary Temple', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
  assert.notEqual(result.geo.status, STATUS_CONFIRMED);
  assert.notEqual(result.geo.status, STATUS_CORRECTED);
});

test('both backends failing is still unchecked, never verified', async () => {
  const fetchImpl = photonDeadStub({
    Anything: new Error('nominatim down too'),
  });

  const result = await verifyPlace(
    { name: 'Anything', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_UNCHECKED);
  assert.match(result.geo.reason, /unavailable/i);
});

test('a zero-result answer is accepted rather than shopping for a better one', async () => {
  // Photon responding "no such place" is a real answer; we do not then ask
  // Nominatim, because that makes "why was this unconfirmed?" unanswerable.
  let photonCalls = 0;
  let nominatimCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('photon')) {
      photonCalls += 1;
      return { ok: true, status: 200, json: async () => ({ features: [] }) };
    }
    nominatimCalls += 1;
    return { ok: true, status: 200, json: async () => [] };
  };

  const result = await verifyPlace(
    { name: 'Nowhere Special', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
  assert.ok(photonCalls > 0);
  assert.equal(nominatimCalls, 0, 'Nominatim was not consulted');
});

/* ------------------------------------------------------------------ *
 * Destination anchor via the fallback
 * ------------------------------------------------------------------ */

test('a city is recognised from Nominatim addresstype, not its OSM type', async () => {
  // Nominatim returns a city as type "administrative"; without addresstype it
  // would rank as an ordinary result and a shop could win.
  const fetchImpl = photonDeadStub({
    Kyoto: [
      nominatimResult('Kyoto Ramen Bar', 35.3, 135.9, {
        category: 'amenity',
        type: 'restaurant',
      }),
      nominatimResult('京都市', 35.0115754, 135.7681441, {
        category: 'boundary',
        type: 'administrative',
        addresstype: 'city',
      }),
    ],
  });

  const anchor = await geocodeDestination('Kyoto', { fetchImpl });
  assert.ok(anchor, 'the destination resolved');
  assert.equal(anchor.kind, 'city');
  assert.ok(Math.abs(anchor.lat - 35.0115754) < 0.0001);
});

test('the anchor prefers the village over its administrative boundary', async () => {
  // Nominatim answers "Hallstatt" with both the municipality boundary
  // (centroid 5.4km from the village) and the village itself. Taking the
  // boundary biased every later lookup toward empty hillside.
  const fetchImpl = photonDeadStub({
    Hallstatt: [
      nominatimResult('Hallstatt', 47.5348, 13.5989, {
        category: 'boundary',
        type: 'administrative',
        addresstype: 'village',
      }),
      nominatimResult('Hallstatt', 47.5622, 13.6487, {
        category: 'place',
        type: 'village',
        addresstype: 'village',
      }),
    ],
  });

  const anchor = await geocodeDestination('Hallstatt', { fetchImpl });
  assert.ok(anchor);
  assert.equal(anchor.administrative, false, 'not the boundary');
  assert.ok(
    Math.abs(anchor.lat - 47.5622) < 0.001,
    `anchored on the village, got ${anchor.lat}`
  );
});

test('an administrative-only answer is still used rather than discarded', async () => {
  // Kyoto comes back only as an administrative area; something is better than
  // no anchor, because the anchor is what gates namesakes in other countries.
  const fetchImpl = photonDeadStub({
    Kyoto: [
      nominatimResult('京都市', 35.0115754, 135.7681441, {
        category: 'boundary',
        type: 'administrative',
        addresstype: 'city',
      }),
    ],
  });

  const anchor = await geocodeDestination('Kyoto', { fetchImpl });
  assert.ok(anchor, 'an anchor was still resolved');
  assert.equal(anchor.administrative, true);
  assert.equal(anchor.kind, 'city');
});

test('a batch verifies through the fallback and tallies honestly', async () => {
  const fetchImpl = photonDeadStub({
    'Kinkaku-ji': [nominatimResult('金閣寺', 35.0395, 135.7295)],
    'Nijo Castle': [
      nominatimResult('二条城', 35.0142, 135.7481, {
        category: 'historic',
        type: 'castle',
      }),
    ],
    Zzzqqq: [],
    Kyoto: [
      nominatimResult('京都市', 35.0115754, 135.7681441, {
        category: 'boundary',
        type: 'administrative',
        addresstype: 'city',
      }),
    ],
  });

  const { stats, places } = await geocodePlaces(
    [
      { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
      { name: 'Nijo Castle', lat: 35.2, lng: 135.6 },
      { name: 'Zzzqqq', lat: 35.01, lng: 135.77 },
    ],
    { destination: 'Kyoto', anchor: KYOTO, fetchImpl }
  );

  assert.equal(stats.total, 3);
  assert.equal(stats.confirmed, 1);
  assert.equal(stats.corrected, 1);
  assert.equal(stats.unconfirmed, 1);
  assert.equal(stats.unchecked, 0);
  assert.equal(stats.verified, 2, 'only the two real matches count');

  assert.ok(places.every((p) => p.geo.status !== STATUS_UNCHECKED));
});

/* ------------------------------------------------------------------ *
 * Model-decorated names
 *
 * Verified against live Nominatim: the model returns "Kinkaku-ji (Golden
 * Pavilion)" and "Gion District", neither of which matches anything, while
 * "Kinkaku-ji" and "Gion" resolve immediately. Three real Kyoto landmarks were
 * being reported unverified because of the decoration alone.
 * ------------------------------------------------------------------ */

test('a parenthetical gloss and a trailing area word are stripped', () => {
  assert.equal(normalizePlaceName('Kinkaku-ji (Golden Pavilion)'), 'Kinkaku-ji');
  assert.equal(normalizePlaceName('Gion District'), 'Gion');
  assert.equal(normalizePlaceName('Shibuya Area'), 'Shibuya');
  assert.equal(normalizePlaceName('Latin Quarter'), 'Latin');
  assert.equal(normalizePlaceName('Jordaan Neighbourhood'), 'Jordaan');
});

test('words that are genuinely part of the name are left alone', () => {
  // "Nijo Castle" resolves; "Nijo" alone is ambiguous. Same for the rest.
  for (const name of [
    'Nijo Castle',
    'Nishiki Market',
    'Byodoin Temple',
    'Fushimi Inari Taisha',
    'Kyoto National Museum',
  ]) {
    assert.equal(normalizePlaceName(name), name, `${name} is untouched`);
  }
});

test('a name needing no normalisation produces no fallback queries', () => {
  assert.deepEqual(buildFallbackQueries('Nijo Castle', 'Kyoto'), []);
  assert.deepEqual(buildFallbackQueries('', 'Kyoto'), []);
  assert.deepEqual(buildFallbackQueries('(just a gloss)', 'Kyoto'), []);
});

test('a decorated name produces the stripped queries, destination first', () => {
  assert.deepEqual(buildFallbackQueries('Gion District', 'Kyoto'), [
    'Gion, Kyoto',
    'Gion',
  ]);
});

test('a decorated name is verified via the stripped fallback', async () => {
  const fetchImpl = photonDeadStub({
    // Verbatim queries find nothing, exactly as live Nominatim behaves.
    'Kinkaku-ji (Golden Pavilion), Kyoto': [],
    'Kinkaku-ji (Golden Pavilion)': [],
    'Kinkaku-ji, Kyoto': [nominatimResult('金閣寺', 35.0395, 135.7295)],
  });

  const result = await verifyPlace(
    { name: 'Kinkaku-ji (Golden Pavilion)', lat: 35.0394, lng: 135.7292 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_CONFIRMED);
  assert.equal(result.geo.query, 'Kinkaku-ji, Kyoto');
  assert.equal(result.geo.matchedName, '金閣寺');
});

test('the fallback never displaces a match found under the real name', async () => {
  // If the verbatim name matches, the stripped form must not be consulted at
  // all - otherwise a vaguer query could win on distance alone.
  const fetchImpl = photonDeadStub({
    'Gion District, Kyoto': [
      nominatimResult('Gion District proper', 35.0036, 135.7752, {
        category: 'historic',
        type: 'district',
      }),
    ],
    // Deliberately nearer, so it would win if it were ever reached.
    'Gion, Kyoto': [nominatimResult('Gion decoy', 35.00361, 135.77521)],
  });

  const result = await verifyPlace(
    { name: 'Gion District', lat: 35.0036, lng: 135.7752 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.matchedName, 'Gion District proper');
  assert.equal(result.geo.query, 'Gion District, Kyoto');
});

test('an invented place is not rescued by normalisation', async () => {
  // The decoration fix must not turn "no such place" into a match.
  const fetchImpl = photonDeadStub({ Zzzqqq: [] });

  const result = await verifyPlace(
    { name: 'Zzzqqq Imaginary District', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
});

/* ------------------------------------------------------------------ *
 * Rate limiting
 * ------------------------------------------------------------------ */

test('Nominatim is held to roughly one request per second', async () => {
  // Its usage policy is an absolute maximum of 1 req/sec. The concurrency-4
  // worker pool must queue behind that gate, not stampede it.
  const timestamps = [];
  const fetchImpl = async (url) => {
    if (String(url).includes('photon')) {
      const err = new TypeError('fetch failed');
      err.cause = { code: 'ECONNRESET' };
      throw err;
    }
    timestamps.push(Date.now());
    return {
      ok: true,
      status: 200,
      json: async () => [nominatimResult('A place', 35.0116, 135.7681)],
    };
  };

  resetRateGates();
  const started = Date.now();

  await geocodePlaces(
    Array.from({ length: 3 }, (_unused, i) => ({
      name: `Place ${i}`,
      lat: 35.0116,
      lng: 135.7681,
    })),
    { destination: 'Kyoto', anchor: KYOTO, fetchImpl }
  );

  assert.ok(timestamps.length >= 3, 'all three were looked up');

  const gaps = timestamps
    .slice(1)
    .map((t, i) => t - timestamps[i])
    .filter((gap) => gap >= 0);

  for (const gap of gaps) {
    assert.ok(gap >= 900, `requests were ${gap}ms apart, expected ~1000ms`);
  }
  assert.ok(
    Date.now() - started >= 2000,
    'three serialised requests take at least two gaps'
  );
});

test('Photon carries no artificial delay', () => {
  assert.equal(BACKENDS.photon.minIntervalMs, 0);
  assert.ok(BACKENDS.nominatim.minIntervalMs >= 1000);
});

/* ------------------------------------------------------------------ *
 * URL building
 * ------------------------------------------------------------------ */

test('each backend builds the URL its API expects', () => {
  const photonUrl = BACKENDS.photon.buildUrl({
    query: 'Kinkaku-ji, Kyoto',
    lat: 35.0116,
    lng: 135.7681,
    limit: 5,
  });
  assert.match(photonUrl, /^https:\/\/photon\.komoot\.io\/api\?/);
  assert.match(photonUrl, /lang=en/);
  assert.match(photonUrl, /lat=35\.0116/);

  const nomUrl = BACKENDS.nominatim.buildUrl({
    query: 'Kinkaku-ji, Kyoto',
    lat: 35.0116,
    lng: 135.7681,
    limit: 5,
  });
  assert.match(nomUrl, /^https:\/\/nominatim\.openstreetmap\.org\/search\?/);
  assert.match(nomUrl, /format=jsonv2/);
  assert.match(nomUrl, /viewbox=/, 'biased toward the destination');
  assert.match(nomUrl, /addressdetails=1/);
  // Every value must be encoded - a bare comma and space would be invalid.
  assert.ok(!nomUrl.includes(' '));
});

test('a backend without a bias still builds a valid URL', () => {
  const url = BACKENDS.nominatim.buildUrl({ query: 'Hallstatt', limit: 3 });
  assert.match(url, /q=Hallstatt/);
  assert.ok(!url.includes('viewbox'), 'no bias, no viewbox');
});

test('malformed backend payloads yield no candidates rather than throwing', () => {
  assert.deepEqual(BACKENDS.nominatim.parse(null), []);
  assert.deepEqual(BACKENDS.nominatim.parse({ nope: true }), []);
  assert.deepEqual(BACKENDS.nominatim.parse([{ lat: 'x', lon: 'y' }]), []);
  assert.deepEqual(BACKENDS.photon.parse(null), []);
  assert.deepEqual(BACKENDS.photon.parse({ features: 'nope' }), []);
});
