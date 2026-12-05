/**
 * Gemini response parsing.
 *
 * The model's JSON arrives wrapped in markdown fences, padded with prose, or
 * simply cut off when it hits the output-token ceiling. None of those should
 * cost the user a whole itinerary, so each one is handled and tested here.
 *
 * Pure string handling - no API key and no network needed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractJson,
  repairTruncatedJson,
  toPlaceArray,
  GeminiError,
} from '../services/gemini.js';

const PLACES = {
  places: [
    { name: 'Kinkaku-ji', lat: 35.0394, lng: 135.7292 },
    { name: 'Kiyomizu-dera', lat: 34.9949, lng: 135.785 },
  ],
};

/* ------------------------------------------------------------------ *
 * The happy path and the easy wrappers
 * ------------------------------------------------------------------ */

test('plain JSON parses', () => {
  assert.deepEqual(extractJson(JSON.stringify(PLACES)), PLACES);
});

test('a ```json fence is stripped', () => {
  const wrapped = '```json\n' + JSON.stringify(PLACES) + '\n```';
  assert.deepEqual(extractJson(wrapped), PLACES);
});

test('a bare ``` fence is stripped', () => {
  const wrapped = '```\n' + JSON.stringify(PLACES) + '\n```';
  assert.deepEqual(extractJson(wrapped), PLACES);
});

test('leading and trailing prose is discarded', () => {
  const chatty =
    'Sure! Here is your itinerary:\n' +
    JSON.stringify(PLACES) +
    '\nLet me know if you want changes.';
  assert.deepEqual(extractJson(chatty), PLACES);
});

test('a fence with prose around it still parses', () => {
  const messy =
    'Here you go:\n\n```json\n' + JSON.stringify(PLACES) + '\n```\n\nEnjoy!';
  assert.deepEqual(extractJson(messy), PLACES);
});

test('a bare array parses, and toPlaceArray accepts it', () => {
  const array = [{ name: 'A' }, { name: 'B' }];
  assert.deepEqual(extractJson(JSON.stringify(array)), array);
  assert.equal(toPlaceArray(array).length, 2);
});

/* ------------------------------------------------------------------ *
 * Truncation
 * ------------------------------------------------------------------ */

test('a response cut off mid-object keeps the complete entries', () => {
  // What maxOutputTokens actually produces: no closing brackets at all.
  const truncated =
    '{"places":[' +
    '{"name":"Kinkaku-ji","lat":35.0394,"lng":135.7292},' +
    '{"name":"Kiyomizu-dera","lat":34.9949,"lng":135.785},' +
    '{"name":"Fushimi In';

  const parsed = extractJson(truncated);
  assert.equal(parsed.places.length, 2, 'the two complete places survived');
  assert.equal(parsed.places[0].name, 'Kinkaku-ji');
  assert.equal(parsed.places[1].name, 'Kiyomizu-dera');
});

test('a truncated response inside an unclosed fence still parses', () => {
  const truncated =
    '```json\n{"places":[{"name":"A","lat":1,"lng":2},{"name":"B","lat';
  const parsed = extractJson(truncated);
  assert.equal(parsed.places.length, 1);
  assert.equal(parsed.places[0].name, 'A');
});

test('a truncated bare array keeps its complete elements', () => {
  const parsed = extractJson('[{"name":"A"},{"name":"B"},{"name":"C');
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed.map((p) => p.name), ['A', 'B']);
});

test('truncation inside a string value is handled', () => {
  // Cut in the middle of a quoted description, brackets unbalanced.
  const parsed = extractJson(
    '{"places":[{"name":"A","description":"complete"},' +
      '{"name":"B","description":"cut off here'
  );
  assert.equal(parsed.places.length, 1);
  assert.equal(parsed.places[0].name, 'A');
});

test('a brace inside a string does not confuse the repair', () => {
  const parsed = extractJson(
    '{"places":[{"name":"Odd {name} here","lat":1,"lng":2},{"name":"B'
  );
  assert.equal(parsed.places.length, 1);
  assert.equal(parsed.places[0].name, 'Odd {name} here');
});

test('an escaped quote inside a string does not confuse the repair', () => {
  const parsed = extractJson(
    '{"places":[{"name":"A \\"quoted\\" name","lat":1,"lng":2},{"name":"B'
  );
  assert.equal(parsed.places.length, 1);
  assert.equal(parsed.places[0].name, 'A "quoted" name');
});

test('repairTruncatedJson returns null when there is nothing complete yet', () => {
  assert.equal(repairTruncatedJson('{"places":[{"name":"Only one half'), null);
  assert.equal(repairTruncatedJson('{"pla'), null);
  assert.equal(repairTruncatedJson(''), null);
});

test('repairTruncatedJson leaves well-formed JSON alone', () => {
  // Nothing is open, so there is nothing to repair and it declines.
  assert.equal(repairTruncatedJson('{"a":1}'), null);
});

/* ------------------------------------------------------------------ *
 * Genuine failures must still fail
 * ------------------------------------------------------------------ */

test('an empty response is an error, not an empty itinerary', () => {
  assert.throws(() => extractJson(''), GeminiError);
  assert.throws(() => extractJson('   '), GeminiError);
  assert.throws(() => extractJson(null), GeminiError);
});

test('prose with no JSON at all is an error', () => {
  assert.throws(
    () => extractJson('I am sorry, I cannot help with that request.'),
    (err) => {
      assert.ok(err instanceof GeminiError);
      assert.match(err.message, /did not return valid JSON/);
      assert.ok(err.details.snippet.length > 0, 'the snippet aids debugging');
      return true;
    }
  );
});

test('a response with no usable places list is rejected by toPlaceArray', () => {
  assert.throws(() => toPlaceArray({ nope: true }), GeminiError);
  assert.throws(() => toPlaceArray(null), GeminiError);
});

test('toPlaceArray accepts the shapes the model actually uses', () => {
  assert.equal(toPlaceArray({ places: [1, 2] }).length, 2);
  assert.equal(toPlaceArray({ items: [1] }).length, 1);
  assert.equal(toPlaceArray([1, 2, 3]).length, 3);
});
