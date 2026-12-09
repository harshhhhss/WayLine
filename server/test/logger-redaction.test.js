/**
 * Log redaction.
 *
 * This file exists because a leaked credential in a log is one of the few
 * mistakes in this codebase that cannot be undone by a patch: once a key is
 * in a log aggregator it has to be rotated, and in a B2B deployment that
 * means a customer conversation.
 *
 * The cases below are not hypothetical shapes. They are the exact places a
 * key actually appears in this project: the Mapbox token in a geocoding URL,
 * the Gemini key in a generateContent URL, an Authorization header on a
 * provider call, and a config object logged whole while debugging.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { redact, redactString, REDACTED } from '../services/logger.js';

/* ------------------------------------------------------------------ *
 * By value shape - the pass that catches secrets inside URLs
 * ------------------------------------------------------------------ */

test('a Mapbox token in a query string is removed', () => {
  const url =
    'https://api.mapbox.com/search/geocode/v6/forward?q=Kyoto' +
    '&access_token=pk.eyJ1IjoiZXhhbXBsZSIsImEiOiJjbTEyMzQ1Njc4OTAifQ.abc123';

  const out = redactString(url);

  assert.ok(!out.includes('pk.eyJ1'), out);
  assert.ok(out.includes(`access_token=${REDACTED}`), out);
  // The rest of the URL must survive, or the log stops being useful.
  assert.ok(out.includes('q=Kyoto'), out);
});

test('a Google API key is removed wherever it appears', () => {
  const key = 'AIzaSyB1234567890abcdefghijklmnopqrstuvw';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/x:generateContent?key=${key}`;

  const out = redactString(url);

  assert.ok(!out.includes(key), out);
  assert.ok(out.includes('generateContent'), out);
});

test('a bare Google key in prose is still removed', () => {
  // The `key=` rule would not fire here; the shape rule must.
  const out = redactString('request failed using AIzaSyB1234567890abcdefghijklmnopqrstuvw oh dear');
  assert.ok(!out.includes('AIzaSy'), out);
  assert.ok(out.includes('request failed'), out);
});

test('an Authorization header value is removed but its scheme survives', () => {
  const out = redactString('Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def');
  assert.ok(!out.includes('eyJhbGciOi'), out);
  assert.ok(/Bearer \[redacted\]/.test(out), out);
});

test('a secret-free string is returned untouched', () => {
  const plain = 'planned Kyoto in 2318ms, 14 of 15 verified';
  assert.equal(redactString(plain), plain);
});

/* ------------------------------------------------------------------ *
 * By key name - the pass that catches a whole config object
 * ------------------------------------------------------------------ */

test('fields whose names look like credentials are replaced wholesale', () => {
  const out = redact({
    GEMINI_API_KEY: 'AIzaSyB1234567890abcdefghijklmnopqrstuvw',
    MAPBOX_TOKEN: 'pk.eyJ1IjoiZXhhbXBsZSJ9.abcdefghijklmnop',
    password: 'hunter2',
    authorization: 'Bearer abcdefghijklmnop',
    cookie: 'session=abc',
    sessionSecret: 'shhh',
    PORT: 5000,
  });

  assert.equal(out.GEMINI_API_KEY, REDACTED);
  assert.equal(out.MAPBOX_TOKEN, REDACTED);
  assert.equal(out.password, REDACTED);
  assert.equal(out.authorization, REDACTED);
  assert.equal(out.cookie, REDACTED);
  assert.equal(out.sessionSecret, REDACTED);
  // Non-secrets must survive, or redaction makes logs useless.
  assert.equal(out.PORT, 5000);
});

test('redaction reaches nested objects and arrays', () => {
  const out = redact({
    request: {
      headers: { authorization: 'Bearer abcdefghijklmnop' },
      urls: ['https://api.mapbox.com/x?access_token=pk.eyJ1IjoiYSJ9.abcdefghijklmnop'],
    },
  });

  assert.equal(out.request.headers.authorization, REDACTED);
  assert.ok(!JSON.stringify(out).includes('pk.eyJ1'), JSON.stringify(out));
});

test('an innocently-named field containing a URL is still scrubbed', () => {
  // The whole point of the second pass: `url` is not a secret-sounding name.
  const out = redact({
    url: 'https://api.mapbox.com/geocode?q=Kyoto&access_token=pk.eyJ1IjoiYSJ9.abcdefghijklmnop',
  });

  assert.ok(!out.url.includes('pk.eyJ1'), out.url);
  assert.ok(out.url.includes('q=Kyoto'), out.url);
});

/* ------------------------------------------------------------------ *
 * Robustness - a log call must never be what crashes the process
 * ------------------------------------------------------------------ */

test('a circular object does not throw', () => {
  const node = { name: 'a' };
  node.self = node;
  assert.doesNotThrow(() => redact(node));
  assert.equal(redact(node).self, '[circular]');
});

test('deep nesting is cut off rather than recursed forever', () => {
  let deep = { value: 'leaf' };
  for (let i = 0; i < 40; i += 1) deep = { next: deep };
  assert.doesNotThrow(() => redact(deep));
});

test('an Error is reduced to name, message and a short stack', () => {
  const error = new Error(
    'fetch failed for https://api.mapbox.com/x?access_token=pk.eyJ1IjoiYSJ9.abcdefghijklmnop'
  );
  const out = redact(error);

  assert.equal(out.name, 'Error');
  assert.ok(!out.message.includes('pk.eyJ1'), out.message);
  assert.ok(out.stack.split('\n').length <= 6);
});

test('primitives and null pass through', () => {
  assert.equal(redact(null), null);
  assert.equal(redact(42), 42);
  assert.equal(redact(true), true);
  assert.equal(redact(undefined), undefined);
});
