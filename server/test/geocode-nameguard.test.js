/**
 * The wrong-match guard.
 *
 * The failure this exists for was observed live: "Kyoto Ramen Koji" matched
 * "Kyoto Ramen Zenkichi" 2.48km away and was reported `corrected` - a
 * different restaurant presented as a verified location. Both names share
 * "Kyoto" and "Ramen"; only the part that actually names the business differs.
 *
 * Tested in both directions, because a guard that rejects too much is worse
 * than no guard: 金閣寺 and 祇園 share no Latin tokens with the names searched
 * for and must still verify.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  verifyPlace,
  pickBestCandidate,
  namesPlausiblyMatch,
  distinctiveTokens,
  nameTokens,
  resetRateGates,
  STATUS_CONFIRMED,
  STATUS_CORRECTED,
  STATUS_UNCONFIRMED,
} from '../services/geocode.js';

const KYOTO = { lat: 35.0115754, lng: 135.7681441 };

function feature(name, lat, lng, osm_value = 'attraction') {
  return {
    type: 'Feature',
    properties: { name, osm_value, osm_key: 'tourism' },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

function stub(table) {
  return async (url) => {
    const text = decodeURIComponent(String(url)).replace(/\+/g, ' ');
    const key = Object.keys(table).find((k) => text.includes(k));
    const value = key ? table[key] : [];
    if (value instanceof Error) throw value;
    return {
      ok: true,
      status: 200,
      json: async () => ({ type: 'FeatureCollection', features: value }),
    };
  };
}

const PHOTON_ONLY = { GEOCODER_PROVIDERS: 'photon' };

test.beforeEach(() => resetRateGates());

/* ------------------------------------------------------------------ *
 * Tokenising
 * ------------------------------------------------------------------ */

test('tokens are lowercased, de-accented and split on punctuation', () => {
  assert.deepEqual(nameTokens('Hallstätter See'), ['hallstatter', 'see']);
  assert.deepEqual(nameTokens('Kinkaku-ji (Golden Pavilion)'), [
    'kinkaku',
    'ji',
    'golden',
    'pavilion',
  ]);
  assert.deepEqual(nameTokens(''), []);
  assert.deepEqual(nameTokens(null), []);
});

test('generic venue words, short tokens and the destination name are discarded', () => {
  assert.deepEqual([...distinctiveTokens('Kyoto Ramen Koji', 'Kyoto')], ['koji']);
  assert.deepEqual([...distinctiveTokens('Nishiki Market', 'Kyoto')], ['nishiki']);
  // "ji" is too short to carry signal.
  assert.deepEqual([...distinctiveTokens('Kinkaku-ji', 'Kyoto')], ['kinkaku']);
  // A name made only of generics leaves nothing to judge on.
  assert.deepEqual([...distinctiveTokens('The Market Cafe', 'Kyoto')], []);
});

/* ------------------------------------------------------------------ *
 * Direction 1: wrong matches are rejected
 * ------------------------------------------------------------------ */

test('the real false positive is rejected', () => {
  assert.equal(
    namesPlausiblyMatch('Kyoto Ramen Koji', 'Kyoto Ramen Zenkichi', 'Kyoto'),
    false
  );
});

test('two different venues sharing only generics are rejected', () => {
  assert.equal(
    namesPlausiblyMatch('Kyoto National Museum', 'Kyoto Railway Museum', 'Kyoto'),
    false
  );
  assert.equal(
    namesPlausiblyMatch('Gion Cafe Mori', 'Gion Cafe Tanaka', 'Gion'),
    false
  );
});

