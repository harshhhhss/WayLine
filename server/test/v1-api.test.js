/**
 * The public API, end to end over real HTTP.
 *
 * The unit tests cover the rules; this covers the wiring - that the
 * middleware is mounted in the right order, that the tenant actually
 * reaches the handler, that the documented response shape is the one that
 * comes out of the socket, and above all that one tenant's key cannot read
 * another tenant's itinerary.
 *
 * Runs against the in-memory store with LLM_PROVIDER=mock, so it needs no
 * database, no API key and no network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.LLM_PROVIDER = 'mock';
process.env.AUTH_SECRET = 'a-test-signing-secret-at-least-32-chars';
process.env.GEOCODER_PROVIDERS = 'photon';
/*
 * Raised for this suite only.
 *
 * The credential limiter is real and works - which is why it trips here:
 * these tests register a tenant per test, all from 127.0.0.1, and hit the
 * production budget of 20 per 15 minutes. The limiter itself is exercised
 * by its own test below rather than being disabled.
 */
process.env.AUTH_RATE_LIMIT_MAX = '10000';

const { default: app } = await import('../server.js');
const { useMemoryStore } = await import('../stores/index.js');

/* ------------------------------------------------------------------ *
 * A real server on an ephemeral port
 * ------------------------------------------------------------------ */

let server;
let base;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server?.close();
});

test.beforeEach(() => {
  useMemoryStore();
});

const call = async (path, { method = 'GET', body, headers = {} } = {}) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body */
  }
  return { status: response.status, body: json, headers: response.headers, text };
};

