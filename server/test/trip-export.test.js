/**
 * Copy-as-text, the calendar builder, and rescheduling after an edit.
 *
 * client/src/tripExport.js is imported directly: it is free of React and of
 * any browser API precisely so it can be tested here rather than only by
 * clicking the button.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  tripToText,
  tripToCalendarItems,
  tripSlug,
} from '../../client/src/tripExport.js';

import { itineraryToEvents, buildCalendar } from '../services/ics.js';
import { scheduleDays, fitsInDay, DAY_END_MIN } from '../services/optimizer.js';
import { validateRescheduleRequest } from '../routes/reschedule.js';

/* ------------------------------------------------------------------ *
 * Fixture: a small two-day Kyoto trip
 * ------------------------------------------------------------------ */

const stop = (over = {}) => ({
  type: 'stop',
  order: 1,
  name: 'Kinkaku-ji',
  category: 'Temple',
  lat: 35.0395,
  lng: 135.7295,
  durationMin: 75,
  priority: 5,
  estCost: 500,
  description: 'Gold-leaf pavilion.',
  travelFromPrevMin: 0,
  startTime: '09:00',
  endTime: '10:15',
  startMin: 540,
  endMin: 615,
  servesLunch: false,
  geo: { status: 'confirmed', provider: 'photon', movedKm: 0.03, matchedName: 'Kinkaku-ji' },
  ...over,
});

const TRIP = {
  destination: 'Kyoto',
  days: 2,
  budget: 'medium',
  pace: 'balanced',
  travellers: 2,
  interests: ['Food', 'History'],
  startDate: '2026-12-20',
  endDate: '2026-12-21',
  summary: { totalStops: 3, totalCost: 1300, totalDistanceKm: 9.4, totalTravelMin: 47 },
  meta: {
    geocoding: {
      total: 4,
      confirmed: 2,
      corrected: 1,
      unconfirmed: 1,
      unchecked: 0,
      verified: 3,
    },
  },
  itinerary: {
    days: [
      {
        day: 1,
        city: 'Kyoto',
        date: '2026-12-20',
        endTime: '16:30',
        endMin: 990,
        totalTravelMin: 25,
        totalCost: 900,
        distanceKm: 5.9,
        lunch: { startTime: '12:30', endTime: '13:30' },
        stops: [
          stop(),
          {
            type: 'lunch',
            name: 'Lunch break',
            durationMin: 60,
            startTime: '12:30',
            endTime: '13:30',
          },
          stop({
            order: 2,
            name: 'Nijo Castle',
            category: 'History',
            startTime: '13:30',
            endTime: '15:00',
            startMin: 810,
            endMin: 900,
            travelFromPrevMin: 18,
            estCost: 800,
            geo: { status: 'corrected', provider: 'photon', movedKm: 24.65 },
          }),
        ],
      },
      {
        day: 2,
        city: 'Kyoto',
        date: '2026-12-21',
        endTime: '14:00',
        endMin: 840,
        totalTravelMin: 22,
        totalCost: 400,
        distanceKm: 3.5,
        lunch: { startTime: '12:00', endTime: '13:00', servedBy: 'Nishiki Market' },
        stops: [
          stop({
            order: 1,
            name: 'Nishiki Market',
            category: 'Food',
            startTime: '12:00',
            endTime: '13:30',
            startMin: 720,
            endMin: 810,
            servesLunch: true,
            estCost: 400,
            geo: { status: 'confirmed', provider: 'photon', movedKm: 0.06 },
          }),
        ],
      },
    ],
    unscheduled: [
      {
        type: 'stop',
        name: 'Zzzqqq Imaginary Temple',
        category: 'Temple',
        durationMin: 60,
        priority: 2,
        estCost: 0,
        reason: 'No day had enough remaining time',
        geo: { status: 'unconfirmed', provider: 'photon', movedKm: null },
      },
    ],
  },
};

/* ------------------------------------------------------------------ *
 * Copy as text
 * ------------------------------------------------------------------ */

test('the text export contains every day, stop and time', () => {
  const text = tripToText(TRIP);

  assert.match(text, /^Kyoto/);
  assert.match(text, /DAY 1 - Kyoto - Sun 20 Dec/);
  assert.match(text, /DAY 2 - Kyoto - Mon 21 Dec/);
  assert.match(text, /09:00-10:15\s+Kinkaku-ji/);
  assert.match(text, /12:30-13:30\s+Lunch break/);
  assert.match(text, /Nishiki Market/);
  assert.match(text, /Ends 16:30/);
});

