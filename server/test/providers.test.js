/**
 * Provider architecture tests.
 *
 * The headline contract is isolation: a provider that rejects, hangs, throws
 * synchronously, returns rubbish or does not exist must never stop the others
 * from answering. Everything else here guards the normalization layer, which is
 * the only thing standing between an upstream's output and our response.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  searchTransport,
  searchHotels,
  parseProviderList,
  resolveAdapters,
  describeProviders,
  DEFAULT_TRANSPORT_PROVIDERS,
} from '../services/providers/index.js';

import {
  normalizeOffer,
  normalizeOffers,
  normalizeHotelOffer,
  normalizePrice,
  slugify,
  CURRENCY,
} from '../services/providers/types.js';

import {
  buildDeepLink,
  buildDeepLinks,
  interpolate,
  appendParam,
  fmtCompact,
  fmtDayMonYear,
  fmtSlashed,
  hasAffiliate,
} from '../services/providers/deeplinks.js';

import {
  addMinutes,
  combineDateTime,
  daysBetween,
  isDateString,
  isTimestamp,
  minutesBetween,
} from '../services/providers/time.js';

import { makeRng, hashString } from '../services/providers/seed.js';

import {
  estimateNightlyRate,
  buildOverpassQuery,
  elementToHotel,
  cacheKey,
} from '../services/providers/osm/hotels.js';

/* ------------------------------------------------------------------ *
 * Test doubles
 * ------------------------------------------------------------------ */

const okProvider = (name, count = 2) => ({
  name,
  vertical: 'transport',
  search: async () =>
    Array.from({ length: count }, (_unused, i) => ({
      name: `${name} service ${i}`,
      operator: name,
      departTime: '08:00',
      arriveTime: '12:00',
      priceINR: 500 + i,
      source: 'mock',
    })),
});

const rejectingProvider = {
  name: 'rejecting',
  vertical: 'transport',
  search: async () => {
    throw new Error('upstream exploded');
  },
};

const syncThrowingProvider = {
  name: 'syncthrow',
  vertical: 'transport',
  // Throws before returning a promise at all.
  search: () => {
    throw new Error('threw synchronously');
  },
};

const nonErrorRejectProvider = {
  name: 'stringreject',
  vertical: 'transport',
  search: async () => {
    // eslint-disable-next-line no-throw-literal
    throw 'just a string';
  },
};

const hangingProvider = {
  name: 'hanging',
  vertical: 'transport',
  search: () => new Promise(() => {}),
};

const garbageProvider = {
  name: 'garbage',
  vertical: 'transport',
  search: async () => ({ not: 'an array' }),
};

const junkEntriesProvider = {
  name: 'junk',
  vertical: 'transport',
  search: async () => [null, 'string', 42, {}, { name: 'no mode here' }],
};

/* ------------------------------------------------------------------ *
 * Registry: flag parsing
 * ------------------------------------------------------------------ */

test('provider flags are parsed, lowercased and de-duplicated', () => {
  assert.deepEqual(parseProviderList(' Mock , DEEPLINK ,mock ', 'x'), [
    'mock',
    'deeplink',
  ]);
  assert.deepEqual(parseProviderList('', 'mock,deeplink'), [
    'mock',
    'deeplink',
  ]);
  assert.deepEqual(parseProviderList(undefined, DEFAULT_TRANSPORT_PROVIDERS), [
    'mock',
    'deeplink',
  ]);
});

test('an unknown provider name is reported, not thrown', () => {
  const { resolved, unknown } = resolveAdapters(
    ['mock', 'nope'],
    { mock: okProvider('mock') }
  );
  assert.equal(resolved.length, 1);
  assert.deepEqual(unknown, ['nope']);
});

test('describeProviders reports configuration without running anything', () => {
  const described = describeProviders({
    TRANSPORT_PROVIDERS: 'mock,bogus',
    HOTEL_PROVIDERS: 'osm',
    PROVIDER_TIMEOUT_MS: '1234',
  });
  assert.deepEqual(described.transport, ['mock', 'bogus']);
  assert.deepEqual(described.unknownTransport, ['bogus']);
  assert.deepEqual(described.hotel, ['osm']);
  assert.equal(described.timeoutMs, 1234);
});

/* ------------------------------------------------------------------ *
 * Registry: isolation - the central contract
 * ------------------------------------------------------------------ */

