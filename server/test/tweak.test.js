/**
 * Tweak-by-text.
 *
 * The risk this feature carries is specific: a user types one sentence and
 * a language model gets to rearrange a plan they may have spent time on.
 * Everything below is about containing that.
 *
 *   - the model's output is a list of operations, validated against a fixed
 *     schema, and anything malformed is dropped rather than guessed at;
 *   - an operation naming a stop that does not exist is REPORTED, never
 *     fuzzily matched onto the nearest temple;
 *   - the model may not supply coordinates, so it cannot place a stop
 *     anywhere it likes;
 *   - the diff is computed from the resulting plan rather than from the
 *     operations, because what was asked for and what happened come apart.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseTweakResponse,
  applyOperations,
  diffItineraries,
  findStop,
  buildTweakPrompt,
  operationSchema,
} from '../services/tweak.js';

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

const place = (name, lat, lng, extra = {}) => ({
  name,
  category: 'Temple',
  lat,
  lng,
  durationMin: 60,
  priority: 3,
  estCost: 0,
  description: '',
  localName: '',
  ...extra,
});

const planDays = () => [
  {
    day: 1,
    places: [
      place('Kinkaku-ji', 35.0394, 135.7292, { localName: '金閣寺' }),
      place('Ryoan-ji', 35.0345, 135.7183),
    ],
  },
  {
    day: 2,
    places: [
      place('Fushimi Inari', 34.9671, 135.7727),
      place('Kiyomizu-dera', 34.9949, 135.785),
    ],
  },
];

/* ================================================================== *
 * Parsing what the model returned
 * ================================================================== */

test('a well-formed response parses', () => {
  const parsed = parseTweakResponse({
    summary: 'Removed one temple.',
    operations: [{ op: 'remove', name: 'Ryoan-ji' }],
  });

  assert.equal(parsed.operations.length, 1);
  assert.equal(parsed.summary, 'Removed one temple.');
});

test('malformed operations are dropped, good ones survive', () => {
  // A model that returns four good operations and one broken one should
  // apply the four rather than failing the whole request.
  const parsed = parseTweakResponse({
    operations: [
      { op: 'remove', name: 'Ryoan-ji' },
      { op: 'teleport', name: 'Kinkaku-ji' },
      { op: 'move', name: 'Fushimi Inari', toDay: 1 },
      { op: 'remove' },
      { op: 'duration', name: 'Kinkaku-ji', minutes: 90 },
    ],
  });

  assert.equal(parsed.operations.length, 3);
  assert.deepEqual(
    parsed.operations.map((o) => o.op),
    ['remove', 'move', 'duration']
  );
});

test('out-of-range values are rejected rather than clamped', () => {
  // Clamping would let "make it 9000 minutes" quietly become a full day.
  assert.equal(operationSchema.safeParse({ op: 'duration', name: 'x', minutes: 9000 }).success, false);
  assert.equal(operationSchema.safeParse({ op: 'duration', name: 'x', minutes: 1 }).success, false);
  assert.equal(operationSchema.safeParse({ op: 'move', name: 'x', toDay: 0 }).success, false);
  assert.equal(operationSchema.safeParse({ op: 'move', name: 'x', toDay: 999 }).success, false);
});

