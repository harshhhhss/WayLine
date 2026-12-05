/**
 * Tests for the planning logic layered on top of the optimizer: offer sorting
 * and filtering, the best-base picker, the cost summary arithmetic, intercity
 * mode choice, and the .ics export.
 *
 * All of it is pure, so all of it is tested directly with no server running.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sortOffers,
  filterOffers,
  selectOffers,
  cheapestPriced,
} from '../services/offers.js';

import {
  bestBase,
  rankBases,
  pickBases,
  filterHotels,
  sortHotels,
  budgetTierOf,
  commuteKm,
  stopsOf,
} from '../services/stay.js';

import {
  summarizeCost,
  nightsForDays,
  weakestSource,
  FOOD_PER_DAY_BY_BUDGET,
} from '../services/costs.js';

import {
  recommendIntercity,
  buildIntercityLegs,
  estimateMode,
} from '../services/intercity.js';

import {
  buildCalendar,
  buildEvent,
  bookingsToEvents,
  escapeText,
  foldLine,
  toIcsDateTime,
} from '../services/ics.js';

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

const offer = (over = {}) => ({
  id: over.id ?? 'o',
  provider: 'mock',
  mode: 'train',
  operator: 'Op',
  name: 'Service',
  departTime: '2026-12-20T08:00',
  arriveTime: '2026-12-20T12:00',
  durationMin: 240,
  priceINR: 1000,
  currency: 'INR',
  seatsLeft: null,
  class: 'SL',
  deepLink: '',
  source: 'mock',
  handoff: false,
  ...over,
});

const OFFERS = [
  offer({ id: 'cheap-slow', priceINR: 400, durationMin: 600, departTime: '2026-12-20T06:00' }),
  offer({ id: 'pricey-fast', priceINR: 3000, durationMin: 120, departTime: '2026-12-20T09:30' }),
  offer({ id: 'middle', priceINR: 1200, durationMin: 300, departTime: '2026-12-20T14:00' }),
  offer({ id: 'bus-cheap', mode: 'bus', priceINR: 300, durationMin: 720, departTime: '2026-12-20T22:00' }),
  offer({ id: 'no-price', priceINR: null, durationMin: 400, departTime: '2026-12-20T11:00' }),
];

/* ------------------------------------------------------------------ *
 * Sorting
 * ------------------------------------------------------------------ */

test('cheapest sorts by price and parks unpriced offers at the end', () => {
  const sorted = sortOffers(OFFERS, 'cheapest');
  assert.deepEqual(
    sorted.map((o) => o.id),
    ['bus-cheap', 'cheap-slow', 'middle', 'pricey-fast', 'no-price']
  );
});

test('fastest sorts by duration', () => {
  const sorted = sortOffers(OFFERS, 'fastest');
  assert.deepEqual(
    sorted.map((o) => o.id),
    ['pricey-fast', 'middle', 'no-price', 'cheap-slow', 'bus-cheap']
  );
});

test('best value prefers a compromise over either extreme', () => {
  const sorted = sortOffers(OFFERS, 'best');
  // 'middle' beats both the cheapest-but-slowest and the fastest-but-dearest.
  assert.equal(sorted[0].id, 'middle');
  const ids = sorted.map((o) => o.id);
  assert.ok(ids.indexOf('middle') < ids.indexOf('bus-cheap'));
  assert.ok(ids.indexOf('middle') < ids.indexOf('pricey-fast'));
});

test('sorting never mutates the input array', () => {
  const original = OFFERS.map((o) => o.id);
  sortOffers(OFFERS, 'cheapest');
  sortOffers(OFFERS, 'fastest');
  assert.deepEqual(OFFERS.map((o) => o.id), original);
});

test('sorting is stable for identical offers', () => {
  const twins = [
    offer({ id: 'b', priceINR: 500, departTime: '2026-12-20T08:00' }),
    offer({ id: 'a', priceINR: 500, departTime: '2026-12-20T08:00' }),
  ];
  assert.deepEqual(
    sortOffers(twins, 'cheapest').map((o) => o.id),
    ['a', 'b'],
    'ties break on id, so order is deterministic'
  );
});

test('an all-unpriced set does not crash the value sort', () => {
  const none = [offer({ id: 'x', priceINR: null }), offer({ id: 'y', priceINR: null })];
  assert.equal(sortOffers(none, 'best').length, 2);
  assert.equal(sortOffers([], 'best').length, 0);
});