const QUERY = {
  mode: 'train',
  from: 'Delhi',
  to: 'Jaipur',
  date: '2026-12-20',
  passengers: 1,
};

test('a rejecting provider does not stop a healthy one', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'good,rejecting' },
    adapters: { good: okProvider('good', 3), rejecting: rejectingProvider },
  });

  assert.equal(result.offers.length, 3, 'healthy provider still answered');

  const bad = result.providers.find((p) => p.name === 'rejecting');
  assert.equal(bad.status, 'error');
  assert.match(bad.error, /upstream exploded/);
  assert.equal(bad.count, 0);

  const good = result.providers.find((p) => p.name === 'good');
  assert.equal(good.status, 'ok');
  assert.equal(good.count, 3);
});

test('a provider that throws synchronously is caught like any other failure', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'good,syncthrow' },
    adapters: { good: okProvider('good'), syncthrow: syncThrowingProvider },
  });

  assert.equal(result.offers.length, 2);
  assert.equal(
    result.providers.find((p) => p.name === 'syncthrow').status,
    'error'
  );
});

test('a provider rejecting with a non-Error is still reported', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'good,stringreject' },
    adapters: { good: okProvider('good'), stringreject: nonErrorRejectProvider },
  });

  assert.equal(result.offers.length, 2);
  const bad = result.providers.find((p) => p.name === 'stringreject');
  assert.equal(bad.status, 'error');
  assert.match(bad.error, /just a string/);
});

test('a hanging provider times out without delaying the result forever', async () => {
  const started = Date.now();
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'good,hanging', PROVIDER_TIMEOUT_MS: '120' },
    adapters: { good: okProvider('good'), hanging: hangingProvider },
  });
  const elapsed = Date.now() - started;

  assert.equal(result.offers.length, 2, 'healthy provider still answered');
  assert.equal(
    result.providers.find((p) => p.name === 'hanging').status,
    'timeout'
  );
  assert.ok(elapsed < 3000, `returned promptly (took ${elapsed}ms)`);
});

test('every provider failing yields an empty result, not an exception', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'rejecting,hanging', PROVIDER_TIMEOUT_MS: '80' },
    adapters: { rejecting: rejectingProvider, hanging: hangingProvider },
  });

  assert.deepEqual(result.offers, []);
  assert.deepEqual(result.links, []);
  assert.equal(result.providers.length, 2);
  assert.ok(result.providers.every((p) => p.status !== 'ok'));
});

test('a provider returning a non-array is treated as empty', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'good,garbage' },
    adapters: { good: okProvider('good'), garbage: garbageProvider },
  });

  assert.equal(result.offers.length, 2);
  assert.equal(result.providers.find((p) => p.name === 'garbage').count, 0);
});

test('unusable entries are dropped without losing the usable ones', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'junk,good' },
    adapters: { junk: junkEntriesProvider, good: okProvider('good') },
  });

  // junk's five entries all normalize to null; "no mode here" survives because
  // the registry supplies the mode from the query.
  const junkCount = result.providers.find((p) => p.name === 'junk').count;
  assert.equal(junkCount, 1);
  assert.equal(result.offers.length, 3);
});

test('an unknown provider name appears in diagnostics as unknown', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'good,ghost' },
    adapters: { good: okProvider('good') },
  });

  const ghost = result.providers.find((p) => p.name === 'ghost');
  assert.equal(ghost.status, 'unknown');
  assert.equal(result.offers.length, 2);
});

test('handoff entries are partitioned out of the priced offer list', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'mock,deeplink' },
  });

  assert.ok(result.offers.length > 0);
  assert.ok(result.links.length > 0);
  assert.ok(result.offers.every((o) => o.handoff === false));
  assert.ok(result.links.every((o) => o.handoff === true));
});

test('duplicate ids across providers are collapsed, first provider winning', async () => {
  const twin = {
    name: 'twin',
    vertical: 'transport',
    search: async () => [
      { id: 'same', name: 'A', operator: 'A', departTime: '08:00' },
    ],
  };
  const other = {
    name: 'other',
    vertical: 'transport',
    search: async () => [
      { id: 'same', name: 'B', operator: 'B', departTime: '09:00' },
    ],
  };

  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'twin,other' },
    adapters: { twin, other },
  });

  assert.equal(result.offers.length, 1);
  assert.equal(result.offers[0].name, 'A');
});

