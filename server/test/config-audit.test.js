/**
 * The production guard.
 *
 * This is the safety net that stops someone pointing a paying customer's
 * traffic at infrastructure that was donated for public use. Getting it
 * wrong in either direction is costly: too lax and a deployment quietly
 * breaches Nominatim's and OSM's usage policies, too strict and a legitimate
 * configuration cannot start.
 *
 * The subtle case, and the one worth reading: Wikimedia is public
 * infrastructure but must NOT block a launch, because CC0/CC BY/CC BY-SA all
 * permit commercial reuse and the product renders the required attribution.
 * Nominatim and OSM tiles must block, because no amount of good behaviour
 * makes their usage policies permit commercial traffic.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig, auditConfig, selectedAdapters } from '../config/index.js';
import {
  publicServicesIn,
  misconfiguredIn,
  describeAdapter,
  catalogueRows,
  TIER_PUBLIC,
  TIER_COMMERCIAL,
} from '../config/services.js';

/** A production environment that is otherwise valid. */
const PROD = {
  NODE_ENV: 'production',
  CORS_ORIGINS: 'https://app.example.com',
  LOG_FORMAT: 'json',
  WAYLINE_CONTACT: 'ops@example.com',
  MONGO_URI: 'mongodb://127.0.0.1:27017/wayline',
  GEMINI_API_KEY: 'placeholder-not-a-real-key',
  // Long enough to clear the minimum; see the AUTH_SECRET tests below.
  AUTH_SECRET: 'a-test-signing-secret-at-least-32-chars',
};

const audit = (env) => {
  const { config } = loadConfig(env);
  return auditConfig(config, env);
};

/* ------------------------------------------------------------------ *
 * The guard fires
 * ------------------------------------------------------------------ */

test('production on the default public geocoders refuses to start', () => {
  const { fatal } = audit(PROD);

  assert.ok(fatal.length > 0, 'expected at least one fatal finding');
  const text = fatal.join('\n');
  assert.match(text, /Nominatim/);
  assert.match(text, /donated/i);
  // The message has to tell the operator what to DO, not just that they
  // are wrong.
  assert.match(text, /ALLOW_PUBLIC_SERVICES_IN_PRODUCTION/);
});

test('production on OSM tiles refuses to start', () => {
  const { fatal } = audit({ ...PROD, GEOCODER_PROVIDERS: 'mapbox', MAPBOX_TOKEN: 'pk.x' });
  assert.match(fatal.join('\n'), /OpenStreetMap standard tiles/);
});

test('a missing AUTH_SECRET is fatal in production', () => {
  // A generated secret would differ between instances and change on every
  // restart, so every session would break on deploy - and a hard-coded
  // fallback would be shared by everyone who forgot to set it.
  const { fatal } = audit({ ...PROD, AUTH_SECRET: '' });
  assert.match(fatal.join('\n'), /AUTH_SECRET/);
});

test('a short AUTH_SECRET is fatal in production and a warning elsewhere', () => {
  const short = { ...PROD, AUTH_SECRET: 'too-short' };

  assert.match(audit(short).fatal.join('\n'), /AUTH_SECRET/);
  assert.match(
    audit({ NODE_ENV: 'development', AUTH_SECRET: 'too-short' }).warnings.join('\n'),
    /AUTH_SECRET/
  );
});

test('an empty CORS allow-list is fatal in production', () => {
  const { fatal } = audit({ ...PROD, CORS_ORIGINS: '' });
  assert.match(fatal.join('\n'), /CORS_ORIGINS/);
});

test('the mock suggestion model is fatal in production', () => {
  const { fatal } = audit({ ...PROD, LLM_PROVIDER: 'mock' });
  assert.match(fatal.join('\n'), /mock/);
});

test('a provider selected without its key is fatal in production', () => {
  // The dangerous case: a typo'd token silently demotes to the next
  // provider in the list, and the deployment looks healthy while in breach.
  const { fatal } = audit({
    ...PROD,
    GEOCODER_PROVIDERS: 'mapbox',
    TILE_PROVIDER: 'mapbox',
    MAPBOX_TOKEN: '',
  });
  assert.match(fatal.join('\n'), /MAPBOX_TOKEN/);
});

/* ------------------------------------------------------------------ *
 * The guard stays quiet when it should
 * ------------------------------------------------------------------ */

test('a fully commercial production configuration starts cleanly', () => {
  const { fatal } = audit({
    ...PROD,
    GEOCODER_PROVIDERS: 'mapbox',
    TILE_PROVIDER: 'mapbox',
    ROUTING_PROVIDER: 'mapbox',
    MAPBOX_TOKEN: 'pk.a-token',
  });

  assert.deepEqual(fatal, [], `unexpected fatal findings:\n${fatal.join('\n')}`);
});

test('Wikimedia alone never blocks a production launch', () => {
  // The licences permit commercial reuse and the product shows the credit,
  // so the obligation is attribution, not replacement.
  const { fatal } = audit({
    ...PROD,
    GEOCODER_PROVIDERS: 'mapbox',
    TILE_PROVIDER: 'mapbox',
    MAPBOX_TOKEN: 'pk.a-token',
    PHOTO_PROVIDER: 'wikimedia',
  });

  assert.deepEqual(fatal, []);
  assert.ok(!fatal.join('\n').includes('Wikimedia'));
});

test('development on public services is fine, with no fatal findings', () => {
  const { fatal } = audit({ NODE_ENV: 'development' });
  assert.deepEqual(fatal, []);
});