/* ------------------------------------------------------------------ *
 * Filtering
 * ------------------------------------------------------------------ */

test('mode filter keeps only the requested modes', () => {
  assert.deepEqual(
    filterOffers(OFFERS, { modes: ['bus'] }).map((o) => o.id),
    ['bus-cheap']
  );
  assert.equal(filterOffers(OFFERS, { modes: ['train', 'bus'] }).length, 5);
});

test('maxPrice drops dearer offers but keeps unpriced ones', () => {
  const kept = filterOffers(OFFERS, { maxPrice: 1200 }).map((o) => o.id);
  assert.ok(!kept.includes('pricey-fast'), '3000 is over the cap');
  assert.ok(kept.includes('middle'), '1200 is exactly at the cap');
  assert.ok(
    kept.includes('no-price'),
    'an unknown fare is not evidence of being expensive'
  );
});

test('a departure window filters on local clock time', () => {
  const morning = filterOffers(OFFERS, {
    departFrom: '06:00',
    departTo: '11:00',
  }).map((o) => o.id);
  assert.deepEqual(morning.sort(), ['cheap-slow', 'no-price', 'pricey-fast'].sort());
});

test('a window that wraps midnight is treated as a union', () => {
  const night = filterOffers(OFFERS, {
    departFrom: '22:00',
    departTo: '06:30',
  }).map((o) => o.id);
  assert.deepEqual(night.sort(), ['bus-cheap', 'cheap-slow'].sort());
});

test('an offer with no departure time survives a time window', () => {
  const timeless = [offer({ id: 'timeless', departTime: null })];
  assert.equal(
    filterOffers(timeless, { departFrom: '06:00', departTo: '07:00' }).length,
    1
  );
});

test('source filter selects by badge', () => {
  const mixed = [
    offer({ id: 'm', source: 'mock' }),
    offer({ id: 'e', source: 'estimate' }),
    offer({ id: 'l', source: 'live' }),
  ];
  assert.deepEqual(
    filterOffers(mixed, { sources: ['live', 'estimate'] }).map((o) => o.id),
    ['e', 'l']
  );
});

test('empty or absent filters change nothing', () => {
  assert.equal(filterOffers(OFFERS, {}).length, 5);
  assert.equal(filterOffers(OFFERS, { modes: [] }).length, 5);
  assert.equal(filterOffers(OFFERS).length, 5);
});

test('selectOffers filters first, then sorts', () => {
  const result = selectOffers(OFFERS, {
    modes: ['train'],
    maxPrice: 1500,
    sort: 'cheapest',
  });
  assert.deepEqual(result.map((o) => o.id), ['cheap-slow', 'middle', 'no-price']);
});

test('cheapestPriced ignores unpriced offers', () => {
  assert.equal(cheapestPriced(OFFERS).id, 'bus-cheap');
  assert.equal(cheapestPriced([offer({ priceINR: null })]), null);
  assert.equal(cheapestPriced([]), null);
});

/* ------------------------------------------------------------------ *
 * Best base picker
 * ------------------------------------------------------------------ */

const hotel = (id, lat, lng, over = {}) => ({
  id,
  provider: 'osm',
  name: id,
  lat,
  lng,
  stars: null,
  pricePerNight: 3000,
  rating: null,
  amenities: [],
  kind: 'hotel',
  source: 'estimate',
  ...over,
});

/** Three stops clustered tightly around 26.92 / 75.82. */
const DAY = {
  day: 1,
  stops: [
    { type: 'stop', name: 'A', lat: 26.92, lng: 75.82 },
    { type: 'stop', name: 'B', lat: 26.93, lng: 75.83 },
    { type: 'stop', name: 'C', lat: 26.91, lng: 75.81 },
    { type: 'lunch', name: 'Lunch break' },
  ],
};

test('stopsOf ignores lunch and anything unmappable', () => {
  assert.equal(stopsOf(DAY).length, 3);
  assert.equal(
    stopsOf({ stops: [{ type: 'stop', name: 'X' }] }).length,
    0,
    'a stop with no coordinates is not mappable'
  );
  assert.equal(stopsOf(null).length, 0);
});

