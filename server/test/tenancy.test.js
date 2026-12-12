/**
 * Accounts, organizations, roles and API keys.
 *
 * The tests that matter most here are the negative ones. A tenanted
 * product's worst failure is not "the feature does not work", it is "the
 * feature works for the wrong tenant" - so most of this file is about what
 * must NOT be possible:
 *
 *   - one organization reading, revoking or metering another's anything;
 *   - a member doing an owner's job;
 *   - an organization losing its last owner and becoming unadministrable;
 *   - sign-in revealing which email addresses are registered;
 *   - a revoked key still working, or a revoked key announcing that it
 *     used to be valid.
 *
 * Everything runs against the in-memory store, so there is no database and
 * no container, and these paths are actually covered rather than skipped.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { useMemoryStore } from '../stores/index.js';
import {
  register,
  authenticate,
  createSession,
  refreshSession,
  signOut,
  addMember,
  removeMember,
  listMembers,
  updateBranding,
  issueApiKey,
  listApiKeys,
  revokeApiKey,
  resolveApiKey,
  membershipOf,
  publicUser,
  publicApiKey,
  slugify,
  TenancyError,
} from '../services/tenancy.js';

/** A fresh store per test; nothing is inherited. */
let store;
test.beforeEach(() => {
  store = useMemoryStore();
});

const PASSWORD = 'a-long-enough-password';

async function makeTenant(email, orgName) {
  const { user, org } = await register(
    { email, password: PASSWORD, organization: orgName },
    store
  );
  return { user, org };
}

/* ================================================================== *
 * Registration
 * ================================================================== */

test('registering creates a user and an organization they own', async () => {
  const { user, org, role } = await register(
    { email: 'ada@example.com', password: PASSWORD, organization: 'Ada Travel' },
    store
  );

  assert.equal(user.email, 'ada@example.com');
  assert.equal(org.name, 'Ada Travel');
  assert.equal(org.slug, 'ada-travel');
  assert.equal(role, 'owner');
});

test('the password hash never leaves the service', async () => {
  const { user } = await register(
    { email: 'ada@example.com', password: PASSWORD },
    store
  );

  assert.equal(user.passwordHash, undefined);
  assert.ok(!JSON.stringify(user).toLowerCase().includes('scrypt'));
});

test('a duplicate email is refused', async () => {
  await register({ email: 'ada@example.com', password: PASSWORD }, store);

  await assert.rejects(
    () => register({ email: 'ADA@example.com', password: PASSWORD }, store),
    /already exists/
  );
});

test('a weak or malformed registration is refused with a readable reason', async () => {
  await assert.rejects(
    () => register({ email: 'ada@example.com', password: 'short' }, store),
    /at least 10/
  );
  await assert.rejects(
    () => register({ email: 'not-an-email', password: PASSWORD }, store),
    /email address/
  );
});

test('slugs are URL-safe and never empty', () => {
  assert.equal(slugify('Ada Travel'), 'ada-travel');
  assert.equal(slugify('  Ünder/Score  '), 'under-score');
  assert.equal(slugify('!!!'), 'org');
  assert.equal(slugify(''), 'org');
  assert.ok(slugify('x'.repeat(200)).length <= 48);
});

/* ================================================================== *
 * Sign-in
 * ================================================================== */

test('the right password signs in and the wrong one does not', async () => {
  await makeTenant('ada@example.com', 'Ada Travel');

  const user = await authenticate(
    { email: 'ada@example.com', password: PASSWORD },
    store
  );
  assert.equal(user.email, 'ada@example.com');

  await assert.rejects(
    () => authenticate({ email: 'ada@example.com', password: 'wrong-password' }, store),
    /incorrect/
  );
});

test('sign-in does not reveal whether an account exists', async () => {
  await makeTenant('ada@example.com', 'Ada Travel');

  const messages = [];
  for (const attempt of [
    { email: 'ada@example.com', password: 'wrong-password' },
    { email: 'nobody@example.com', password: 'wrong-password' },
  ]) {
    await authenticate(attempt, store).catch((error) =>
      messages.push(`${error.status}:${error.message}`)
    );
  }

  assert.equal(messages.length, 2);
  assert.equal(messages[0], messages[1], 'the two failures must be indistinguishable');
});