test('hotel provider failures are isolated too', async () => {
  const goodHotels = {
    name: 'goodhotels',
    vertical: 'hotel',
    search: async () => [
      { name: 'Stay One', lat: 26.9, lng: 75.8, source: 'mock' },
    ],
  };
  const badHotels = {
    name: 'badhotels',
    vertical: 'hotel',
    search: async () => {
      throw new Error('overpass down');
    },
  };

  const result = await searchHotels(
    { lat: 26.9, lng: 75.8, budget: 'medium' },
    {
      env: { HOTEL_PROVIDERS: 'goodhotels,badhotels' },
      adapters: { goodhotels: goodHotels, badhotels: badHotels },
    }
  );

  assert.equal(result.hotels.length, 1);
  assert.equal(
    result.providers.find((p) => p.name === 'badhotels').status,
    'error'
  );
});

/* ------------------------------------------------------------------ *
 * Normalization
 * ------------------------------------------------------------------ */

test('bare clocks are combined with the query date', () => {
  const offer = normalizeOffer(
    { name: 'X', operator: 'Op', departTime: '06:15', arriveTime: '14:40' },
    { provider: 'p', mode: 'train', queryDate: '2026-12-20' }
  );

  assert.equal(offer.departTime, '2026-12-20T06:15');
  assert.equal(offer.arriveTime, '2026-12-20T14:40');
  assert.equal(offer.durationMin, 505);
  assert.equal(offer.currency, CURRENCY);
});

test('an overnight arrival rolls onto the next day', () => {
  const offer = normalizeOffer(
    { name: 'Night', operator: 'Op', departTime: '23:50', arriveTime: '10:10' },
    { provider: 'p', mode: 'train', queryDate: '2026-12-20' }
  );

  assert.equal(offer.departTime, '2026-12-20T23:50');
  assert.equal(offer.arriveTime, '2026-12-21T10:10');
  assert.equal(offer.durationMin, 620);
});

test('offers without a provider, mode or name are rejected', () => {
  assert.equal(normalizeOffer({ name: 'x' }, { mode: 'train' }), null);
  assert.equal(normalizeOffer({ name: 'x' }, { provider: 'p' }), null);
  assert.equal(
    normalizeOffer({ name: 'x' }, { provider: 'p', mode: 'teleport' }),
    null
  );
  assert.equal(normalizeOffer(null, { provider: 'p', mode: 'bus' }), null);
  assert.equal(normalizeOffer('nope', { provider: 'p', mode: 'bus' }), null);
});

test('prices are coerced from messy strings and negatives are dropped', () => {
  assert.equal(normalizePrice('1,250'), 1250);
  assert.equal(normalizePrice('Rs 2 400'), 2400);
  assert.equal(normalizePrice('1250.6'), 1251);
  assert.equal(normalizePrice(-5), null);
  assert.equal(normalizePrice('not a price'), null);
  assert.equal(normalizePrice(null), null);
});

test('a provider cannot smuggle an unexpected field into an offer', () => {
  const offer = normalizeOffer(
    { name: 'X', operator: 'Op', departTime: '08:00', evil: '<script>' },
    { provider: 'p', mode: 'bus', queryDate: '2026-12-20' }
  );
  assert.equal(offer.evil, undefined);
});

test('seatsLeft is clamped and defaults to null', () => {
  const base = { name: 'X', operator: 'Op', departTime: '08:00' };
  const ctx = { provider: 'p', mode: 'bus', queryDate: '2026-12-20' };
  assert.equal(normalizeOffer(base, ctx).seatsLeft, null);
  assert.equal(normalizeOffer({ ...base, seatsLeft: -4 }, ctx).seatsLeft, 0);
  assert.equal(normalizeOffer({ ...base, seatsLeft: 12.6 }, ctx).seatsLeft, 13);
});

test('normalizeOffers drops the unusable and keeps the rest', () => {
  const offers = normalizeOffers(
    [null, { name: 'Good', operator: 'Op', departTime: '08:00' }, 7],
    { provider: 'p', mode: 'bus', queryDate: '2026-12-20' }
  );
  assert.equal(offers.length, 1);
  assert.equal(offers[0].name, 'Good');
});