test('the explicit override allows public services in production', () => {
  const env = { ...PROD, ALLOW_PUBLIC_SERVICES_IN_PRODUCTION: 'true' };
  const { fatal, warnings } = audit(env);

  assert.deepEqual(fatal, [], fatal.join('\n'));
  // Allowed, but it must still be said out loud.
  assert.match(warnings.join('\n'), /ALLOW_PUBLIC_SERVICES_IN_PRODUCTION/);
});

/* ------------------------------------------------------------------ *
 * Warnings, which inform rather than block
 * ------------------------------------------------------------------ */

test('a missing contact address warns but never blocks', () => {
  const env = { ...PROD, WAYLINE_CONTACT: '' };
  const { warnings } = audit(env);
  assert.match(warnings.join('\n'), /WAYLINE_CONTACT/);
});

test('pretty logs in production warn but never block', () => {
  const { fatal, warnings } = audit({
    ...PROD,
    GEOCODER_PROVIDERS: 'mapbox',
    TILE_PROVIDER: 'mapbox',
    MAPBOX_TOKEN: 'pk.a-token',
    LOG_FORMAT: 'pretty',
  });

  assert.deepEqual(fatal, []);
  assert.match(warnings.join('\n'), /LOG_FORMAT/);
});

/* ------------------------------------------------------------------ *
 * Parsing
 * ------------------------------------------------------------------ */

test('an empty environment yields working defaults rather than throwing', () => {
  const { config, errors } = loadConfig({});

  assert.deepEqual(errors, []);
  assert.equal(config.NODE_ENV, 'development');
  assert.equal(config.PORT, 5000);
  assert.deepEqual(config.GEOCODER_PROVIDERS, ['photon', 'nominatim']);
  assert.equal(config.ROUTING_PROVIDER, 'none');
  assert.equal(config.LLM_PROVIDER, 'gemini');
});

test('comma lists are trimmed, lowercased and de-duplicated', () => {
  const { config } = loadConfig({
    GEOCODER_PROVIDERS: ' Photon , NOMINATIM ,photon,, ',
  });
  assert.deepEqual(config.GEOCODER_PROVIDERS, ['photon', 'nominatim']);
});

test('numbers are clamped rather than trusted', () => {
  assert.equal(loadConfig({ PORT: '99999999' }).config.PORT, 65535);
  assert.equal(loadConfig({ PORT: 'abc' }).config.PORT, 5000);
  assert.equal(loadConfig({ LLM_TIMEOUT_MS: '1' }).config.LLM_TIMEOUT_MS, 1000);
  assert.equal(loadConfig({ RATE_LIMIT_MAX: '-5' }).config.RATE_LIMIT_MAX, 1);
});

test('a blank secret is null, not an empty string', () => {
  // '' and undefined must behave identically; an empty string that reads as
  // "set" is how a provider gets selected with no credential.
  assert.equal(loadConfig({ MAPBOX_TOKEN: '   ' }).config.MAPBOX_TOKEN, null);
  assert.equal(loadConfig({}).config.MAPBOX_TOKEN, null);
});

test('an invalid enum falls back to defaults and is reported', () => {
  const { config, errors } = loadConfig({ ROUTING_PROVIDER: 'teleportation' });
  assert.ok(errors.length > 0);
  assert.equal(config.ROUTING_PROVIDER, 'none');
});

/* ------------------------------------------------------------------ *
 * The catalogue itself
 * ------------------------------------------------------------------ */

test('every catalogue entry can answer a buyer question', () => {
  for (const row of catalogueRows()) {
    assert.ok(row.label, `${row.capability}/${row.adapter} has no label`);
    assert.ok(row.licence, `${row.capability}/${row.adapter} has no licence`);
    assert.ok(row.limits, `${row.capability}/${row.adapter} has no limits`);
    assert.ok(
      ['public', 'commercial', 'byo', 'none'].includes(row.tier),
      `${row.capability}/${row.adapter} has tier "${row.tier}"`
    );
  }
});

test('every public service says what to replace it with', () => {
  for (const row of catalogueRows()) {
    if (row.tier !== TIER_PUBLIC) continue;
    assert.ok(
      row.replaceBefore,
      `${row.adapter} is public but does not say what a buyer must do`
    );
  }
});

test('every commercial adapter declares the keys it needs', () => {
  for (const row of catalogueRows()) {
    if (row.tier !== TIER_COMMERCIAL) continue;
    assert.ok(
      Array.isArray(row.envKeys) && row.envKeys.length,
      `${row.adapter} is commercial but declares no envKeys`
    );
  }
});

test('an unknown adapter is reported rather than ignored', () => {
  const problems = misconfiguredIn({ geocoding: ['notareal'] }, {});
  assert.equal(problems.length, 1);
  assert.match(problems[0].reason, /unknown adapter/);
});

test('describeAdapter returns null for something that does not exist', () => {
  assert.equal(describeAdapter('geocoding', 'nope'), null);
  assert.equal(describeAdapter('nope', 'nominatim'), null);
});

test('selectedAdapters covers every capability in the catalogue', () => {
  const { config } = loadConfig({});
  const selected = selectedAdapters(config);

  for (const capability of ['geocoding', 'routing', 'tiles', 'llm', 'photos']) {
    assert.ok(
      Array.isArray(selected[capability]) && selected[capability].length,
      `${capability} is not represented`
    );
  }
});

test('publicServicesIn finds the donated services and nothing else', () => {
  const offenders = publicServicesIn({
    geocoding: ['nominatim', 'mapbox'],
    tiles: ['mapbox'],
  });

  assert.equal(offenders.length, 1);
  assert.equal(offenders[0].adapter, 'nominatim');
});