test('the text export flags unverified places rather than hiding them', () => {
  const text = tripToText(TRIP);
  assert.match(text, /Kinkaku-ji \[verified\]/);
  assert.match(text, /Nijo Castle \[verified, location corrected\]/);
  assert.match(text, /Zzzqqq Imaginary Temple \[NOT VERIFIED\]/);
});

test('the text export states the verification tally', () => {
  const text = tripToText(TRIP);
  assert.match(text, /Places verified: 3\/4/);
  assert.match(text, /2 confirmed, 1 corrected, 1 unconfirmed, 0 not checked/);
});

test('the text export lists what did not fit, with the reason', () => {
  const text = tripToText(TRIP);
  assert.match(text, /DID NOT FIT/);
  assert.match(text, /No day had enough remaining time/);
});

test('a food stop standing in for lunch is noted', () => {
  assert.match(tripToText(TRIP), /includes lunch/);
});

test('the text export carries a disclaimer and no markdown noise', () => {
  const text = tripToText(TRIP);
  assert.match(text, /estimates/i);
  assert.ok(!text.includes('**'), 'no markdown bold');
  assert.ok(!text.includes('|---'), 'no markdown tables');
});

test('the text export survives a trip with no dates or metadata', () => {
  const bare = {
    destination: 'Somewhere',
    days: 1,
    itinerary: { days: [{ day: 1, stops: [], endTime: '09:00', distanceKm: 0, totalCost: 0, totalTravelMin: 0 }], unscheduled: [] },
  };
  const text = tripToText(bare);
  assert.match(text, /Somewhere/);
  assert.match(text, /nothing scheduled/);
  assert.ok(!text.includes('undefined'), 'no undefined leaked into the output');
  assert.ok(!text.includes('NaN'), 'no NaN leaked into the output');
});

test('the text export of a null trip is empty, not a crash', () => {
  assert.equal(tripToText(null), '');
});

/* ------------------------------------------------------------------ *
 * Add to calendar
 * ------------------------------------------------------------------ */

test('calendar items are built from the itinerary with real dates', () => {
  const items = tripToCalendarItems(TRIP);

  assert.equal(items.length, 3, 'three stops, lunch excluded');
  assert.equal(items[0].start, '2026-12-20T09:00');
  assert.equal(items[0].end, '2026-12-20T10:15');
  assert.equal(items[0].title, 'Kinkaku-ji');
  assert.equal(items[0].kind, 'activity');
  assert.match(items[0].location, /Kyoto/);

  const dayTwo = items.find((i) => i.start.startsWith('2026-12-21'));
  assert.ok(dayTwo, 'day two is on its own date');
});

test('a trip with no start date yields no calendar items', () => {
  // This is why the UI disables the button: without a date there is no event.
  const undated = { ...TRIP, startDate: null };
  assert.deepEqual(tripToCalendarItems(undated), []);
  assert.deepEqual(tripToCalendarItems(null), []);
});

test('calendar notes warn about an unverified or corrected place', () => {
  const items = tripToCalendarItems(TRIP);
  const corrected = items.find((i) => i.title === 'Nijo Castle');
  assert.match(corrected.notes, /corrected by 24\.65 km/);
});

test('calendar items become a valid .ics without the bookings wording', () => {
  const events = itineraryToEvents(tripToCalendarItems(TRIP), {
    tripName: 'Kyoto',
  });
  const ics = buildCalendar(events, { name: 'Kyoto' });

  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 3);
  assert.match(ics, /DTSTART:20261220T090000/);
  assert.ok(
    !ics.includes('NOT BOOKED YET'),
    'sightseeing stops are not described as unbooked'
  );
  assert.ok(!ics.includes('Confirmation:'), 'no booking reference wording');
  // Every line must be CRLF-terminated.
  assert.equal(ics.split('\n').length - 1, ics.split('\r\n').length - 1);
});

test('the download slug is filename-safe', () => {
  assert.equal(tripSlug({ destination: 'Delhi → Jaipur' }), 'delhi-jaipur');
  assert.equal(tripSlug({ destination: '  ' }), 'trip');
  assert.equal(tripSlug(null), 'trip');
});

/* ------------------------------------------------------------------ *
 * Rescheduling after an edit
 * ------------------------------------------------------------------ */

const editPlace = (over = {}) => ({
  name: 'Place',
  category: 'History',
  lat: 35.01,
  lng: 135.77,
  durationMin: 90,
  priority: 3,
  estCost: 100,
  description: '',
  ...over,
});