test('hotel offers reject bad coordinates and clamp ratings', () => {
  assert.equal(
    normalizeHotelOffer({ name: 'X', lat: 0, lng: 0 }, { provider: 'p' }),
    null
  );
  assert.equal(
    normalizeHotelOffer({ name: 'X', lat: 999, lng: 75 }, { provider: 'p' }),
    null
  );
  assert.equal(
    normalizeHotelOffer({ lat: 26.9, lng: 75.8 }, { provider: 'p' }),
    null
  );

  const hotel = normalizeHotelOffer(
    {
      name: 'Inn',
      lat: '26.9124',
      lon: '75.7873',
      stars: 9,
      rating: 42,
      amenities: ['WiFi', 'WiFi', 'Pool', 7, null],
    },
    { provider: 'osm' }
  );

  assert.equal(hotel.stars, 5, 'stars clamped to 5');
  assert.equal(hotel.rating, 10, 'rating clamped to 10');
  assert.deepEqual(hotel.amenities, ['WiFi', 'Pool', '7']);
  assert.equal(hotel.lat, 26.9124);
});

test('slugify produces stable, URL-safe fragments', () => {
  assert.equal(slugify('Sample Express 90112'), 'sample-express-90112');
  assert.equal(slugify('  Delhi / NCR  '), 'delhi-ncr');
  assert.equal(slugify('!!!', 'fallback'), 'fallback');
});

/* ------------------------------------------------------------------ *
 * Deep links
 * ------------------------------------------------------------------ */

test('interpolate URL-encodes every value', () => {
  const url = interpolate('https://x.test/?a={a}&b={b}', {
    a: 'New Delhi & NCR',
    b: 'a/b?c=d',
  });
  assert.equal(
    url,
    'https://x.test/?a=New%20Delhi%20%26%20NCR&b=a%2Fb%3Fc%3Dd'
  );
  assert.ok(!url.includes(' '));
});

test('interpolate returns null when a token has no value', () => {
  assert.equal(interpolate('https://x.test/?a={a}', {}), null);
  assert.equal(interpolate('https://x.test/?a={a}', { a: '' }), null);
  assert.equal(interpolate('https://x.test/?a={a}', { a: null }), null);
});

test('appendParam encodes keys and values and respects an existing query', () => {
  assert.equal(
    appendParam('https://x.test/path', 'aid', 'a b&c'),
    'https://x.test/path?aid=a%20b%26c'
  );
  assert.equal(
    appendParam('https://x.test/?x=1', 'aid', '2'),
    'https://x.test/?x=1&aid=2'
  );
  assert.equal(appendParam('https://x.test/', 'aid', ''), 'https://x.test/');
});

test('a hotel deep link is pre-filled when every param is present', () => {
  const link = buildDeepLink(
    'booking',
    {
      query: 'Hotel Pearl, Jaipur',
      checkIn: '2026-12-20',
      checkOut: '2026-12-23',
      guests: 2,
      rooms: 1,
    },
    {}
  );

  assert.equal(link.prefilled, true);
  assert.match(link.url, /^https:\/\/www\.booking\.com\/searchresults/);
  assert.match(link.url, /ss=Hotel%20Pearl%2C%20Jaipur/);
  assert.match(link.url, /checkin=2026-12-20/);
  assert.equal(link.affiliate, false);
});

test('a missing date degrades to the provider landing page', () => {
  const link = buildDeepLink('booking', { query: 'Jaipur', guests: 2 }, {});
  assert.equal(link.prefilled, false);
  assert.equal(link.url, 'https://www.booking.com/');
});

