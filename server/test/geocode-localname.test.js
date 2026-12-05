/**
 * Local-language place names.
 *
 * Gazetteer search is monolingual. Verified live against Nominatim:
 *
 *   "Hallstatt Salt Mine"       -> no results   "Salzwelten Hallstatt"     -> found
 *   "Heritage Museum Hallstatt" -> no results   "Welterbemuseum Hallstatt" -> found
 *   "Philosopher's Path"        -> no results   "Philosophenweg"           -> found
 *
 * Hallstatt scored 1 of 9 verified because of this alone. The model now also
 * returns `localName`, which is queried first. No translation service and no
 * new API - the model already knows these names.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  verifyPlace,
  geocodePlaces,
  resetRateGates,
  STATUS_CONFIRMED,
  STATUS_CORRECTED,
  STATUS_UNCONFIRMED,
} from '../services/geocode.js';

import { normalizePlace, sanitizePlaces } from '../services/places.js';

const HALLSTATT = { lat: 47.5622, lng: 13.6487 };

function feature(name, lat, lng, osm_value = 'attraction') {
  return {
    type: 'Feature',
    properties: { name, osm_value, osm_key: 'tourism' },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

/** Table keyed by query substring; anything unlisted returns no results. */
function stub(table) {
  const calls = [];
  const impl = async (url) => {
    const text = decodeURIComponent(String(url)).replace(/\+/g, ' ');
    calls.push(text);
    const key = Object.keys(table).find((k) => text.includes(k));
    const value = key ? table[key] : [];
    if (value instanceof Error) throw value;
    return {
      ok: true,
      status: 200,
      json: async () => ({ type: 'FeatureCollection', features: value }),
    };
  };
  impl.calls = calls;
  return impl;
}

const PHOTON_ONLY = { GEOCODER_PROVIDERS: 'photon' };

test.beforeEach(() => resetRateGates());

/* ------------------------------------------------------------------ *
 * The sanitiser keeps it
 * ------------------------------------------------------------------ */

test('localName survives sanitation, and is optional', () => {
  const withLocal = normalizePlace({
    name: 'Hallstatt Salt Mine',
    localName: 'Salzwelten Hallstatt',
    lat: 47.555,
    lng: 13.643,
  });
  assert.equal(withLocal.localName, 'Salzwelten Hallstatt');

  const without = normalizePlace({ name: 'Marktplatz', lat: 47.5624, lng: 13.649 });
  assert.equal(without.localName, '', 'absent becomes empty, never undefined');

  // snake_case is tolerated, since the model is not always consistent.
  const snake = normalizePlace({
    name: 'X',
    local_name: '金閣寺',
    lat: 35.0395,
    lng: 135.7295,
  });
  assert.equal(snake.localName, '金閣寺');
});

test('a junk localName cannot break the place', () => {
  const place = normalizePlace({
    name: 'Somewhere',
    localName: { not: 'a string' },
    lat: 47.56,
    lng: 13.64,
  });
  assert.equal(place.localName, '');
});

test('localName comes through a full sanitize pass', () => {
  const { places } = sanitizePlaces([
    {
      name: 'Hallstatt Salt Mine',
      localName: 'Salzwelten Hallstatt',
      lat: 47.555,
      lng: 13.643,
    },
  ]);
  assert.equal(places[0].localName, 'Salzwelten Hallstatt');
});

/* ------------------------------------------------------------------ *
 * The three real pairs
 * ------------------------------------------------------------------ */

const REAL_PAIRS = [
  {
    name: 'Hallstatt Salt Mine',
    localName: 'Salzwelten Hallstatt',
    osmName: 'Salzwelten Hallstatt',
    lat: 47.5547,
    lng: 13.6425,
  },
  {
    name: 'Heritage Museum Hallstatt',
    localName: 'Welterbemuseum Hallstatt',
    osmName: 'Welterbemuseum Hallstatt',
    lat: 47.5625,
    lng: 13.649,
    kind: 'museum',
  },
  {
    name: "Philosopher's Path",
    localName: 'Philosophenweg',
    osmName: 'Philosophenweg',
    lat: 47.561,
    lng: 13.647,
  },
];

for (const pair of REAL_PAIRS) {
  test(`"${pair.name}" verifies via its local name "${pair.localName}"`, async () => {
    // Keys are matched as substrings of the query. The bare local name is used
    // deliberately: buildQueries only appends ", Hallstatt" when the name does
    // not already contain it, so "Salzwelten Hallstatt" is queried as-is.
    const fetchImpl = stub({
      // The English name finds nothing, exactly as live Nominatim behaves.
      [pair.name]: [],
      [pair.localName]: [
        feature(pair.osmName, pair.lat, pair.lng, pair.kind ?? 'attraction'),
      ],
    });

    const result = await verifyPlace(
      { name: pair.name, localName: pair.localName, lat: pair.lat, lng: pair.lng },
      { anchor: HALLSTATT, destination: 'Hallstatt', fetchImpl, env: PHOTON_ONLY }
    );

    assert.ok(
      [STATUS_CONFIRMED, STATUS_CORRECTED].includes(result.geo.status),
      `expected verified, got ${result.geo.status} (${result.geo.reason})`
    );
    assert.equal(result.geo.matchedName, pair.osmName);
    assert.equal(result.geo.matchedVia, pair.localName, 'records which name won');
  });
}