test('an add operation carrying coordinates has them discarded', () => {
  // The schema has no lat/lng, so a model that supplies them cannot place
  // a stop wherever it likes - the geocoder decides.
  const parsed = operationSchema.safeParse({
    op: 'add',
    name: 'Nishiki Market',
    toDay: 1,
    lat: 0,
    lng: 0,
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.lat, undefined);
  assert.equal(parsed.data.lng, undefined);
});

test('junk from the model yields no operations rather than throwing', () => {
  for (const junk of [null, undefined, {}, { operations: 'nope' }, []]) {
    assert.doesNotThrow(() => parseTweakResponse(junk));
    assert.deepEqual(parseTweakResponse(junk).operations, []);
  }
});

test('a refusal is carried through', () => {
  const parsed = parseTweakResponse({
    operations: [],
    refusal: 'That is not something I can change about this plan.',
  });
  assert.match(parsed.refusal, /cannot|not something/i);
});

test('the operation list is capped', () => {
  const many = Array.from({ length: 40 }, () => ({ op: 'remove', name: 'Ryoan-ji' }));
  assert.ok(parseTweakResponse({ operations: many }).operations.length <= 12);
});

/* ================================================================== *
 * Matching a stop
 * ================================================================== */

test('a stop is found by exact name', () => {
  const found = findStop(planDays(), 'Kiyomizu-dera');
  assert.equal(found.stop.name, 'Kiyomizu-dera');
  assert.equal(found.day.day, 2);
});

test('punctuation and case differences still match', () => {
  // Models write "Kinkakuji" for "Kinkaku-ji" constantly.
  assert.equal(findStop(planDays(), 'kinkakuji').stop.name, 'Kinkaku-ji');
  assert.equal(findStop(planDays(), 'KINKAKU JI').stop.name, 'Kinkaku-ji');
});

test('a stop that is not in the plan is not matched to the nearest thing', () => {
  // A near-miss that silently removes the wrong temple is far worse than
  // an operation reported as unapplied.
  assert.equal(findStop(planDays(), 'Ginkaku-ji'), null);
  assert.equal(findStop(planDays(), 'Tokyo Tower'), null);
  assert.equal(findStop(planDays(), ''), null);
});

/* ================================================================== *
 * Applying operations
 * ================================================================== */

test('remove takes the stop out', () => {
  const { days, applied } = applyOperations(planDays(), [
    { op: 'remove', name: 'Ryoan-ji' },
  ]);

  assert.equal(days[0].places.length, 1);
  assert.equal(applied.length, 1);
});

test('move relocates a stop to another day', () => {
  const { days, applied } = applyOperations(planDays(), [
    { op: 'move', name: 'Fushimi Inari', toDay: 1 },
  ]);

  assert.equal(days[0].places.length, 3);
  assert.equal(days[1].places.length, 1);
  assert.equal(applied.length, 1);
});

test('duration changes only the length', () => {
  const { days } = applyOperations(planDays(), [
    { op: 'duration', name: 'Kinkaku-ji', minutes: 120 },
  ]);

  const stop = days[0].places.find((p) => p.name === 'Kinkaku-ji');
  assert.equal(stop.durationMin, 120);
});

test('the original plan is never mutated', () => {
  // A partially-applied edit that then failed would otherwise leave the
  // caller's plan corrupted.
  const original = planDays();
  const before = JSON.stringify(original);

  applyOperations(original, [
    { op: 'remove', name: 'Ryoan-ji' },
    { op: 'duration', name: 'Kinkaku-ji', minutes: 180 },
  ]);

  assert.equal(JSON.stringify(original), before);
});

test('an operation naming an absent stop is skipped with a reason', () => {
  const { skipped, applied } = applyOperations(planDays(), [
    { op: 'remove', name: 'Ginkaku-ji' },
  ]);

  assert.equal(applied.length, 0);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0].reason, /not in this plan/i);
});

test('a move to a day that does not exist is skipped', () => {
  const { skipped } = applyOperations(planDays(), [
    { op: 'move', name: 'Kinkaku-ji', toDay: 9 },
  ]);
  assert.match(skipped[0].reason, /no day 9/i);
});

test('a move to the day it is already on is skipped', () => {
  const { skipped } = applyOperations(planDays(), [
    { op: 'move', name: 'Kinkaku-ji', toDay: 1 },
  ]);
  assert.match(skipped[0].reason, /already on day 1/i);
});

test('adds are held aside for verification, not inserted blindly', () => {
  const { days, additions } = applyOperations(planDays(), [
    { op: 'add', name: 'Nishiki Market', toDay: 1 },
  ]);

  // Not yet in the plan: it has no coordinates until the geocoder says so.
  assert.equal(days[0].places.length, 2);
  assert.equal(additions.length, 1);
  assert.equal(additions[0].dayIndex, 0);
});