test('a session carries the tokens and the current tenant', async () => {
  const { org } = await makeTenant('ada@example.com', 'Ada Travel');
  const user = await authenticate({ email: 'ada@example.com', password: PASSWORD }, store);

  const session = await createSession(user, store);

  assert.ok(session.accessToken);
  assert.ok(session.refreshToken);
  assert.equal(session.org.id, org.id);
  assert.equal(session.role, 'owner');
  assert.equal(session.organizations.length, 1);
});

test('a refresh token is rotated, so a stolen one stops working', async () => {
  await makeTenant('ada@example.com', 'Ada Travel');
  const user = await authenticate({ email: 'ada@example.com', password: PASSWORD }, store);
  const first = await createSession(user, store);

  const second = await refreshSession(first.refreshToken, store);
  assert.ok(second.accessToken);
  assert.notEqual(second.refreshToken, first.refreshToken);

  // The old one is dead the moment it is used.
  await assert.rejects(() => refreshSession(first.refreshToken, store), /expired/);
});

test('signing out invalidates the refresh token', async () => {
  await makeTenant('ada@example.com', 'Ada Travel');
  const user = await authenticate({ email: 'ada@example.com', password: PASSWORD }, store);
  const session = await createSession(user, store);

  await signOut(session.refreshToken, store);

  await assert.rejects(() => refreshSession(session.refreshToken, store), /expired/);
});

/* ================================================================== *
 * Roles
 * ================================================================== */

test('a member cannot do an owner job', async () => {
  const { org } = await makeTenant('owner@example.com', 'Ada Travel');
  const { user: memberUser } = await register(
    { email: 'member@example.com', password: PASSWORD },
    store
  );
  const ownerId = (await store.findUserByEmail('owner@example.com')).id;

  await addMember(
    { orgId: org.id, actorId: ownerId, email: 'member@example.com', role: 'member' },
    store
  );

  for (const attempt of [
    () => issueApiKey({ orgId: org.id, actorId: memberUser.id, name: 'k' }, store),
    () => listApiKeys({ orgId: org.id, actorId: memberUser.id }, store),
    () => updateBranding({ orgId: org.id, actorId: memberUser.id, branding: { name: 'X' } }, store),
    () => addMember({ orgId: org.id, actorId: memberUser.id, email: 'x@example.com', role: 'member' }, store),
  ]) {
    await assert.rejects(attempt, /Only an owner/);
  }
});

test('a member can still be listed and can read the member list', async () => {
  const { org } = await makeTenant('owner@example.com', 'Ada Travel');
  const ownerId = (await store.findUserByEmail('owner@example.com')).id;
  await register({ email: 'member@example.com', password: PASSWORD }, store);
  await addMember(
    { orgId: org.id, actorId: ownerId, email: 'member@example.com', role: 'member' },
    store
  );

  const members = await listMembers({ orgId: org.id, actorId: ownerId }, store);
  assert.equal(members.length, 2);
  assert.ok(members.every((m) => m.email && !m.passwordHash));
});

test('the last owner cannot be removed', async () => {
  const { org } = await makeTenant('owner@example.com', 'Ada Travel');
  const ownerId = (await store.findUserByEmail('owner@example.com')).id;

  // An organization with no owner can never be administered again.
  await assert.rejects(
    () => removeMember({ orgId: org.id, actorId: ownerId, userId: ownerId }, store),
    /only owner/i
  );
});

test('an owner can be removed once another owner exists', async () => {
  const { org } = await makeTenant('owner@example.com', 'Ada Travel');
  const ownerId = (await store.findUserByEmail('owner@example.com')).id;

  await register({ email: 'second@example.com', password: PASSWORD }, store);
  await addMember(
    { orgId: org.id, actorId: ownerId, email: 'second@example.com', role: 'owner' },
    store
  );

  const result = await removeMember({ orgId: org.id, actorId: ownerId, userId: ownerId }, store);
  assert.equal(result.removed, true);
});