test('providers with no usable public format link to their landing page', () => {
  // IRCTC holds journey state in client-side Angular; Agoda needs an internal
  // city id. Both are deliberately home-page links.
  for (const key of ['irctc', 'agoda', 'mmtflights']) {
    const link = buildDeepLink(
      key,
      { from: 'Delhi', to: 'Jaipur', date: '2026-12-20', query: 'Jaipur' },
      {}
    );
    assert.equal(link.prefilled, false, `${key} is a landing-page link`);
    assert.match(link.url, /^https:\/\//);
  }
});

test('an affiliate id is appended and encoded, and cannot inject params', () => {
  const link = buildDeepLink(
    'redbus',
    { from: 'Delhi', to: 'Jaipur', date: '2026-12-20' },
    { AFFILIATE_REDBUS_ID: 'my id&evil=1' }
  );

  assert.equal(link.affiliate, true);
  assert.match(link.url, /utm_source=my%20id%26evil%3D1$/);
  // One '&evil' would mean injection; the encoded form has none.
  assert.ok(!link.url.includes('&evil='));
});

test('hasAffiliate only reports true when an id is actually set', () => {
  assert.equal(hasAffiliate({}), false);
  assert.equal(hasAffiliate({ AFFILIATE_BOOKING_AID: '  ' }), false);
  assert.equal(hasAffiliate({ AFFILIATE_BOOKING_AID: 'abc' }), true);
});

test('each provider date format matches what that provider expects', () => {
  assert.equal(fmtCompact('2026-12-20'), '20261220');
  assert.equal(fmtDayMonYear('2026-12-20'), '20-Dec-2026');
  assert.equal(fmtDayMonYear('2026-01-05'), '05-Jan-2026');
  assert.equal(fmtSlashed('2026-12-20'), '20/12/2026');
  assert.equal(fmtCompact('not a date'), '');
  assert.equal(fmtDayMonYear(''), '');
});

test('bus links go to redBus and train links to IRCTC', () => {
  const bus = buildDeepLinks(
    'transport',
    { from: 'Delhi', to: 'Jaipur', date: '2026-12-20' },
    'bus',
    {}
  );
  assert.deepEqual(bus.map((l) => l.provider), ['redbus']);

  const train = buildDeepLinks(
    'transport',
    { from: 'Delhi', to: 'Jaipur', date: '2026-12-20' },
    'train',
    {}
  );
  assert.deepEqual(train.map((l) => l.provider), ['irctc']);
});

test('all four hotel sites are offered', () => {
  const links = buildDeepLinks('hotel', { query: 'Jaipur' }, null, {});
  assert.deepEqual(links.map((l) => l.provider).sort(), [
    'agoda',
    'booking',
    'goibibo',
    'makemytrip',
  ]);
});

/* ------------------------------------------------------------------ *
 * Time helpers
 * ------------------------------------------------------------------ */

test('naive timestamps survive arithmetic without timezone drift', () => {
  assert.equal(combineDateTime('2026-12-20', '6:15'), '2026-12-20T06:15');
  assert.equal(addMinutes('2026-12-20T23:50', 620), '2026-12-21T10:10');
  assert.equal(minutesBetween('2026-12-20T23:50', '2026-12-21T10:10'), 620);
  assert.equal(daysBetween('2026-12-20', '2026-12-23'), 3);
});

test('impossible dates and clocks are rejected', () => {
  assert.equal(isDateString('2026-02-31'), false);
  assert.equal(isDateString('2026-13-01'), false);
  assert.equal(isTimestamp('2026-12-20T25:00'), false);
  assert.equal(isTimestamp('2026-12-20T10:60'), false);
  assert.equal(combineDateTime('2026-12-20', '99:99'), null);
});

test('leap years are handled', () => {
  assert.equal(isDateString('2028-02-29'), true);
  assert.equal(isDateString('2026-02-29'), false);
});

/* ------------------------------------------------------------------ *
 * Mock determinism
 * ------------------------------------------------------------------ */

test('the mock providers are deterministic for the same query', async () => {
  const env = { TRANSPORT_PROVIDERS: 'mock', HOTEL_PROVIDERS: 'mock' };
  const q = { ...QUERY, distanceKm: 280 };

  const a = await searchTransport(q, { env });
  const b = await searchTransport(q, { env });
  assert.deepEqual(a.offers, b.offers);

  const hq = {
    lat: 26.9124,
    lng: 75.7873,
    checkIn: '2026-12-20',
    checkOut: '2026-12-23',
    budget: 'medium',
  };
  const h1 = await searchHotels(hq, { env });
  const h2 = await searchHotels(hq, { env });
  assert.deepEqual(h1.hotels, h2.hotels);
});

test('a different query gives different mock data', async () => {
  const env = { TRANSPORT_PROVIDERS: 'mock' };
  const a = await searchTransport({ ...QUERY, to: 'Jaipur' }, { env });
  const b = await searchTransport({ ...QUERY, to: 'Agra' }, { env });
  assert.notDeepEqual(a.offers, b.offers);
});

test('every mock offer is labelled as mock, never live', async () => {
  const result = await searchTransport(QUERY, {
    env: { TRANSPORT_PROVIDERS: 'mock' },
  });
  assert.ok(result.offers.length > 0);
  assert.ok(result.offers.every((o) => o.source === 'mock'));
  assert.equal(result.sources.hasLive, false);
});

test('the seeded rng is stable across runs', () => {
  const a = makeRng('seed');
  const b = makeRng('seed');
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  assert.equal(hashString('seed'), hashString('seed'));
  assert.notEqual(hashString('seed'), hashString('other'));
});

/* ------------------------------------------------------------------ *
 * OSM adapter (pure parts - no network)
 * ------------------------------------------------------------------ */

test('the Overpass query asks for every kind of stay around the point', () => {
  const query = buildOverpassQuery(26.9124, 75.7873, 5);
  assert.match(query, /\[out:json\]/);
  assert.match(query, /tourism/);
  for (const tag of ['hotel', 'guest_house', 'hostel', 'apartment']) {
    assert.ok(query.includes(tag), `asks for ${tag}`);
  }
  assert.match(query, /around:5000,26\.91240,75\.78730/);
});

test('nearby points share an Overpass cache key', () => {
  // ~100m apart: same key, so a day-tab switch does not re-hit Overpass.
  assert.equal(cacheKey(26.9124, 75.7873, 5), cacheKey(26.9131, 75.7879, 5));
  assert.notEqual(cacheKey(26.9124, 75.7873, 5), cacheKey(27.4, 75.7873, 5));
});

test('an Overpass element becomes a hotel with an estimated price', () => {
  const hotel = elementToHotel(
    {
      type: 'node',
      id: 123,
      lat: 26.91,
      lon: 75.78,
      tags: {
        name: 'Hotel Example',
        tourism: 'hotel',
        stars: '4',
        website: 'https://example.test',
        phone: '+91 141 000 0000',
        'addr:street': 'MI Road',
        'addr:city': 'Jaipur',
        air_conditioning: 'yes',
      },
    },
    { budget: 'medium', city: 'Jaipur', checkIn: '2026-12-20', checkOut: '2026-12-23', guests: 2, rooms: 1, env: {} }
  );

  assert.equal(hotel.name, 'Hotel Example');
  assert.equal(hotel.stars, 4);
  assert.equal(hotel.source, 'estimate', 'OSM has no prices, so never live');
  assert.equal(hotel.placeSource, 'OpenStreetMap');
  assert.match(hotel.priceBasis, /estimate/);
  assert.ok(hotel.pricePerNight > 0);
  assert.equal(hotel.address, 'MI Road, Jaipur');
  assert.ok(hotel.amenities.includes('Air conditioning'));
});

test('unnamed or uncoordinated Overpass elements are dropped', () => {
  const ctx = { budget: 'medium', env: {} };
  assert.equal(
    elementToHotel({ type: 'node', id: 1, lat: 26.9, lon: 75.8, tags: {} }, ctx),
    null
  );
  assert.equal(
    elementToHotel({ type: 'way', id: 2, tags: { name: 'No coords' } }, ctx),
    null
  );
});

test('a way element uses its computed centre', () => {
  const hotel = elementToHotel(
    {
      type: 'way',
      id: 9,
      center: { lat: 26.5, lon: 75.5 },
      tags: { name: 'Big Hotel', tourism: 'hotel' },
    },
    { budget: 'low', env: {} }
  );
  assert.equal(hotel.lat, 26.5);
  assert.equal(hotel.lng, 75.5);
});

test('rate estimates rise with budget tier and stars, and fall for hostels', () => {
  const low = estimateNightlyRate({ budget: 'low', stars: 3, kind: 'hotel' });
  const mid = estimateNightlyRate({ budget: 'medium', stars: 3, kind: 'hotel' });
  const high = estimateNightlyRate({ budget: 'high', stars: 3, kind: 'hotel' });
  assert.ok(low < mid && mid < high);

  const threeStar = estimateNightlyRate({ budget: 'medium', stars: 3, kind: 'hotel' });
  const fiveStar = estimateNightlyRate({ budget: 'medium', stars: 5, kind: 'hotel' });
  assert.ok(fiveStar > threeStar);

  const hostel = estimateNightlyRate({ budget: 'medium', stars: 3, kind: 'hostel' });
  assert.ok(hostel < threeStar);
});

/* ------------------------------------------------------------------ *
 * OSM adapter: the network path, with fetch stubbed
 *
 * Overpass is a donated public service and is frequently overloaded (and is
 * firewalled off from some networks entirely), so the failover and caching
 * behaviour is tested against a stub rather than the real endpoint.
 * ------------------------------------------------------------------ */

function overpassResponse(elements) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ elements }),
  };
}