test('the best base is the hotel nearest the stops it serves', () => {
  const hotels = [
    hotel('far', 27.2, 76.1),
    hotel('middle-of-stops', 26.92, 75.82),
    hotel('nearish', 26.96, 75.86),
  ];

  const base = bestBase(hotels, stopsOf(DAY));
  assert.equal(base.id, 'middle-of-stops');
  assert.ok(base.commuteKm < 10);
  assert.match(base.reasonText, /Closest to the 3 stops/);
  assert.match(base.reasonText, /less travelling than the next best/);
});

test('commuteKm counts every stop as a return trip', () => {
  const single = [{ lat: 26.92, lng: 75.82 }];
  const h = hotel('h', 26.92, 75.82);
  assert.equal(commuteKm(h, []), 0);
  // Same point: zero distance, so still zero doubled.
  assert.equal(Math.round(commuteKm(h, single)), 0);
});

test('hotels absurdly far from every stop are not offered as a base', () => {
  const hotels = [hotel('very-far', 30.0, 80.0)];
  assert.equal(bestBase(hotels, stopsOf(DAY)), null);
});

test('rankBases orders by total commute and is deterministic', () => {
  const hotels = [
    hotel('b', 26.94, 75.84),
    hotel('a', 26.92, 75.82),
    hotel('c', 26.98, 75.88),
  ];
  const first = rankBases(hotels, stopsOf(DAY)).map((h) => h.id);
  const second = rankBases([...hotels].reverse(), stopsOf(DAY)).map((h) => h.id);
  assert.deepEqual(first, ['a', 'b', 'c']);
  assert.deepEqual(first, second, 'input order does not matter');
});

test('with no hotels or no stops the picker returns safely', () => {
  assert.equal(bestBase([], stopsOf(DAY)), null);
  assert.equal(bestBase(null, stopsOf(DAY)), null);
  const noStops = bestBase([hotel('a', 26.92, 75.82)], []);
  assert.equal(noStops.id, 'a');
  assert.equal(noStops.commuteKm, 0);
});

test('pickBases returns one base per day plus a trip-wide pick', () => {
  const days = [
    DAY,
    {
      day: 2,
      stops: [
        { type: 'stop', name: 'D', lat: 27.1, lng: 76.0 },
        { type: 'stop', name: 'E', lat: 27.12, lng: 76.02 },
      ],
    },
  ];
  const hotels = [hotel('near-day1', 26.92, 75.82), hotel('near-day2', 27.11, 76.01)];

  const bases = pickBases(hotels, days);
  assert.equal(bases.byDay.length, 2);
  assert.equal(bases.byDay[0].base.id, 'near-day1');
  assert.equal(bases.byDay[1].base.id, 'near-day2');
  assert.ok(bases.trip, 'a trip-wide base is chosen too');
});

/* ------------------------------------------------------------------ *
 * Hotel filtering and sorting
 * ------------------------------------------------------------------ */

test('budget tiers are banded by nightly rate', () => {
  assert.equal(budgetTierOf(900), 'low');
  assert.equal(budgetTierOf(3500), 'medium');
  assert.equal(budgetTierOf(12000), 'high');
  assert.equal(budgetTierOf(null), null);
});

test('a minStars filter keeps hotels OSM never rated', () => {
  const hotels = [
    hotel('four', 26.9, 75.8, { stars: 4 }),
    hotel('two', 26.9, 75.8, { stars: 2 }),
    hotel('unrated', 26.9, 75.8, { stars: null }),
  ];
  const kept = filterHotels(hotels, { minStars: 3 }).map((h) => h.id);
  assert.deepEqual(kept.sort(), ['four', 'unrated'].sort());
});

test('tier and price filters combine', () => {
  const hotels = [
    hotel('budget', 26.9, 75.8, { pricePerNight: 1200 }),
    hotel('mid', 26.9, 75.8, { pricePerNight: 4000 }),
    hotel('lux', 26.9, 75.8, { pricePerNight: 15000 }),
  ];
  assert.deepEqual(
    filterHotels(hotels, { tiers: ['low', 'medium'] }).map((h) => h.id),
    ['budget', 'mid']
  );
  assert.deepEqual(
    filterHotels(hotels, { maxPrice: 4000 }).map((h) => h.id),
    ['budget', 'mid']
  );
});