test('a contradicted result is unconfirmed, never corrected', async () => {
  // The decisive test: the wrong restaurant is nearby, eligible and tier-1.
  const fetchImpl = stub({
    'Kyoto Ramen Koji': [
      feature('Kyoto Ramen Zenkichi', 35.0238, 135.7681, 'restaurant'),
    ],
  });

  const result = await verifyPlace(
    { name: 'Kyoto Ramen Koji', lat: 35.0116, lng: 135.7681 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl, env: PHOTON_ONLY }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
  assert.notEqual(result.geo.status, STATUS_CORRECTED);
  assert.notEqual(result.geo.status, STATUS_CONFIRMED);
  assert.equal(result.geo.matchedName, '', 'no match is claimed');
  // The coordinates must not move toward the wrong restaurant.
  assert.equal(result.lat, 35.0116);
  assert.equal(result.lng, 135.7681);
  assert.match(result.geo.reason, /names a different place/);
});

test('the guard filters contradicted candidates out of the ranking', () => {
  const best = pickBestCandidate(
    [feature('Kyoto Ramen Zenkichi', 35.0116, 135.7681, 'restaurant')],
    {
      anchor: KYOTO,
      target: KYOTO,
      nameGuard: (n) => namesPlausiblyMatch('Kyoto Ramen Koji', n, 'Kyoto'),
    }
  );
  assert.equal(best, null, 'even a perfectly-placed wrong name is discarded');
});

test('a correct name sitting beside a wrong one still wins', async () => {
  const fetchImpl = stub({
    'Kyoto Ramen Koji': [
      // The wrong one is nearer, so without the guard it would win.
      feature('Kyoto Ramen Zenkichi', 35.01161, 135.76811, 'restaurant'),
      feature('Kyoto Ramen Koji', 35.0238, 135.7681, 'restaurant'),
    ],
  });

  const result = await verifyPlace(
    { name: 'Kyoto Ramen Koji', lat: 35.0116, lng: 135.7681 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl, env: PHOTON_ONLY }
  );

  // The claim under test is which name won, not the confirmed/corrected split
  // (the right one sits 1.36km out, inside the confirm radius).
  assert.equal(result.geo.matchedName, 'Kyoto Ramen Koji');
  assert.ok(
    [STATUS_CONFIRMED, STATUS_CORRECTED].includes(result.geo.status),
    `verified either way, got ${result.geo.status}`
  );
});

/* ------------------------------------------------------------------ *
 * Direction 2: legitimate matches keep working
 * ------------------------------------------------------------------ */

test('cross-script matches are never blocked by the guard', () => {
  // The guard cannot compare Latin with CJK, so it must abstain.
  assert.equal(namesPlausiblyMatch('Kinkaku-ji', '金閣寺', 'Kyoto'), true);
  assert.equal(namesPlausiblyMatch('Gion', '祇園', 'Kyoto'), true);
  assert.equal(namesPlausiblyMatch('Nijo Castle', '二条城', 'Kyoto'), true);
  assert.equal(namesPlausiblyMatch('Fushimi Inari Taisha', '伏見稲荷大社', 'Kyoto'), true);
});

test('diacritics and transliteration do not break a real match', () => {
  assert.equal(
    namesPlausiblyMatch('Hallstaetter See', 'Hallstätter See', 'Hallstatt'),
    true
  );
  assert.equal(namesPlausiblyMatch('Zurich Hauptbahnhof', 'Zürich HB', 'Zurich'), true);
});

test('an inflected or extended form still counts as agreement', () => {
  assert.equal(namesPlausiblyMatch('Philosophenweg', 'Philosophenweg Nord', 'Kyoto'), true);
  assert.equal(namesPlausiblyMatch('Salzwelten', 'Salzwelten Hallstatt', 'Hallstatt'), true);
});

test('a name with nothing distinctive left is not rejected', () => {
  // "The Market Cafe" reduces to nothing; the guard must abstain rather than
  // reject every candidate outright.
  assert.equal(namesPlausiblyMatch('The Market Cafe', 'Nishiki Market', 'Kyoto'), true);
});

test('the three cases called out as must-keep-working still verify', async () => {
  const cases = [
    {
      name: 'Kinkaku-ji (Golden Pavilion)',
      lat: 35.0394,
      lng: 135.7292,
      table: { 'Kinkaku-ji, Kyoto': [feature('金閣寺', 35.0395, 135.7295, 'place_of_worship')] },
    },
    {
      name: 'Gion District',
      lat: 35.0036,
      lng: 135.7752,
      table: { 'Gion, Kyoto': [feature('祇園', 35.0047, 135.7784, 'suburb')] },
    },
    {
      name: 'Nishiki Market',
      lat: 35.005,
      lng: 135.7649,
      table: { 'Nishiki Market, Kyoto': [feature('Nishiki Market', 35.005, 135.7656, 'marketplace')] },
    },
  ];

  for (const c of cases) {
    const result = await verifyPlace(
      { name: c.name, lat: c.lat, lng: c.lng },
      {
        anchor: KYOTO,
        destination: 'Kyoto',
        fetchImpl: stub(c.table),
        env: PHOTON_ONLY,
      }
    );
    assert.equal(
      result.geo.status,
      STATUS_CONFIRMED,
      `${c.name} must still verify, got ${result.geo.status} (${result.geo.reason})`
    );
  }
});

test('an invented place is still unconfirmed, with the plain reason', async () => {
  const fetchImpl = stub({ Zzzqqq: [] });
  const result = await verifyPlace(
    { name: 'Zzzqqq Imaginary Temple', lat: 35.01, lng: 135.77 },
    { anchor: KYOTO, destination: 'Kyoto', fetchImpl, env: PHOTON_ONLY }
  );

  assert.equal(result.geo.status, STATUS_UNCONFIRMED);
  assert.match(result.geo.reason, /No gazetteer entry matched/);
  assert.ok(
    !/names a different place/.test(result.geo.reason),
    'nothing was found at all, so nothing contradicted it'
  );
});