test('several operations apply in order', () => {
  const { days, applied } = applyOperations(planDays(), [
    { op: 'remove', name: 'Ryoan-ji' },
    { op: 'move', name: 'Kiyomizu-dera', toDay: 1 },
    { op: 'duration', name: 'Kinkaku-ji', minutes: 45 },
  ]);

  assert.equal(applied.length, 3);
  assert.equal(days[0].places.length, 2);
  assert.equal(days[1].places.length, 1);
});

/* ================================================================== *
 * The diff
 * ================================================================== */

const scheduled = (days) => ({
  days: days.map((day, index) => ({
    day: index + 1,
    stops: day.map((s) => ({ type: 'stop', ...s })),
  })),
});

test('a removed stop shows as removed', () => {
  const before = scheduled([[{ name: 'A', startTime: '09:00', durationMin: 60 }, { name: 'B', startTime: '10:00', durationMin: 60 }]]);
  const after = scheduled([[{ name: 'A', startTime: '09:00', durationMin: 60 }]]);

  const diff = diffItineraries(before, after);

  assert.deepEqual(diff.removed.map((r) => r.name), ['B']);
  assert.equal(diff.empty, false);
});

test('a stop that changed day shows as moved, not as add plus remove', () => {
  const before = scheduled([[{ name: 'A', startTime: '09:00', durationMin: 60 }], []]);
  const after = scheduled([[], [{ name: 'A', startTime: '09:00', durationMin: 60 }]]);

  const diff = diffItineraries(before, after);

  assert.equal(diff.moved.length, 1);
  assert.deepEqual(diff.moved[0], { name: 'A', fromDay: 1, toDay: 2 });
  assert.equal(diff.added.length, 0);
  assert.equal(diff.removed.length, 0);
});

test('a stop that only shifted in time shows as retimed', () => {
  const before = scheduled([[{ name: 'A', startTime: '09:00', durationMin: 60 }]]);
  const after = scheduled([[{ name: 'A', startTime: '10:30', durationMin: 60 }]]);

  const diff = diffItineraries(before, after);

  assert.equal(diff.retimed.length, 1);
  assert.equal(diff.retimed[0].from, '09:00');
  assert.equal(diff.retimed[0].to, '10:30');
});

test('an unchanged plan reports empty rather than looking broken', () => {
  const plan = scheduled([[{ name: 'A', startTime: '09:00', durationMin: 60 }]]);
  const diff = diffItineraries(plan, plan);

  assert.equal(diff.empty, true);
});

test('lunch rows are not treated as stops in the diff', () => {
  const before = { days: [{ day: 1, stops: [{ type: 'lunch', name: 'Lunch' }] }] };
  const after = { days: [{ day: 1, stops: [] }] };

  assert.equal(diffItineraries(before, after).empty, true);
});

/* ================================================================== *
 * The prompt
 * ================================================================== */

test('the prompt forbids inventing coordinates, in those words', () => {
  const prompt = buildTweakPrompt({
    days: [{ day: 1, stops: [{ type: 'stop', name: 'Kinkaku-ji', durationMin: 60, startTime: '09:00', endTime: '10:00' }] }],
    instruction: 'add a market',
    destination: 'Kyoto',
  });

  assert.match(prompt, /do not invent coordinates/i);
  assert.match(prompt, /Kinkaku-ji/);
  assert.match(prompt, /add a market/);
});

test('the prompt lists the stop names the model must match against', () => {
  const prompt = buildTweakPrompt({
    days: [
      { day: 1, stops: [{ type: 'stop', name: 'Kinkaku-ji', localName: '金閣寺', durationMin: 60, startTime: '09:00', endTime: '10:00' }] },
    ],
    instruction: 'shorten it',
    destination: 'Kyoto',
  });

  assert.match(prompt, /金閣寺/);
  assert.match(prompt, /exactly/i);
});