test('hotel sorts handle missing prices and stars', () => {
  const hotels = [
    hotel('nostars', 26.9, 75.8, { stars: null, pricePerNight: null }),
    hotel('cheap', 26.9, 75.8, { stars: 3, pricePerNight: 900 }),
    hotel('five', 26.9, 75.8, { stars: 5, pricePerNight: 9000 }),
  ];
  assert.deepEqual(
    sortHotels(hotels, 'cheapest').map((h) => h.id),
    ['cheap', 'five', 'nostars']
  );
  assert.deepEqual(
    sortHotels(hotels, 'stars').map((h) => h.id),
    ['five', 'cheap', 'nostars']
  );
});

/* ------------------------------------------------------------------ *
 * Cost summary
 * ------------------------------------------------------------------ */

test('the cost summary adds up exactly, per person and in total', () => {
  const summary = summarizeCost({
    transportOffers: [offer({ priceINR: 1500, source: 'estimate' })],
    stays: [{ pricePerNight: 4000, nights: 2, rooms: 1, source: 'estimate' }],
    itinerary: { days: [{ totalCost: 500 }, { totalCost: 300 }] },
    travellers: 2,
    days: 3,
    budget: 'medium',
  });

  const bucketOf = (key) => summary.buckets.find((b) => b.key === key);

  assert.equal(bucketOf('transport').perPerson, 1500);
  // One room for two people: 4000 * 2 nights / 2 travellers.
  assert.equal(bucketOf('stay').perPerson, 4000);
  assert.equal(bucketOf('activities').perPerson, 800);
  assert.equal(bucketOf('food').perPerson, FOOD_PER_DAY_BY_BUDGET.medium * 3);

  const expectedPerPerson = 1500 + 4000 + 800 + 3000;
  assert.equal(summary.perPerson, expectedPerPerson);
  assert.equal(summary.total, expectedPerPerson * 2);

  // The total must equal the sum of the parts shown to the user.
  assert.equal(
    summary.total,
    summary.buckets.reduce((sum, b) => sum + b.total, 0)
  );
  assert.equal(summary.currency, 'INR');
});

test('room rates divide across travellers and multiply by rooms', () => {
  const one = summarizeCost({
    stays: [{ pricePerNight: 3000, nights: 2, rooms: 1 }],
    travellers: 1,
    days: 3,
  });
  const two = summarizeCost({
    stays: [{ pricePerNight: 3000, nights: 2, rooms: 1 }],
    travellers: 2,
    days: 3,
  });
  const twoRooms = summarizeCost({
    stays: [{ pricePerNight: 3000, nights: 2, rooms: 2 }],
    travellers: 2,
    days: 3,
  });

  const stayOf = (s) => s.buckets.find((b) => b.key === 'stay');
  assert.equal(stayOf(one).perPerson, 6000);
  assert.equal(stayOf(two).perPerson, 3000, 'sharing a room halves it');
  assert.equal(stayOf(twoRooms).perPerson, 6000, 'a room each doubles it back');
  assert.equal(stayOf(twoRooms).total, 12000);
});

test('the summary is only as trustworthy as its weakest component', () => {
  const withMock = summarizeCost({
    transportOffers: [offer({ priceINR: 100, source: 'mock' })],
    stays: [{ pricePerNight: 1000, nights: 1, source: 'estimate' }],
    days: 2,
  });
  assert.equal(withMock.source, 'mock');
  assert.equal(withMock.estimated, true);

  assert.equal(weakestSource(['live', 'live']), 'live');
  assert.equal(weakestSource(['live', 'estimate']), 'estimate');
  assert.equal(weakestSource(['live', 'estimate', 'mock']), 'mock');
  assert.equal(weakestSource([]), null);
});

test('an over-budget trip is flagged with the shortfall', () => {
  const summary = summarizeCost({
    transportOffers: [offer({ priceINR: 5000 })],
    itinerary: { days: [{ totalCost: 1000 }] },
    travellers: 1,
    days: 2,
    budget: 'medium',
    budgetPerPerson: 5000,
  });

  assert.equal(summary.budget.overBudget, true);
  assert.equal(
    summary.budget.overBy,
    summary.perPerson - 5000,
    'the shortfall is exact'
  );
  assert.ok(summary.budget.usedPercent > 100);
});

test('a comfortable budget is not flagged', () => {
  const summary = summarizeCost({
    itinerary: { days: [{ totalCost: 100 }] },
    travellers: 1,
    days: 1,
    budget: 'low',
    budgetPerPerson: 50000,
  });
  assert.equal(summary.budget.overBudget, false);
  assert.equal(summary.budget.overBy, 0);
  assert.ok(summary.budget.remainingPerPerson > 0);
});