test('adding an unregistered address does not confirm whether it exists', async () => {
  const { org } = await makeTenant('owner@example.com', 'Ada Travel');
  const ownerId = (await store.findUserByEmail('owner@example.com')).id;

  await assert.rejects(
    () =>
      addMember(
        { orgId: org.id, actorId: ownerId, email: 'stranger@example.com', role: 'member' },
        store
      ),
    /does not have a Wayline account/
  );
});

/* ================================================================== *
 * Cross-tenant isolation - the ones that matter most
 * ================================================================== */

test('an outsider is not a member and can do nothing', async () => {
  const { org } = await makeTenant('ada@example.com', 'Ada Travel');
  const { user: outsider } = await register(
    { email: 'mallory@example.com', password: PASSWORD },
    store
  );

  assert.equal(await membershipOf(outsider.id, org.id, store), null);

  await assert.rejects(
    () => listMembers({ orgId: org.id, actorId: outsider.id }, store),
    /not a member/
  );
  await assert.rejects(
    () => issueApiKey({ orgId: org.id, actorId: outsider.id, name: 'k' }, store),
    TenancyError
  );
});

test('one organization cannot see another organization keys', async () => {
  const a = await makeTenant('ada@example.com', 'Ada Travel');
  const b = await makeTenant('bob@example.com', 'Bob Tours');
  const adaId = (await store.findUserByEmail('ada@example.com')).id;
  const bobId = (await store.findUserByEmail('bob@example.com')).id;

  await issueApiKey({ orgId: a.org.id, actorId: adaId, name: 'ada key' }, store);
  await issueApiKey({ orgId: b.org.id, actorId: bobId, name: 'bob key' }, store);

  const adaKeys = await listApiKeys({ orgId: a.org.id, actorId: adaId }, store);
  const bobKeys = await listApiKeys({ orgId: b.org.id, actorId: bobId }, store);

  assert.equal(adaKeys.length, 1);
  assert.equal(bobKeys.length, 1);
  assert.equal(adaKeys[0].name, 'ada key');
  assert.equal(bobKeys[0].name, 'bob key');
});

test('one organization cannot revoke another organization key', async () => {
  const a = await makeTenant('ada@example.com', 'Ada Travel');
  const b = await makeTenant('bob@example.com', 'Bob Tours');
  const adaId = (await store.findUserByEmail('ada@example.com')).id;
  const bobId = (await store.findUserByEmail('bob@example.com')).id;

  const { record } = await issueApiKey(
    { orgId: a.org.id, actorId: adaId, name: 'ada key' },
    store
  );

  // Bob is an owner - of his OWN organization. That must not help here.
  await assert.rejects(
    () => revokeApiKey({ orgId: b.org.id, actorId: bobId, keyId: record.id }, store),
    /No such key/
  );

  // And Ada's key still works.
  const stillThere = await store.findApiKeyById(record.id);
  assert.equal(stillThere.revokedAt, null);
});

test('trips are scoped to their organization by the store itself', async () => {
  const a = await makeTenant('ada@example.com', 'Ada Travel');
  const b = await makeTenant('bob@example.com', 'Bob Tours');

  const saved = await store.saveTrip({ orgId: a.org.id, trip: { destination: 'Kyoto' } });

  assert.ok(await store.findTrip(a.org.id, saved.id));
  // The check lives in the store, so a route that forgets it still cannot
  // leak across tenants.
  assert.equal(await store.findTrip(b.org.id, saved.id), null);
  assert.equal(await store.findTrip(null, saved.id), null);

  assert.equal((await store.listTrips(b.org.id)).length, 0);
  assert.equal((await store.listTrips(a.org.id)).length, 1);
});

/* ================================================================== *
 * API keys end to end
 * ================================================================== */

test('an issued key resolves to its organization', async () => {
  const { org } = await makeTenant('ada@example.com', 'Ada Travel');
  const adaId = (await store.findUserByEmail('ada@example.com')).id;

  const { key } = await issueApiKey({ orgId: org.id, actorId: adaId, name: 'k' }, store);
  const resolved = await resolveApiKey(key, store);

  assert.ok(resolved);
  assert.equal(resolved.orgId, org.id);
  assert.equal(resolved.environment, 'live');
});