const SAMPLE_ELEMENTS = [
  {
    type: 'node',
    id: 1,
    lat: 26.915,
    lon: 75.79,
    tags: { name: 'Near Hotel', tourism: 'hotel', stars: '3' },
  },
  {
    type: 'node',
    id: 2,
    lat: 26.96,
    lon: 75.83,
    tags: { name: 'Far Hotel', tourism: 'guest_house' },
  },
];

const OSM_QUERY = {
  lat: 26.9124,
  lng: 75.7873,
  checkIn: '2026-12-20',
  checkOut: '2026-12-23',
  guests: 2,
  rooms: 1,
  budget: 'medium',
  city: 'Jaipur',
  radiusKm: 4,
};

test('OSM results are parsed, distance-sorted and cached for the area', async (t) => {
  const { search: osmSearch, clearCache } = await import(
    '../services/providers/osm/hotels.js'
  );
  clearCache();

  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls += 1;
    return overpassResponse(SAMPLE_ELEMENTS);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
    clearCache();
  });

  const first = await osmSearch(OSM_QUERY, {});
  assert.equal(calls, 1);
  assert.equal(first.length, 2);
  assert.equal(first[0].name, 'Near Hotel', 'nearest first');
  assert.ok(first[0].distanceKm < first[1].distanceKm);
  assert.ok(first.every((h) => h.source === 'estimate'));

  // Same area again: served from cache, no second request.
  const second = await osmSearch(OSM_QUERY, {});
  assert.equal(calls, 1, 'cache hit, Overpass not called again');
  assert.deepEqual(second, first);
});