/* ------------------------------------------------------------------ *
 * Ordering and interaction with the other rules
 * ------------------------------------------------------------------ */

test('the local name is queried before the English one', async () => {
  const fetchImpl = stub({
    'Salzwelten Hallstatt': [feature('Salzwelten Hallstatt', 47.5547, 13.6425)],
  });

  await verifyPlace(
    {
      name: 'Hallstatt Salt Mine',
      localName: 'Salzwelten Hallstatt',
      lat: 47.5547,
      lng: 13.6425,
    },
    { anchor: HALLSTATT, destination: 'Hallstatt', fetchImpl, env: PHOTON_ONLY }
  );

  assert.match(fetchImpl.calls[0], /Salzwelten Hallstatt/, 'local name went first');
  assert.equal(fetchImpl.calls.length, 1, 'and the English name was not needed');
});

test('an empty or duplicate localName costs no extra request', async () => {
  for (const localName of ['', '   ', 'Nishiki Market']) {
    const fetchImpl = stub({
      'Nishiki Market': [feature('Nishiki Market', 35.005, 135.7656, 'marketplace')],
    });

    await verifyPlace(
      { name: 'Nishiki Market', localName, lat: 35.005, lng: 135.7649 },
      {
        anchor: { lat: 35.0116, lng: 135.7681 },
        destination: 'Kyoto',
        fetchImpl,
        env: PHOTON_ONLY,
      }
    );

    assert.equal(
      fetchImpl.calls.length,
      1,
      `localName ${JSON.stringify(localName)} added no query`
    );
  }
});

test('the English name still works when the local name finds nothing', async () => {
  const fetchImpl = stub({
    'Wrong Local Name': [],
    'Nijo Castle, Kyoto': [feature('二条城', 35.0142, 135.7481, 'castle')],
  });

  const result = await verifyPlace(
    { name: 'Nijo Castle', localName: 'Wrong Local Name', lat: 35.0142, lng: 135.7481 },
    {
      anchor: { lat: 35.0116, lng: 135.7681 },
      destination: 'Kyoto',
      fetchImpl,
      env: PHOTON_ONLY,
    }
  );

  assert.equal(result.geo.status, STATUS_CONFIRMED);
  assert.equal(result.geo.matchedVia, 'Nijo Castle');
});

test('the anchor gate still applies to a local-name hit', async () => {
  // A Philosophenweg in Heidelberg must not satisfy a Hallstatt itinerary.
  const fetchImpl = stub({
    Philosophenweg: [feature('Philosophenweg', 49.4119, 8.7036, 'track')],
  });

  const result = await verifyPlace(
    { name: "Philosopher's Path", localName: 'Philosophenweg', lat: 47.561, lng: 13.647 },
    { anchor: HALLSTATT, destination: 'Hallstatt', fetchImpl, env: PHOTON_ONLY }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
  assert.equal(result.lat, 47.561, 'coordinates untouched');
});

test('the name guard judges a local-name hit against the local name', async () => {
  // Searched "Salzwelten Hallstatt", got a different business entirely.
  const fetchImpl = stub({
    'Salzwelten Hallstatt': [
      feature('Gasthof Zauner Hallstatt', 47.5624, 13.649, 'restaurant'),
    ],
  });

  const result = await verifyPlace(
    {
      name: 'Hallstatt Salt Mine',
      localName: 'Salzwelten Hallstatt',
      lat: 47.5547,
      lng: 13.6425,
    },
    { anchor: HALLSTATT, destination: 'Hallstatt', fetchImpl, env: PHOTON_ONLY }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
  assert.match(result.geo.reason, /names a different place/);
});

test('a local name does not rescue an invented place', async () => {
  const fetchImpl = stub({});
  const result = await verifyPlace(
    { name: 'Zzzqqq Invented Chapel', localName: 'Zzzqqq Kapelle', lat: 47.56, lng: 13.65 },
    { anchor: HALLSTATT, destination: 'Hallstatt', fetchImpl, env: PHOTON_ONLY }
  );
  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
});

test('a batch of local-name places tallies as verified', async () => {
  const fetchImpl = stub({
    'Salzwelten Hallstatt': [feature('Salzwelten Hallstatt', 47.5547, 13.6425)],
    'Welterbemuseum Hallstatt': [
      feature('Welterbemuseum Hallstatt', 47.5625, 13.649, 'museum'),
    ],
    Zzzqqq: [],
  });

  const { stats } = await geocodePlaces(
    [
      {
        name: 'Hallstatt Salt Mine',
        localName: 'Salzwelten Hallstatt',
        lat: 47.5547,
        lng: 13.6425,
      },
      {
        name: 'Heritage Museum Hallstatt',
        localName: 'Welterbemuseum Hallstatt',
        lat: 47.5625,
        lng: 13.649,
      },
      { name: 'Zzzqqq Invented', localName: '', lat: 47.56, lng: 13.65 },
    ],
    { destination: 'Hallstatt', anchor: HALLSTATT, fetchImpl, env: PHOTON_ONLY }
  );

  assert.equal(stats.verified, 2);
  assert.equal(stats.unconfirmed, 1);
  assert.equal(stats.unchecked, 0);
});