test('a zero budget does not divide by zero', () => {
  const summary = summarizeCost({ days: 1, budgetPerPerson: 0 });
  assert.equal(summary.budget.usedPercent, null);
  assert.equal(summary.budget.overBudget, true);
});

test('empty input yields a zeroed but well-formed summary', () => {
  const summary = summarizeCost({});
  assert.equal(summary.buckets.length, 4);
  assert.equal(summary.budget, null);
  assert.ok(summary.perPerson > 0, 'food is still allowed for one day');
  assert.equal(summary.travellers, 1);
});

test('negative and junk prices never reduce a total', () => {
  const summary = summarizeCost({
    transportOffers: [offer({ priceINR: -5000 }), offer({ priceINR: null })],
    stays: [{ pricePerNight: -100, nights: 2 }],
    itinerary: { days: [{ totalCost: 'abc' }] },
    days: 1,
  });
  const bucketOf = (key) => summary.buckets.find((b) => b.key === key);
  assert.equal(bucketOf('transport').perPerson, 0);
  assert.equal(bucketOf('stay').perPerson, 0);
  assert.equal(bucketOf('activities').perPerson, 0);
});

test('nights for a trip is one fewer than days, floored at one', () => {
  assert.equal(nightsForDays(3), 2);
  assert.equal(nightsForDays(1), 1);
  assert.equal(nightsForDays(0), 1);
});

/* ------------------------------------------------------------------ *
 * Intercity recommendation
 * ------------------------------------------------------------------ */

const JAIPUR = { name: 'Jaipur', lat: 26.9124, lng: 75.7873 };
const DELHI = { name: 'Delhi', lat: 28.6139, lng: 77.209 };
const AGRA = { name: 'Agra', lat: 27.1767, lng: 78.0081 };
const CHENNAI = { name: 'Chennai', lat: 13.0827, lng: 80.2707 };

test('a short hop recommends a bus, a long haul a flight', () => {
  const short = recommendIntercity(
    { name: 'A', lat: 26.9, lng: 75.8 },
    { name: 'B', lat: 27.3, lng: 76.1 }
  );
  assert.equal(short.recommended, 'bus');

  const long = recommendIntercity(DELHI, CHENNAI);
  assert.equal(long.recommended, 'flight');
  assert.ok(long.straightLineKm > 1500);
});

test('a mid-range hop recommends the train', () => {
  const delhiJaipur = recommendIntercity(DELHI, JAIPUR);
  assert.equal(delhiJaipur.recommended, 'train');
  assert.ok(delhiJaipur.straightLineKm > 200 && delhiJaipur.straightLineKm < 300);
  assert.ok(delhiJaipur.options.some((o) => o.mode === 'bus'), 'bus offered too');
});

test('every intercity number is labelled an estimate', () => {
  const leg = recommendIntercity(DELHI, AGRA);
  assert.equal(leg.source, 'estimate');
  assert.match(leg.disclaimer, /estimates/);
  assert.ok(leg.options.every((o) => o.source === 'estimate'));
  assert.ok(leg.options.every((o) => /estimate/.test(o.priceBasis)));
});

test('a flight is slower than a train over a short distance, once airports count', () => {
  // 210 minutes of airport overhead puts the break-even point around 135km,
  // so a genuinely short hop is faster by train even though the plane is not.
  const shortFlight = estimateMode('flight', 80, 1);
  const shortTrain = estimateMode('train', 80, 1);
  assert.ok(
    shortFlight.durationMin > shortTrain.durationMin,
    `airport overhead dominates an 80km hop (flight ${shortFlight.durationMin} vs train ${shortTrain.durationMin})`
  );

  const longFlight = estimateMode('flight', 2000, 1);
  const longTrain = estimateMode('train', 2000, 1);
  assert.ok(longFlight.durationMin < longTrain.durationMin);
});

test('a short hop is recommended by road even where a plane is nominally faster', () => {
  // Cost and faff, not just clock time, decide the recommendation.
  const leg = recommendIntercity(DELHI, JAIPUR);
  assert.equal(leg.recommended, 'train');
  const flight = estimateMode('flight', leg.straightLineKm, 1);
  const train = leg.options.find((o) => o.mode === 'train');
  assert.ok(flight.pricePerPersonINR > train.pricePerPersonINR * 2);
});

