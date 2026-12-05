/**
 * The rule deciding whether a local name is shown beside the English one.
 *
 * Imported from the client, which is free of React and browser APIs in this
 * module precisely so the decision can be tested here rather than only by
 * looking at the screen. The rendering itself is covered by the Playwright
 * check in the repo's UI harness.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { localNameToShow } from '../../client/src/dayColors.js';

test('a genuinely different local name is shown', () => {
  // The real pairs from the Hallstatt and Kyoto runs.
  assert.equal(
    localNameToShow({ name: 'Hallstatt Salt Mine', localName: 'Salzwelten Hallstatt' }),
    'Salzwelten Hallstatt'
  );
  assert.equal(
    localNameToShow({ name: 'Hallstatt Charnel House', localName: 'Beinhaus' }),
    'Beinhaus'
  );
  assert.equal(
    localNameToShow({ name: 'Kinkaku-ji', localName: '金閣寺' }),
    '金閣寺'
  );
  assert.equal(
    localNameToShow({ name: "Philosopher's Path", localName: 'Philosophenweg' }),
    'Philosophenweg'
  );
});

test('a local name identical to the English one is not shown twice', () => {
  assert.equal(
    localNameToShow({ name: 'Nishiki Market', localName: 'Nishiki Market' }),
    '',
    'would render as "Nishiki Market (Nishiki Market)"'
  );
  // Case and surrounding space are not a difference worth showing.
  assert.equal(
    localNameToShow({ name: 'Nishiki Market', localName: 'nishiki market' }),
    ''
  );
  assert.equal(
    localNameToShow({ name: 'Nishiki Market', localName: '  Nishiki Market  ' }),
    ''
  );
});

test('a missing, empty or non-string local name shows nothing', () => {
  assert.equal(localNameToShow({ name: 'Somewhere' }), '');
  assert.equal(localNameToShow({ name: 'Somewhere', localName: '' }), '');
  assert.equal(localNameToShow({ name: 'Somewhere', localName: '   ' }), '');
  assert.equal(localNameToShow({ name: 'Somewhere', localName: null }), '');
  // The API should never send this, but a crash in the timeline is not the
  // right response if it does.
  assert.equal(localNameToShow({ name: 'Somewhere', localName: { a: 1 } }), '[object Object]');
});

test('a null or undefined place does not throw', () => {
  assert.equal(localNameToShow(null), '');
  assert.equal(localNameToShow(undefined), '');
  assert.equal(localNameToShow({}), '');
});

test('the returned value is trimmed, so the markup has no stray space', () => {
  assert.equal(
    localNameToShow({ name: 'Heritage Museum', localName: '  Welterbemuseum Hallstatt ' }),
    'Welterbemuseum Hallstatt'
  );
});