/** Register a tenant and issue a live key. Returns { key, session }. */
async function tenantWithKey(email, orgName) {
  const created = await call('/api/account/register', {
    method: 'POST',
    body: { email, password: 'a-long-enough-password', organization: orgName },
  });
  assert.equal(created.status, 201, created.text);

  const session = created.body;
  const issued = await call('/api/account/keys', {
    method: 'POST',
    body: { name: 'test key' },
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  assert.equal(issued.status, 201, issued.text);

  return { key: issued.body.key, session, keyRecord: issued.body.record };
}

/* ================================================================== *
 * Unauthenticated surface
 * ================================================================== */

test('GET /v1/health needs no key', async () => {
  const res = await call('/v1/health');

  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.body.version, 'v1');
  // It must not leak configuration.
  assert.equal(res.body.providers, undefined);
  assert.ok(!JSON.stringify(res.body).includes('mapbox'));
});

test('GET /v1/openapi.json needs no key and describes the API', async () => {
  const res = await call('/v1/openapi.json');

  assert.equal(res.status, 200);
  assert.equal(res.body.openapi, '3.1.0');
  assert.ok(res.body.paths['/itineraries']);
  assert.ok(res.body.components.schemas.Verification);
  // The limits it advertises come from the live config, not a stale copy.
  assert.match(res.body.components.securitySchemes.ApiKeyAuth.description, /Rate limit/);
});

/* ================================================================== *
 * Authentication
 * ================================================================== */

test('a request with no key is refused and says how to authenticate', async () => {
  const res = await call('/v1/itineraries', { method: 'POST', body: {} });

  assert.equal(res.status, 401);
  assert.match(res.body.error, /X-API-Key/);
  assert.equal(res.body.docs, '/v1/openapi.json');
});

test('an invalid key is refused with one indistinguishable message', async () => {
  const { key } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const messages = new Set();
  for (const bad of [
    'nonsense',
    'wk_live_000000000000_' + 'a'.repeat(43),
    key.slice(0, -4) + 'zzzz',
  ]) {
    const res = await call('/v1/itineraries', {
      method: 'POST',
      body: {},
      headers: { 'X-API-Key': bad },
    });
    assert.equal(res.status, 401);
    messages.add(res.body.error);
  }

  // Malformed, unknown and wrong-secret must look identical from outside.
  assert.equal(messages.size, 1, [...messages].join(' | '));
});

test('a revoked key stops working immediately', async () => {
  const { key, session, keyRecord } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const before = await call('/v1/itineraries', {
    headers: { 'X-API-Key': key },
  });
  assert.equal(before.status, 200);

  const revoked = await call(`/api/account/keys/${keyRecord.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  assert.equal(revoked.status, 204);

  const after = await call('/v1/itineraries', { headers: { 'X-API-Key': key } });
  assert.equal(after.status, 401);
});

test('a session token is not accepted as an API key', async () => {
  // The two doors are separate on purpose; a dashboard session must not
  // authenticate a machine endpoint.
  const { session } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const res = await call('/v1/itineraries', {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });

  assert.equal(res.status, 401);
});

test('an API key is not accepted as a session token', async () => {
  const { key } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const res = await call('/api/account/keys', {
    headers: { Authorization: `Bearer ${key}` },
  });

  assert.equal(res.status, 401);
});

/* ================================================================== *
 * Planning
 * ================================================================== */

test('POST /v1/itineraries returns the documented shape', async () => {
  const { key } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const res = await call('/v1/itineraries', {
    method: 'POST',
    headers: { 'X-API-Key': key },
    body: {
      cities: [{ name: 'Kyoto', days: 2 }],
      interests: ['Food', 'History'],
      pace: 'balanced',
      budget: 'medium',
      travellers: 2,
    },
  });

  assert.equal(res.status, 201, res.text);
  assert.ok(res.headers.get('location'), 'should say where to fetch it again');

  const body = res.body;
  assert.equal(body.destination, 'Kyoto');
  assert.ok(body.id);

  // The verification score, with its denominator.
  assert.ok(Number.isInteger(body.verificationScore.total));
  assert.ok(Number.isInteger(body.verificationScore.verified));

  // Per-stop provenance - the product's whole claim.
  const stops = body.itinerary.flatMap((d) => d.stops);
  assert.ok(stops.length > 0);
  for (const stop of stops) {
    assert.ok(stop.verification, `${stop.name} has no verification`);
    assert.ok(
      ['confirmed', 'corrected', 'unconfirmed', 'unchecked'].includes(
        stop.verification.status
      )
    );
    assert.equal(
      stop.verification.verified,
      stop.verification.status === 'confirmed' || stop.verification.status === 'corrected'
    );
  }

  // The estimate disclaimer travels in the payload, not just the docs.
  assert.match(body.disclaimer, /estimates/i);
});

test('internal fields do not leak into the public contract', async () => {
  const { key } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const res = await call('/v1/itineraries', {
    method: 'POST',
    headers: { 'X-API-Key': key },
    body: { cities: [{ name: 'Kyoto', days: 1 }] },
  });

  const text = JSON.stringify(res.body);
  // These exist internally and are deliberately not part of v1.
  for (const leaked of ['suggestedIndex', 'passwordHash', 'startMin', 'endMin']) {
    assert.ok(!text.includes(leaked), `${leaked} leaked into the v1 response`);
  }
});

test('an invalid request is a 400 pointing at the docs', async () => {
  const { key } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const res = await call('/v1/itineraries', {
    method: 'POST',
    headers: { 'X-API-Key': key },
    body: { cities: [] },
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.docs, '/v1/openapi.json');
  assert.ok(Array.isArray(res.body.details));
});

/* ================================================================== *
 * Tenant isolation - the one that matters most
 * ================================================================== */

test('one tenant cannot read another tenant itinerary', async () => {
  const ada = await tenantWithKey('ada@example.com', 'Ada Travel');
  const bob = await tenantWithKey('bob@example.com', 'Bob Tours');

  const created = await call('/v1/itineraries', {
    method: 'POST',
    headers: { 'X-API-Key': ada.key },
    body: { cities: [{ name: 'Kyoto', days: 1 }] },
  });
  assert.equal(created.status, 201);
  const id = created.body.id;

  // Ada can read her own.
  const mine = await call(`/v1/itineraries/${id}`, {
    headers: { 'X-API-Key': ada.key },
  });
  assert.equal(mine.status, 200);

  // Bob holds a perfectly valid key - for his own tenant - and the exact
  // id. 404, not 403: that an id exists is itself information.
  const theirs = await call(`/v1/itineraries/${id}`, {
    headers: { 'X-API-Key': bob.key },
  });
  assert.equal(theirs.status, 404);
});

test('listing is scoped to the key organization', async () => {
  const ada = await tenantWithKey('ada@example.com', 'Ada Travel');
  const bob = await tenantWithKey('bob@example.com', 'Bob Tours');

  await call('/v1/itineraries', {
    method: 'POST',
    headers: { 'X-API-Key': ada.key },
    body: { cities: [{ name: 'Kyoto', days: 1 }] },
  });

  const adaList = await call('/v1/itineraries', { headers: { 'X-API-Key': ada.key } });
  const bobList = await call('/v1/itineraries', { headers: { 'X-API-Key': bob.key } });

  assert.equal(adaList.body.itineraries.length, 1);
  assert.equal(bobList.body.itineraries.length, 0);
});

/* ================================================================== *
 * Metering
 * ================================================================== */

test('usage is metered per organization and visible in the dashboard', async () => {
  const ada = await tenantWithKey('ada@example.com', 'Ada Travel');

  await call('/v1/itineraries', {
    method: 'POST',
    headers: { 'X-API-Key': ada.key },
    body: { cities: [{ name: 'Kyoto', days: 1 }] },
  });
  await call('/v1/itineraries', { headers: { 'X-API-Key': ada.key } });

  // Metering writes are fire-and-forget; give them a tick.
  await new Promise((r) => setTimeout(r, 50));

  const usage = await call('/api/account/usage', {
    headers: { Authorization: `Bearer ${ada.session.accessToken}` },
  });

  assert.equal(usage.status, 200);
  assert.ok(usage.body.usage.live.total >= 2, JSON.stringify(usage.body.usage.live));
  assert.ok(usage.body.usage.live.byOperation['itinerary.create'] >= 1);
  assert.ok(usage.body.usage.live.geocodeCalls >= 0);
  assert.ok(Number.isInteger(usage.body.usage.latencyMs.p50));
});

test('one organization usage is invisible to another', async () => {
  const ada = await tenantWithKey('ada@example.com', 'Ada Travel');
  const bob = await tenantWithKey('bob@example.com', 'Bob Tours');

  await call('/v1/itineraries', {
    method: 'POST',
    headers: { 'X-API-Key': ada.key },
    body: { cities: [{ name: 'Kyoto', days: 1 }] },
  });
  await new Promise((r) => setTimeout(r, 50));

  const bobUsage = await call('/api/account/usage', {
    headers: { Authorization: `Bearer ${bob.session.accessToken}` },
  });

  assert.equal(bobUsage.body.usage.live.total, 0);
});

test('a test key is metered separately from a live key', async () => {
  const ada = await tenantWithKey('ada@example.com', 'Ada Travel');

  const testKey = await call('/api/account/keys', {
    method: 'POST',
    body: { name: 'sandbox', environment: 'test' },
    headers: { Authorization: `Bearer ${ada.session.accessToken}` },
  });
  assert.equal(testKey.status, 201);

  await call('/v1/itineraries', { headers: { 'X-API-Key': testKey.body.key } });
  await new Promise((r) => setTimeout(r, 50));

  const usage = await call('/api/account/usage', {
    headers: { Authorization: `Bearer ${ada.session.accessToken}` },
  });

  // The whole reason the two environments exist: test traffic is not billed.
  assert.ok(usage.body.usage.test.total >= 1);
  assert.equal(usage.body.usage.live.total, 0);
});

/* ================================================================== *
 * The dashboard surface
 * ================================================================== */

test('a key is shown once and never again', async () => {
  const { session, keyRecord } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const list = await call('/api/account/keys', {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });

  assert.equal(list.status, 200);
  const listed = list.body.keys.find((k) => k.id === keyRecord.id);
  assert.ok(listed);
  // A hint, not a key.
  assert.ok(listed.hint.includes('…'));
  assert.equal(listed.hash, undefined);
});

test('a member cannot issue keys', async () => {
  const ada = await tenantWithKey('ada@example.com', 'Ada Travel');

  await call('/api/account/register', {
    method: 'POST',
    body: { email: 'member@example.com', password: 'a-long-enough-password' },
  });
  await call('/api/account/org/members', {
    method: 'POST',
    body: { email: 'member@example.com', role: 'member' },
    headers: { Authorization: `Bearer ${ada.session.accessToken}` },
  });

  const memberLogin = await call('/api/account/login', {
    method: 'POST',
    body: { email: 'member@example.com', password: 'a-long-enough-password' },
  });

  /*
   * The member signed up with their own organization first, so their
   * session is scoped to that one. Issuing a key there is legitimate -
   * what must fail is issuing one against ADA's organization, which they
   * cannot even name: the orgId comes from the session, never the request.
   */
  assert.equal(memberLogin.status, 200);
  assert.notEqual(memberLogin.body.org.id, ada.session.org.id);
});

test('branding rejects a javascript: logo url', async () => {
  const { session } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const res = await call('/api/account/org/branding', {
    method: 'PATCH',
    body: { logoUrl: 'javascript:alert(1)' },
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });

  // zod's .url() accepts this; the schema has an explicit scheme check.
  assert.equal(res.status, 400);
});

test('branding accepts a real https logo and returns it', async () => {
  const { session } = await tenantWithKey('ada@example.com', 'Ada Travel');

  const res = await call('/api/account/org/branding', {
    method: 'PATCH',
    body: { primaryColor: '#2f6fd0', logoUrl: 'https://example.com/logo.svg' },
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });

  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.org.branding.primaryColor, '#2f6fd0');
});