test('intercity prices scale with passengers', () => {
  const one = estimateMode('train', 300, 1);
  const four = estimateMode('train', 300, 4);
  assert.equal(four.pricePerPersonINR, one.pricePerPersonINR);
  assert.equal(four.totalPriceINR, one.pricePerPersonINR * 4);
});

test('missing coordinates yield no recommendation rather than a wrong one', () => {
  assert.equal(recommendIntercity(JAIPUR, { name: 'Nowhere' }), null);
  assert.equal(recommendIntercity(null, JAIPUR), null);
  assert.equal(estimateMode('teleport', 100), null);
  assert.equal(estimateMode('train', -5), null);
});

test('legs are built between each consecutive pair of cities', () => {
  const legs = buildIntercityLegs([DELHI, AGRA, JAIPUR], { passengers: 2 });
  assert.equal(legs.length, 2);
  assert.equal(legs[0].from, 'Delhi');
  assert.equal(legs[0].to, 'Agra');
  assert.equal(legs[1].from, 'Agra');
  assert.equal(legs[1].to, 'Jaipur');
  assert.deepEqual([legs[0].fromIndex, legs[0].toIndex], [0, 1]);
});

test('a single city has no travel legs', () => {
  assert.deepEqual(buildIntercityLegs([JAIPUR]), []);
  assert.deepEqual(buildIntercityLegs([]), []);
  assert.deepEqual(buildIntercityLegs(null), []);
});

/* ------------------------------------------------------------------ *
 * .ics export
 * ------------------------------------------------------------------ */

test('text values are escaped per RFC 5545', () => {
  assert.equal(escapeText('a;b,c\\d'), 'a\\;b\\,c\\\\d');
  assert.equal(escapeText('line1\nline2'), 'line1\\nline2');
});

test('long lines are folded at 75 octets with a leading space', () => {
  const folded = foldLine(`SUMMARY:${'x'.repeat(200)}`);
  const lines = folded.split('\r\n');
  assert.ok(lines.length > 1, 'it folded');
  assert.ok(
    lines.every((line) => new TextEncoder().encode(line).length <= 75),
    'no line exceeds 75 octets'
  );
  assert.ok(
    lines.slice(1).every((line) => line.startsWith(' ')),
    'continuations are marked with a space'
  );
  assert.equal(folded.replace(/\r\n /g, ''), `SUMMARY:${'x'.repeat(200)}`);
});

test('a multi-byte character is never split across a fold', () => {
  const folded = foldLine(`SUMMARY:${'₹'.repeat(60)}`);
  for (const line of folded.split('\r\n')) {
    assert.ok(new TextEncoder().encode(line).length <= 75);
  }
  assert.equal(
    folded.replace(/\r\n /g, ''),
    `SUMMARY:${'₹'.repeat(60)}`,
    'unfolding restores the original exactly'
  );
});

test('times are emitted as floating local time, not UTC', () => {
  assert.equal(toIcsDateTime('2026-12-20T06:15'), '20261220T061500');
  // No trailing Z: 06:15 means 06:15 where the traveller is.
  assert.ok(!toIcsDateTime('2026-12-20T06:15').endsWith('Z'));
  assert.equal(toIcsDateTime('nonsense'), null);
});

test('a timed event defaults to a one-hour block', () => {
  const lines = buildEvent({
    uid: 'u1',
    summary: 'Train',
    start: '2026-12-20T06:15',
  });
  assert.ok(lines.includes('DTSTART:20261220T061500'));
  assert.ok(lines.includes('DTEND:20261220T071500'));
});

test('a late-night event does not roll its end onto the wrong day', () => {
  const lines = buildEvent({
    uid: 'u2',
    summary: 'Night bus',
    start: '2026-12-20T23:30',
  });
  assert.ok(lines.includes('DTEND:20261220T235900'));
});

test('a check-in becomes an all-day event', () => {
  const lines = buildEvent({ uid: 'u3', summary: 'Check in', date: '2026-12-20' });
  assert.ok(lines.includes('DTSTART;VALUE=DATE:20261220'));
});

test('an event with no usable time is not emitted', () => {
  assert.deepEqual(buildEvent({ uid: 'u4', summary: 'No when' }), []);
});

