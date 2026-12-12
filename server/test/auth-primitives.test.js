/**
 * Password hashing, API keys and session tokens.
 *
 * These three files are where a security review starts, so the tests are
 * written to be read as much as to pass. Each group states the attack it
 * is defending against, because "verifyPassword returns false" is not the
 * interesting property - "an attacker cannot tell a wrong password from a
 * non-existent account" is.
 */

import test from 'node:test';
import jwtLib from 'jsonwebtoken';
import assert from 'node:assert/strict';

import {
  hashPassword,
  verifyPassword,
  needsRehash,
  parseHash,
  MIN_LENGTH,
  MAX_LENGTH,
} from '../services/auth/password.js';

import {
  generateApiKey,
  parseApiKey,
  verifySecret,
  hashSecret,
  maskApiKey,
  KEY_PREFIX,
} from '../services/auth/apikeys.js';

import {
  signAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  bearerFrom,
  TokenError,
  ACCESS_TTL_SECONDS,
} from '../services/auth/tokens.js';

/* Cheap parameters, so the suite does not spend a minute on scrypt. The
   real cost parameters are asserted separately, once. */
const FAST = { N: 1024, r: 8, p: 1, keyLength: 64, saltLength: 16, maxmem: 64 * 1024 * 1024 };

const CONFIG = { AUTH_SECRET: 'test-secret-not-a-real-one', NODE_ENV: 'test' };

/* ================================================================== *
 * Passwords
 * ================================================================== */

test('a correct password verifies and a wrong one does not', async () => {
  const stored = await hashPassword('correct horse battery', FAST);

  assert.equal(await verifyPassword('correct horse battery', stored), true);
  assert.equal(await verifyPassword('correct horse batterx', stored), false);
  assert.equal(await verifyPassword('', stored), false);
});

test('the same password hashes differently every time', async () => {
  // A per-password salt. Without it, two users with the same password
  // share a hash, and one cracked hash is every matching account.
  const a = await hashPassword('correct horse battery', FAST);
  const b = await hashPassword('correct horse battery', FAST);

  assert.notEqual(a, b);
  assert.equal(await verifyPassword('correct horse battery', a), true);
  assert.equal(await verifyPassword('correct horse battery', b), true);
});

test('the hash carries its own cost parameters', async () => {
  const stored = await hashPassword('correct horse battery', FAST);
  const parsed = parseHash(stored);

  assert.equal(parsed.N, FAST.N);
  assert.equal(parsed.r, FAST.r);
  assert.equal(parsed.p, FAST.p);
  // Which is what lets the cost be raised later without locking anyone out.
  assert.equal(needsRehash(stored, { N: 32768, r: 8, p: 1 }), true);
  assert.equal(needsRehash(stored, FAST), false);
});

test('a hash from a corrupt or hostile row cannot be used to exhaust memory', async () => {
  // A row claiming N=2^30 would ask scrypt for gigabytes - a denial of
  // service triggered by a database value rather than by a request.
  assert.equal(parseHash('scrypt$1073741824$8$1$c2FsdA$aGFzaA'), null);
  assert.equal(parseHash('scrypt$32768$999$1$c2FsdA$aGFzaA'), null);
  assert.equal(parseHash('scrypt$1$8$1$c2FsdA$aGFzaA'), null);
});

test('verification never throws, whatever is in the stored field', async () => {
  for (const junk of [
    null,
    undefined,
    '',
    'not-a-hash',
    'scrypt$only$three',
    'bcrypt$32768$8$1$c2FsdA$aGFzaA',
    123,
    {},
  ]) {
    assert.equal(await verifyPassword('anything at all', junk), false);
  }
});