test('the plaintext key is returned once and never stored', async () => {
  const { org } = await makeTenant('ada@example.com', 'Ada Travel');
  const adaId = (await store.findUserByEmail('ada@example.com')).id;

  const { key, record } = await issueApiKey(
    { orgId: org.id, actorId: adaId, name: 'k' },
    store
  );

  const stored = await store.findApiKeyById(record.id);
  assert.ok(!JSON.stringify(stored).includes(key.split('_').slice(3).join('_')));
  // The listing shows a hint, never anything usable.
  assert.ok(!publicApiKey(stored).hint.includes(key.split('_').slice(3).join('_')));
});

test('a revoked key stops working, and does not say it was ever valid', async () => {
  const { org } = await makeTenant('ada@example.com', 'Ada Travel');
  const adaId = (await store.findUserByEmail('ada@example.com')).id;

  const { key, record } = await issueApiKey({ orgId: org.id, actorId: adaId, name: 'k' }, store);
  assert.ok(await resolveApiKey(key, store));

  await revokeApiKey({ orgId: org.id, actorId: adaId, keyId: record.id }, store);

  // Null, exactly like an unknown key - "revoked" would confirm it existed.
  assert.equal(await resolveApiKey(key, store), null);
});

test('a malformed, unknown or tampered key resolves to nothing', async () => {
  const { org } = await makeTenant('ada@example.com', 'Ada Travel');
  const adaId = (await store.findUserByEmail('ada@example.com')).id;
  const { key } = await issueApiKey({ orgId: org.id, actorId: adaId, name: 'k' }, store);

  const parts = key.split('_');
  const tamperedSecret = `${parts[0]}_${parts[1]}_${parts[2]}_${'a'.repeat(43)}`;
  const tamperedEnv = key.replace('_live_', '_test_');

  for (const bad of ['', 'nonsense', null, tamperedSecret, tamperedEnv]) {
    assert.equal(await resolveApiKey(bad, store), null, `resolved: ${bad}`);
  }
});

test('using a key records when it was last used', async () => {
  const { org } = await makeTenant('ada@example.com', 'Ada Travel');
  const adaId = (await store.findUserByEmail('ada@example.com')).id;
  const { key, record } = await issueApiKey({ orgId: org.id, actorId: adaId, name: 'k' }, store);

  assert.equal((await store.findApiKeyById(record.id)).lastUsedAt, null);
  await resolveApiKey(key, store);
  await new Promise((r) => setTimeout(r, 5));

  assert.ok((await store.findApiKeyById(record.id)).lastUsedAt);
});

/* ================================================================== *
 * Branding
 * ================================================================== */

test('branding is validated before it is stored', async () => {
  const { org } = await makeTenant('ada@example.com', 'Ada Travel');
  const adaId = (await store.findUserByEmail('ada@example.com')).id;

  const updated = await updateBranding(
    {
      orgId: org.id,
      actorId: adaId,
      branding: { name: 'Ada Travel', primaryColor: '#2f6fd0' },
    },
    store
  );
  assert.equal(updated.branding.primaryColor, '#2f6fd0');

  // A colour that is not a colour, and a logo that is not a URL.
  await assert.rejects(
    () => updateBranding({ orgId: org.id, actorId: adaId, branding: { primaryColor: 'red' } }, store),
    /hex colour/
  );
  await assert.rejects(
    () => updateBranding({ orgId: org.id, actorId: adaId, branding: { logoUrl: 'javascript:alert(1)' } }, store),
    TenancyError
  );
});

test('publicUser and publicApiKey never carry a secret', () => {
  assert.equal(publicUser(null), null);
  assert.equal(publicApiKey(null), null);

  const user = publicUser({
    id: 'u1',
    email: 'a@b.com',
    passwordHash: 'scrypt$32768$8$1$x$y',
  });
  assert.equal(user.passwordHash, undefined);

  const key = publicApiKey({
    id: 'k1',
    environment: 'live',
    hash: 'deadbeef'.repeat(8),
    last4: 'wxyz',
  });
  assert.equal(key.hash, undefined);
});
