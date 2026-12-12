/**
 * The store contract.
 *
 * NOT a test file itself - it exports a function that runs the same body
 * of assertions against any store implementation. Two files call it:
 *
 *   store-memory.test.js  always, against the in-process Map store.
 *   store-mongo.test.js   when MONGO_TEST_URI is set, against Mongo.
 *
 * WHY THIS SHAPE
 * The in-memory store is the reference implementation: it is what the
 * tenancy suite runs against, so its semantics are the ones the product
 * is built on. The Mongo store has to reproduce them exactly, and the only
 * honest way to claim that is to run the identical assertions against
 * both. A separate hand-written Mongo test would drift, and would drift
 * silently in the direction of whatever Mongo happened to do.
 *
 * Anything Mongo-SPECIFIC - index existence, TTL, driver error codes -
 * lives in store-mongo.test.js, because there is nothing for the memory
 * store to say about it.
 */

import assert from 'node:assert/strict';

/**
 * @param {object} t          node:test's `test` function
 * @param {object} options
 * @param {string} options.label      shown in each test name
 * @param {Function} options.makeStore  async () => store
 * @param {Function} [options.cleanup]  async (store) => void, between tests
 */
export function runStoreContract(t, { label, makeStore, cleanup }) {
  const name = (text) => `[${label}] ${text}`;

  /** A fresh, empty store for one test. */
  async function fresh() {
    const store = await makeStore();
    if (cleanup) await cleanup(store);
    return store;
  }

  /* ================================================================ *
   * Users
   * ================================================================ */

  t(name('a user round-trips by id and by email'), async () => {
    const store = await fresh();

    const created = await store.createUser({
      email: 'Ada@Example.com',
      passwordHash: 'scrypt$1024$8$1$c2FsdA$aGFzaA',
      name: 'Ada',
    });

    assert.ok(created.id, 'a user must come back with an id');
    assert.equal(created.email, 'Ada@Example.com');

    const byId = await store.findUserById(created.id);
    assert.equal(byId.id, created.id);

    // Lookup is case-insensitive; the stored display form is not changed.
    const byEmail = await store.findUserByEmail('ada@example.com');
    assert.equal(byEmail.id, created.id);
    assert.equal(byEmail.email, 'Ada@Example.com');
  });

  t(name('a duplicate email is refused, whatever the case'), async () => {
    const store = await fresh();

    await store.createUser({ email: 'ada@example.com', passwordHash: 'h' });

    for (const variant of ['ada@example.com', 'ADA@EXAMPLE.COM', 'Ada@Example.Com']) {
      await assert.rejects(
        () => store.createUser({ email: variant, passwordHash: 'h' }),
        (error) => error.code === 'EMAIL_TAKEN',
        `${variant} should have collided`
      );
    }
  });

  t(name('an unknown user is null, not an error'), async () => {
    const store = await fresh();

    assert.equal(await store.findUserByEmail('nobody@example.com'), null);
    assert.equal(await store.findUserById('00000000-0000-0000-0000-000000000000'), null);
  });

  t(name('a password hash can be replaced'), async () => {
    const store = await fresh();
    const user = await store.createUser({ email: 'a@b.com', passwordHash: 'old' });

    await store.updateUserPasswordHash(user.id, 'new');

    assert.equal((await store.findUserById(user.id)).passwordHash, 'new');
  });

  /* ================================================================ *
   * Organizations and membership
   * ================================================================ */

  t(name('creating an org makes its owner a member'), async () => {
    const store = await fresh();
    const owner = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });

    const org = await store.createOrg({
      name: 'Ada Travel',
      slug: 'ada-travel',
      ownerId: owner.id,
      branding: {},
    });

    assert.ok(org.id);
    const membership = await store.findMembership(org.id, owner.id);
    assert.equal(membership.role, 'owner');
  });

  t(name('an org is findable by id and by slug'), async () => {
    const store = await fresh();
    const owner = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({
      name: 'Ada Travel',
      slug: 'ada-travel',
      ownerId: owner.id,
    });

    assert.equal((await store.findOrgById(org.id)).slug, 'ada-travel');
    assert.equal((await store.findOrgBySlug('ada-travel')).id, org.id);
    assert.equal(await store.findOrgBySlug('nope'), null);
  });

  t(name('branding updates persist and merge'), async () => {
    const store = await fresh();
    const owner = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({
      name: 'Ada Travel',
      slug: 'ada-travel',
      ownerId: owner.id,
      branding: { name: 'Ada' },
    });

    await store.updateOrgBranding(org.id, { primaryColor: '#2f6fd0' });

    /*
     * Re-READ rather than trusting the return value.
     *
     * On Mongo, branding is a Mixed field, which Mongoose does not
     * change-track. Without markModified() the save is a silent no-op -
     * and the object returned in-process still looks updated, so only a
     * fresh read catches it.
     */
    const reread = await store.findOrgById(org.id);
    assert.equal(reread.branding.primaryColor, '#2f6fd0');
    assert.equal(reread.branding.name, 'Ada', 'the merge must not drop fields');

    await store.updateOrgBranding(org.id, { primaryColor: '#c45c3e' });
    assert.equal((await store.findOrgById(org.id)).branding.primaryColor, '#c45c3e');
  });

  t(name('members can be listed, added and removed'), async () => {
    const store = await fresh();
    const owner = await store.createUser({ email: 'owner@b.com', passwordHash: 'h' });
    const member = await store.createUser({ email: 'member@b.com', passwordHash: 'h' });
    const org = await store.createOrg({ name: 'O', slug: 'o', ownerId: owner.id });

    await store.addMember({ orgId: org.id, userId: member.id, role: 'member' });

    const members = await store.listMembers(org.id);
    assert.equal(members.length, 2);

    const theirs = await store.listMemberships(member.id);
    assert.equal(theirs.length, 1);
    assert.equal(theirs[0].orgId, org.id);

    assert.equal(await store.removeMember(org.id, member.id), true);
    assert.equal(await store.findMembership(org.id, member.id), null);
  });

  t(name('adding the same member twice does not duplicate them'), async () => {
    const store = await fresh();
    const owner = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({ name: 'O', slug: 'o', ownerId: owner.id });

    await store.addMember({ orgId: org.id, userId: owner.id, role: 'owner' });
    await store.addMember({ orgId: org.id, userId: owner.id, role: 'owner' });

    assert.equal((await store.listMembers(org.id)).length, 1);
  });

  /* ================================================================ *
   * API keys
   * ================================================================ */

  t(name('an api key round-trips and lists under its org'), async () => {
    const store = await fresh();
    const owner = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({ name: 'O', slug: 'o', ownerId: owner.id });

    await store.createApiKey({
      orgId: org.id,
      id: 'aaaaaaaaaaaa',
      hash: 'f'.repeat(64),
      environment: 'live',
      last4: 'wxyz',
      name: 'k',
      createdBy: owner.id,
    });

    const found = await store.findApiKeyById('aaaaaaaaaaaa');
    assert.equal(found.orgId, org.id);
    assert.equal(found.revokedAt, null);

    assert.equal((await store.listApiKeys(org.id)).length, 1);
  });

  t(name('a key records when it was last used'), async () => {
    const store = await fresh();
    const owner = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({ name: 'O', slug: 'o', ownerId: owner.id });

    await store.createApiKey({
      orgId: org.id,
      id: 'bbbbbbbbbbbb',
      hash: 'f'.repeat(64),
      environment: 'live',
      last4: 'wxyz',
    });

    assert.equal((await store.findApiKeyById('bbbbbbbbbbbb')).lastUsedAt, null);
    await store.touchApiKey('bbbbbbbbbbbb');
    assert.ok((await store.findApiKeyById('bbbbbbbbbbbb')).lastUsedAt);
  });

  /* ---------------------------------------------------------------- *
   * THE CROSS-TENANT BOUNDARY
   *
   * These two are the ones where a bug is a breach rather than a defect.
   * ---------------------------------------------------------------- */

  t(name('org B cannot revoke org A key'), async () => {
    const store = await fresh();
    const a = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const b = await store.createUser({ email: 'b@b.com', passwordHash: 'h' });
    const orgA = await store.createOrg({ name: 'A', slug: 'a', ownerId: a.id });
    const orgB = await store.createOrg({ name: 'B', slug: 'b', ownerId: b.id });

    await store.createApiKey({
      orgId: orgA.id,
      id: 'cccccccccccc',
      hash: 'f'.repeat(64),
      environment: 'live',
      last4: 'wxyz',
    });

    // B knows the exact key id and is an owner - of its OWN org.
    assert.equal(await store.revokeApiKey(orgB.id, 'cccccccccccc'), null);

    // A's key is untouched and still usable.
    assert.equal((await store.findApiKeyById('cccccccccccc')).revokedAt, null);

    // A can revoke its own.
    assert.ok(await store.revokeApiKey(orgA.id, 'cccccccccccc'));
    assert.ok((await store.findApiKeyById('cccccccccccc')).revokedAt);
  });

  t(name('listing keys never crosses orgs'), async () => {
    const store = await fresh();
    const a = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const b = await store.createUser({ email: 'b@b.com', passwordHash: 'h' });
    const orgA = await store.createOrg({ name: 'A', slug: 'a', ownerId: a.id });
    const orgB = await store.createOrg({ name: 'B', slug: 'b', ownerId: b.id });

    await store.createApiKey({
      orgId: orgA.id,
      id: 'dddddddddddd',
      hash: 'f'.repeat(64),
      environment: 'live',
      last4: 'wxyz',
    });

    assert.equal((await store.listApiKeys(orgA.id)).length, 1);
    assert.equal((await store.listApiKeys(orgB.id)).length, 0);
  });

  /* ================================================================ *
   * Trips - the other cross-tenant boundary
   * ================================================================ */

  t(name('org B cannot read org A trip, even knowing its id'), async () => {
    const store = await fresh();
    const a = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const b = await store.createUser({ email: 'b@b.com', passwordHash: 'h' });
    const orgA = await store.createOrg({ name: 'A', slug: 'a', ownerId: a.id });
    const orgB = await store.createOrg({ name: 'B', slug: 'b', ownerId: b.id });

    const saved = await store.saveTrip({
      orgId: orgA.id,
      trip: { destination: 'Kyoto' },
    });

    assert.ok(await store.findTrip(orgA.id, saved.id));
    assert.equal(await store.findTrip(orgB.id, saved.id), null);
    // And a missing orgId must not act as a wildcard.
    assert.equal(await store.findTrip(null, saved.id), null);
    assert.equal(await store.findTrip(undefined, saved.id), null);
  });

  t(name('listing trips never crosses orgs'), async () => {
    const store = await fresh();
    const a = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const b = await store.createUser({ email: 'b@b.com', passwordHash: 'h' });
    const orgA = await store.createOrg({ name: 'A', slug: 'a', ownerId: a.id });
    const orgB = await store.createOrg({ name: 'B', slug: 'b', ownerId: b.id });

    await store.saveTrip({ orgId: orgA.id, trip: { destination: 'Kyoto' } });
    await store.saveTrip({ orgId: orgA.id, trip: { destination: 'Nara' } });

    assert.equal((await store.listTrips(orgA.id)).length, 2);
    assert.equal((await store.listTrips(orgB.id)).length, 0);
  });

  t(name('trips come back newest first and honour the limit'), async () => {
    const store = await fresh();
    const a = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({ name: 'A', slug: 'a', ownerId: a.id });

    for (const city of ['Kyoto', 'Nara', 'Osaka']) {
      await store.saveTrip({ orgId: org.id, trip: { destination: city } });
      // Distinct timestamps, so the ordering is not a coin toss.
      await new Promise((r) => setTimeout(r, 15));
    }

    const all = await store.listTrips(org.id);
    assert.equal(all[0].trip.destination, 'Osaka');

    assert.equal((await store.listTrips(org.id, { limit: 2 })).length, 2);
  });

  /* ================================================================ *
   * Refresh tokens
   * ================================================================ */

  t(name('a refresh token round-trips and can be deleted'), async () => {
    const store = await fresh();
    const expiresAt = new Date(Date.now() + 60_000);

    await store.storeRefreshToken({ hash: 'h1', userId: 'u1', expiresAt });

    const found = await store.findRefreshToken('h1');
    assert.equal(found.userId, 'u1');

    assert.equal(await store.deleteRefreshToken('h1'), true);
    assert.equal(await store.findRefreshToken('h1'), null);
  });

  t(name('an expired refresh token is not returned'), async () => {
    const store = await fresh();

    // Already expired. Mongo's TTL sweeper runs about once a minute, so
    // the code must also check expiry itself - this is that check.
    await store.storeRefreshToken({
      hash: 'h2',
      userId: 'u1',
      expiresAt: new Date(Date.now() - 1000),
    });

    assert.equal(await store.findRefreshToken('h2'), null);
  });

  t(name('all of a user tokens can be dropped at once'), async () => {
    const store = await fresh();
    const expiresAt = new Date(Date.now() + 60_000);

    await store.storeRefreshToken({ hash: 'a1', userId: 'u1', expiresAt });
    await store.storeRefreshToken({ hash: 'a2', userId: 'u1', expiresAt });
    await store.storeRefreshToken({ hash: 'b1', userId: 'u2', expiresAt });

    await store.deleteRefreshTokensForUser('u1');

    assert.equal(await store.findRefreshToken('a1'), null);
    assert.equal(await store.findRefreshToken('a2'), null);
    assert.ok(await store.findRefreshToken('b1'), 'another user must be untouched');
  });

  /* ================================================================ *
   * Usage
   * ================================================================ */

  t(name('usage is recorded and scoped to its org'), async () => {
    const store = await fresh();
    const since = new Date(Date.now() - 60_000);

    await store.recordUsage({
      orgId: 'orgA',
      keyId: 'k1',
      operation: 'itinerary.create',
      ok: true,
      ms: 120,
      environment: 'live',
      modelCalls: 1,
      geocodeCalls: 8,
      at: new Date(),
    });

    const mine = await store.usageSince('orgA', since);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].geocodeCalls, 8);

    assert.equal((await store.usageSince('orgB', since)).length, 0);
  });

  t(name('usage older than the window is excluded'), async () => {
    const store = await fresh();

    await store.recordUsage({
      orgId: 'orgA',
      operation: 'itinerary.read',
      ok: true,
      ms: 5,
      environment: 'live',
      at: new Date(Date.now() - 10 * 60_000),
    });

    assert.equal((await store.usageSince('orgA', new Date(Date.now() - 60_000))).length, 0);
    assert.equal((await store.usageSince('orgA', new Date(Date.now() - 60 * 60_000))).length, 1);
  });

  /* ================================================================ *
   * Shape
   * ================================================================ */

  t(name('every record exposes id, never a raw _id'), async () => {
    const store = await fresh();

    const user = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({ name: 'O', slug: 'o', ownerId: user.id });
    const trip = await store.saveTrip({ orgId: org.id, trip: { destination: 'Kyoto' } });

    for (const [what, record] of [
      ['user', user],
      ['org', org],
      ['trip', trip],
      ['user (re-read)', await store.findUserById(user.id)],
      ['org (re-read)', await store.findOrgById(org.id)],
      ['trip (re-read)', await store.findTrip(org.id, trip.id)],
    ]) {
      assert.ok(record.id, `${what} has no id`);
      assert.equal(record._id, undefined, `${what} leaked _id`);
      assert.equal(record.__v, undefined, `${what} leaked __v`);
    }
  });

  t(name('a mutation does not alter a previously returned object'), async () => {
    const store = await fresh();
    const user = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({
      name: 'O',
      slug: 'o',
      ownerId: user.id,
      branding: { name: 'Before' },
    });

    await store.updateOrgBranding(org.id, { name: 'After' });

    // The caller's copy is theirs; the store must not reach into it.
    assert.equal(org.branding.name, 'Before');
  });
}

export default runStoreContract;