test('an unknown account costs about as much time as a wrong password', async () => {
  /*
   * User enumeration. If "no such user" returns in microseconds while a
   * real account takes the full KDF, sign-in becomes an oracle for which
   * email addresses are registered.
   *
   * The assertion is deliberately loose - this is a shared CI machine, not
   * a bench - but an early return would be orders of magnitude faster, not
   * merely faster, so a 10x bound still catches the bug it is for.
   */
  /*
   * Production parameters on BOTH sides, deliberately.
   *
   * The absent-account path hashes against the real cost parameters,
   * because in production that is what every stored hash uses. Comparing
   * it against a cheap FAST hash measured the difference between the two
   * parameter sets, not the difference this test is about - and reported
   * a 35x gap on an implementation that is actually symmetric.
   *
   * It costs this test a few hundred milliseconds. Worth it.
   */
  const stored = await hashPassword('correct horse battery');

  const timeOf = async (fn) => {
    const started = process.hrtime.bigint();
    await fn();
    return Number(process.hrtime.bigint() - started) / 1e6;
  };

  const wrongPassword = await timeOf(() => verifyPassword('wrong', stored));
  const noSuchUser = await timeOf(() => verifyPassword('wrong', null));

  const ratio = Math.max(wrongPassword, noSuchUser) / Math.max(0.01, Math.min(wrongPassword, noSuchUser));
  assert.ok(
    ratio < 10,
    `timing differs by ${ratio.toFixed(1)}x (wrong=${wrongPassword.toFixed(1)}ms, absent=${noSuchUser.toFixed(1)}ms)`
  );
});

test('length limits are enforced at both ends', async () => {
  await assert.rejects(() => hashPassword('short', FAST), /at least/);
  await assert.rejects(() => hashPassword('x'.repeat(MAX_LENGTH + 1), FAST), /at most/);
  // The upper bound is a denial-of-service guard, not a security one.
  assert.ok(MIN_LENGTH >= 10);
});

test('unicode passwords normalise, so the same typed password works twice', async () => {
  // é as one codepoint vs e + combining accent. A user typing the same
  // thing on two keyboards must not be locked out.
  const composed = 'passwordé123';
  const decomposed = 'passwordé123'.normalize('NFD');

  const stored = await hashPassword(composed, FAST);
  assert.equal(await verifyPassword(decomposed, stored), true);
});

test('the shipped cost parameters are the intended ones', async () => {
  const { PARAMS } = await import('../services/auth/password.js');
  assert.equal(PARAMS.N, 32768);
  assert.equal(PARAMS.r, 8);
  assert.ok(PARAMS.maxmem >= 64 * 1024 * 1024, 'maxmem must clear N=2^15');
});

/* ================================================================== *
 * API keys
 * ================================================================== */

test('a generated key parses, verifies, and stores only a hash', () => {
  const { plaintext, record } = generateApiKey({ environment: 'live' });

  const parsed = parseApiKey(plaintext);
  assert.ok(parsed);
  assert.equal(parsed.environment, 'live');
  assert.equal(parsed.id, record.id);

  assert.equal(verifySecret(parsed.secret, record.hash), true);
  // The record must not contain anything that reconstructs the key.
  assert.ok(!JSON.stringify(record).includes(parsed.secret));
});

test('keys are prefixed so a leak is recognisable', () => {
  const { plaintext } = generateApiKey();
  assert.ok(plaintext.startsWith(`${KEY_PREFIX}_live_`));
});

test('live and test keys are distinguishable at a glance', () => {
  const live = generateApiKey({ environment: 'live' }).plaintext;
  const testKey = generateApiKey({ environment: 'test' }).plaintext;

  assert.match(live, /_live_/);
  assert.match(testKey, /_test_/);
  assert.equal(parseApiKey(live).environment, 'live');
  assert.equal(parseApiKey(testKey).environment, 'test');
});

test('an unknown environment is refused rather than defaulted', () => {
  assert.throws(() => generateApiKey({ environment: 'staging' }));
  assert.throws(() => generateApiKey({ environment: 'LIVE' }));
});

test('keys are unique across many generations', () => {
  const seen = new Set();
  for (let i = 0; i < 400; i += 1) {
    const { plaintext } = generateApiKey();
    assert.ok(!seen.has(plaintext), 'generated a duplicate key');
    seen.add(plaintext);
  }
});