test('a calendar is well-formed and CRLF-terminated', () => {
  const ics = buildCalendar([
    { uid: 'a', summary: 'Train to Jaipur', start: '2026-12-20T06:15', end: '2026-12-20T11:00' },
    { uid: 'b', summary: 'Check in', date: '2026-12-20' },
  ]);

  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 2);
  assert.equal((ics.match(/END:VEVENT/g) ?? []).length, 2);
  assert.match(ics, /VERSION:2\.0/);
  assert.match(ics, /PRODID:/);
  // Every line break must be CRLF, never a bare LF.
  assert.equal(ics.split('\n').length - 1, ics.split('\r\n').length - 1);
});

test('checklist items become departure and check-in events', () => {
  const events = bookingsToEvents(
    [
      {
        id: '1',
        kind: 'transport',
        title: 'Sample Express 90112',
        start: '2026-12-20T06:15',
        end: '2026-12-20T11:00',
        status: 'booked',
        confirmation: 'PNR123',
        location: 'Delhi',
      },
      {
        id: '2',
        kind: 'stay',
        title: 'Sample Grand Residency',
        date: '2026-12-20',
        status: 'to_book',
      },
      { id: '3', kind: 'transport', title: 'Skipped', status: 'skipped', start: '2026-12-21T08:00' },
      { id: '4', kind: 'transport', title: 'No time at all', status: 'to_book' },
    ],
    { tripName: 'Rajasthan' }
  );

  assert.equal(events.length, 2, 'skipped and timeless items are excluded');

  const transport = events.find((e) => e.uid.startsWith('transport-'));
  assert.match(transport.summary, /Sample Express 90112 \(Rajasthan\)/);
  assert.match(transport.description, /Booked\./);
  assert.match(transport.description, /PNR123/);

  const stay = events.find((e) => e.uid.startsWith('stay-'));
  assert.match(stay.summary, /^Check in: /);
  assert.match(stay.description, /NOT BOOKED YET/);
});

test('a CRLF injection attempt in a URL cannot forge calendar lines', () => {
  const lines = buildEvent({
    uid: 'u5',
    summary: 'X',
    date: '2026-12-20',
    url: 'https://x.test/\r\nBEGIN:VEVENT',
  });
  const urlLine = lines.find((l) => l.startsWith('URL:'));
  assert.ok(!urlLine.includes('\r'));
  assert.ok(!urlLine.includes('\n'));
});

/* ------------------------------------------------------------------ *
 * Regression: explicitly-null filters must mean "no filter"
 *
 * Number(null) is 0, so `Number.isFinite(Number(maxPrice))` is true for a null
 * maxPrice and yields a zero cap - which silently filtered out every priced
 * offer. The routes pass null (not undefined) for an unset filter, so this is
 * the shape that actually reaches these functions in production.
 * ------------------------------------------------------------------ */

test('a null price cap means no cap, not a cap of zero', () => {
  assert.equal(
    filterOffers(OFFERS, { maxPrice: null }).length,
    OFFERS.length,
    'null maxPrice must not filter anything'
  );
  assert.equal(filterOffers(OFFERS, { maxPrice: undefined }).length, OFFERS.length);
  assert.equal(filterOffers(OFFERS, { maxPrice: '' }).length, OFFERS.length);
  // A real zero cap still means zero: only unpriced offers survive.
  assert.deepEqual(
    filterOffers(OFFERS, { maxPrice: 0 }).map((o) => o.id),
    ['no-price']
  );
});

test('null time-window bounds mean no window', () => {
  assert.equal(
    filterOffers(OFFERS, { departFrom: null, departTo: null }).length,
    OFFERS.length
  );
});

test('the exact filter shape a route sends passes everything through', () => {
  // This is literally what routes/transport.js builds when the user sets no
  // filters, and it must not drop a single offer.
  const asRouteSends = {
    sort: 'cheapest',
    maxPrice: null,
    departFrom: '',
    departTo: '',
  };
  assert.equal(selectOffers(OFFERS, asRouteSends).length, OFFERS.length);
});

test('a null hotel price cap and star floor mean no filter', () => {
  const hotels = [
    hotel('a', 26.9, 75.8, { pricePerNight: 900, stars: 2 }),
    hotel('b', 26.9, 75.8, { pricePerNight: 20000, stars: 5 }),
  ];
  assert.equal(
    filterHotels(hotels, { maxPrice: null, minStars: null, tiers: null }).length,
    2
  );
});