test('removing a stop re-times the rest of the day', () => {
  const before = scheduleDays([
    [
      editPlace({ name: 'A', durationMin: 120 }),
      editPlace({ name: 'B', lat: 35.02, durationMin: 120 }),
      editPlace({ name: 'C', lat: 35.03, durationMin: 120 }),
    ],
  ]);
  const after = scheduleDays([
    [
      editPlace({ name: 'A', durationMin: 120 }),
      editPlace({ name: 'C', lat: 35.03, durationMin: 120 }),
    ],
  ]);

  assert.ok(
    after.days[0].endMin < before.days[0].endMin,
    'the day finishes earlier once a stop is gone'
  );
  // No gap is left behind: the timeline is continuous.
  const stops = after.days[0].stops.filter((s) => s.type === 'stop');
  assert.equal(stops[0].startTime, '09:00');
  for (let i = 1; i < stops.length; i += 1) {
    const gap = stops[i].startMin - stops[i - 1].endMin;
    assert.equal(
      gap,
      stops[i].travelFromPrevMin,
      'the only gap between stops is the travel time'
    );
  }
});

test('adding a place back into a day re-times it and respects 19:00', () => {
  const places = Array.from({ length: 5 }, (_unused, i) =>
    editPlace({ name: `P${i}`, lat: 35.01 + i * 0.004, durationMin: 90 })
  );
  const { days } = scheduleDays([places]);

  assert.equal(days[0].stops.filter((s) => s.type === 'stop').length, 5);
  assert.ok(days[0].endMin <= DAY_END_MIN, `ended ${days[0].endTime}`);
});

test('fitsInDay refuses a place that would overrun the day', () => {
  // Four 100-minute stops plus travel is roughly 420 of the 540-minute budget,
  // so a half-hour stop still fits and a four-hour one cannot.
  const day = Array.from({ length: 4 }, (_unused, i) =>
    editPlace({ name: `P${i}`, lat: 35.01 + i * 0.002, durationMin: 100 })
  );

  assert.equal(fitsInDay(day, editPlace({ name: 'Tiny', durationMin: 30 })), true);
  assert.equal(fitsInDay(day, editPlace({ name: 'Huge', durationMin: 240 })), false);

  // And a day already at capacity takes nothing more.
  const packed = Array.from({ length: 5 }, (_unused, i) =>
    editPlace({ name: `Q${i}`, lat: 35.01 + i * 0.002, durationMin: 100 })
  );
  assert.equal(fitsInDay(packed, editPlace({ name: 'Tiny', durationMin: 30 })), false);
});

test('rescheduling preserves each place verification', () => {
  const geo = { status: 'corrected', provider: 'photon', movedKm: 24.65 };
  const { days } = scheduleDays([[editPlace({ name: 'Verified', geo })]]);
  assert.deepEqual(days[0].stops[0].geo, geo);
});

test('the reschedule request validator coerces and rejects properly', () => {
  const { errors, value } = validateRescheduleRequest({
    days: [
      {
        city: 'Kyoto',
        date: '2026-12-20',
        places: [
          { name: 'Good', lat: 35.01, lng: 135.77, durationMin: 90 },
          { name: 'No coords' },
          { name: '', lat: 1, lng: 1 },
          null,
          'nonsense',
        ],
      },
    ],
  });

  assert.deepEqual(errors, []);
  assert.equal(value.days[0].places.length, 1, 'only the usable place survives');
  assert.equal(value.days[0].city, 'Kyoto');
});

test('the reschedule validator clamps absurd durations', () => {
  const { value } = validateRescheduleRequest({
    days: [{ places: [{ name: 'X', lat: 1, lng: 1, durationMin: 99999 }] }],
  });
  assert.ok(value.days[0].places[0].durationMin <= 600);
});

test('the reschedule validator rejects a malformed body', () => {
  assert.ok(validateRescheduleRequest({}).errors.length);
  assert.ok(validateRescheduleRequest({ days: [] }).errors.length);
  assert.ok(validateRescheduleRequest({ days: 'nope' }).errors.length);
  assert.ok(
    validateRescheduleRequest({ days: [{ places: 'nope' }] }).errors.length
  );
});

test('an out-of-range coordinate is dropped rather than scheduled', () => {
  const { value } = validateRescheduleRequest({
    days: [{ places: [{ name: 'Bad', lat: 999, lng: 135 }] }],
  });
  assert.equal(value.days[0].places.length, 0);
});