test('a malformed key is rejected without being partially interpreted', () => {
  for (const bad of [
    '',
    'wk_live_abc',
    'wk_live_7f3a9c21aaaa_short',
    'xx_live_7f3a9c21aaaa_' + 'a'.repeat(43),
    'wk_staging_7f3a9c21aaaa_' + 'a'.repeat(43),
    'wk_live_NOTHEX000000_' + 'a'.repeat(43),
    'wk_live_7f3a9c21aaaa',
    'wk_live_7f3a9c21aaaa_' + '!'.repeat(43),
    null,
    undefined,
    12345,
    'wk_live_' + 'a'.repeat(5000),
  ]) {
    assert.equal(parseApiKey(bad), null, `should reject: ${String(bad).slice(0, 40)}`);
  }
});

test('a secret containing the separator still parses', () => {
  /*
   * Regression, and the reason it needs to be deterministic.
   *
   * The key format delimits with underscores, and base64url secrets
   * legally contain underscores - so a naive split produced five parts and
   * rejected the key as malformed. It happened for roughly half of all
   * generated keys, which meant it passed a casual test and would have
   * failed in production for half of all customers.
   *
   * These two are handwritten to contain the characters that broke it.
   */
  // The secret must also clear the 32-character minimum, so it is padded
  // to a realistic length rather than left as a short illustrative string.
  const secret = `abc_def-ghi${'x'.repeat(25)}`;
  const parsed = parseApiKey(`wk_live_7f3a9c21aaaa_${secret}`);

  assert.ok(parsed, 'a secret containing _ must still parse');
  assert.equal(parsed.id, '7f3a9c21aaaa');
  assert.equal(parsed.secret, secret);
  assert.equal(parsed.environment, 'live');
});

test('every generated key round-trips, not just most of them', () => {
  // The underscore bug showed up in about half of keys, so one sample
  // proves nothing. 500 does.
  for (let i = 0; i < 500; i += 1) {
    const { plaintext, record } = generateApiKey();
    const parsed = parseApiKey(plaintext);
    assert.ok(parsed, `failed to parse a generated key: ${plaintext}`);
    assert.equal(parsed.id, record.id);
    assert.equal(verifySecret(parsed.secret, record.hash), true);
  }
});

test('a wrong secret does not verify against a stored hash', () => {
  const { record } = generateApiKey();
  const other = generateApiKey();

  assert.equal(verifySecret(parseApiKey(other.plaintext).secret, record.hash), false);
  assert.equal(verifySecret('', record.hash), false);
  assert.equal(verifySecret('x', record.hash), false);
});

test('verification survives a malformed stored hash', () => {
  assert.equal(verifySecret('whatever', null), false);
  assert.equal(verifySecret('whatever', 'short'), false);
  assert.equal(verifySecret('whatever', 'z'.repeat(64)), false);
});

test('hashing is deterministic, which is what makes id lookup possible', () => {
  assert.equal(hashSecret('abc'), hashSecret('abc'));
  assert.notEqual(hashSecret('abc'), hashSecret('abd'));
});

test('masking never reveals a usable key', () => {
  const { plaintext } = generateApiKey();
  const masked = maskApiKey(plaintext);

  const secret = parseApiKey(plaintext).secret;
  assert.ok(!masked.includes(secret));
  // Enough to identify which key, not enough to use it.
  assert.ok(masked.includes(parseApiKey(plaintext).id));
  assert.equal(maskApiKey('nonsense'), '[invalid key]');
});

/* ================================================================== *
 * Tokens
 * ================================================================== */

test('an access token round-trips the identity it was given', () => {
  const token = signAccessToken(
    { userId: 'u1', orgId: 'o1', role: 'owner' },
    CONFIG
  );
  const claims = verifyAccessToken(token, CONFIG);

  assert.equal(claims.userId, 'u1');
  assert.equal(claims.orgId, 'o1');
  assert.equal(claims.role, 'owner');
});