test('OSM falls back to the next mirror when one fails', async (t) => {
  const { search: osmSearch, clearCache, DEFAULT_ENDPOINTS } = await import(
    '../services/providers/osm/hotels.js'
  );
  clearCache();

  const tried = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    tried.push(url);
    // First mirror is busy, second answers - exactly what we saw in practice.
    if (tried.length === 1) return { ok: false, status: 502, json: async () => ({}) };
    return overpassResponse(SAMPLE_ELEMENTS);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
    clearCache();
  });

  const hotels = await osmSearch(OSM_QUERY, {});
  assert.equal(hotels.length, 2, 'the second mirror served the request');
  assert.equal(tried.length, 2);
  assert.equal(tried[0], DEFAULT_ENDPOINTS[0]);
  assert.equal(tried[1], DEFAULT_ENDPOINTS[1]);
});

test('OSM throws a descriptive error only when every mirror fails', async (t) => {
  const { search: osmSearch, clearCache } = await import(
    '../services/providers/osm/hotels.js'
  );
  clearCache();

  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 504, json: async () => ({}) });
  t.after(() => {
    globalThis.fetch = realFetch;
    clearCache();
  });

  await assert.rejects(
    () => osmSearch(OSM_QUERY, {}),
    /All Overpass mirrors failed/
  );
});

test('a failing Overpass does not break the hotel search as a whole', async (t) => {
  const { clearCache } = await import('../services/providers/osm/hotels.js');
  clearCache();

  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => ({}) });
  t.after(() => {
    globalThis.fetch = realFetch;
    clearCache();
  });

  // osm is dead, mock is fine: the user still gets hotels and the handoff links.
  const result = await searchHotels(OSM_QUERY, {
    env: { HOTEL_PROVIDERS: 'osm,mock,deeplink' },
  });

  assert.ok(result.hotels.length > 0, 'mock still answered');
  assert.ok(result.links.length > 0, 'booking-site handoffs still present');
  assert.equal(result.providers.find((p) => p.name === 'osm').status, 'error');
  assert.equal(result.providers.find((p) => p.name === 'mock').status, 'ok');
});

test('OVERPASS_URL overrides the mirror list entirely', async (t) => {
  const { search: osmSearch, clearCache } = await import(
    '../services/providers/osm/hotels.js'
  );
  clearCache();

  const tried = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    tried.push(url);
    return overpassResponse([]);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
    clearCache();
  });

  await osmSearch(OSM_QUERY, { OVERPASS_URL: 'https://my.overpass.test/api' });
  assert.deepEqual(tried, ['https://my.overpass.test/api']);
});