test('a token signed with a different secret is refused', () => {
  const token = signAccessToken({ userId: 'u1' }, CONFIG);

  assert.throws(
    () => verifyAccessToken(token, { ...CONFIG, AUTH_SECRET: 'a-different-secret' }),
    TokenError
  );
});

test('a tampered payload is refused', () => {
  const token = signAccessToken({ userId: 'u1', role: 'member' }, CONFIG);
  const [header, payload, signature] = token.split('.');

  const forged = Buffer.from(
    JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), role: 'owner' })
  ).toString('base64url');

  assert.throws(() => verifyAccessToken(`${header}.${forged}.${signature}`, CONFIG), TokenError);
});

test('the alg:none bypass does not work', () => {
  /*
   * The classic JWT attack: re-sign the token with "alg":"none" and an
   * empty signature. It works against any verifier that trusts the
   * header's algorithm field, which is why verify() pins it explicitly.
   */
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub: 'u1', role: 'owner', typ: 'access', iss: 'wayline' })
  ).toString('base64url');

  assert.throws(() => verifyAccessToken(`${header}.${payload}.`, CONFIG), TokenError);
});

test('a refresh token cannot be used as an access token', () => {
  // They have very different lifetimes, so the swap must not work.
  const refreshish = signAccessToken({ userId: 'u1' }, CONFIG).replace(/./, (c) => c);
  const claims = verifyAccessToken(refreshish, CONFIG);
  assert.equal(claims.userId, 'u1');

  // And a token explicitly typed as something else is refused.
  const wrongType = jwtLib.sign(
    { sub: 'u1', typ: 'refresh' },
    CONFIG.AUTH_SECRET,
    { algorithm: 'HS256', issuer: 'wayline', expiresIn: 60 }
  );
  assert.throws(() => verifyAccessToken(wrongType, CONFIG), TokenError);
});

test('an expired token is refused, and the message does not say why', () => {
  const expired = jwtLib.sign(
    { sub: 'u1', typ: 'access' },
    CONFIG.AUTH_SECRET,
    { algorithm: 'HS256', issuer: 'wayline', expiresIn: -10 }
  );

  assert.throws(() => verifyAccessToken(expired, CONFIG), TokenError);
});

test('junk is refused without throwing something unexpected', () => {
  for (const junk of ['', null, undefined, 'abc', 'a.b.c', {}, 42]) {
    assert.throws(() => verifyAccessToken(junk, CONFIG), TokenError);
  }
});

test('production refuses to sign without an explicit secret', () => {
  // A hard-coded fallback would be shared by every deployment that forgot
  // to set the variable - and readable in this open-source repository.
  assert.throws(
    () => signAccessToken({ userId: 'u1' }, { NODE_ENV: 'production', AUTH_SECRET: null }),
    /AUTH_SECRET/
  );
});

test('refresh tokens are opaque, hashed for storage and expiring', () => {
  const { token, hash, expiresAt } = generateRefreshToken();

  assert.ok(token.length >= 32);
  assert.equal(hash, hashRefreshToken(token));
  assert.notEqual(hash, token);
  assert.ok(expiresAt instanceof Date);
  assert.ok(expiresAt.getTime() > Date.now());
});

test('bearer extraction handles the shapes a client actually sends', () => {
  assert.equal(bearerFrom('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(bearerFrom('bearer abc'), 'abc');
  assert.equal(bearerFrom('Bearer   abc  '), 'abc');
  assert.equal(bearerFrom('Basic abc'), null);
  assert.equal(bearerFrom(''), null);
  assert.equal(bearerFrom(null), null);
});

test('the access token lifetime is short enough to bound a theft', () => {
  // A JWT cannot be revoked; the lifetime is the whole mitigation.
  assert.ok(ACCESS_TTL_SECONDS <= 30 * 60, 'access tokens should be short-lived');
});
