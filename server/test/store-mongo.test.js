/**
 * The Mongo store, against a REAL MongoDB.
 *
 * HOW TO RUN IT
 *
 *   docker compose up -d mongo
 *   MONGO_TEST_URI=mongodb://127.0.0.1:27017/wayline_test npm test
 *
 * or point MONGO_TEST_URI at an Atlas database. CI does the former with a
 * service container; see .github/workflows/ci.yml.
 *
 * WITHOUT MONGO_TEST_URI THESE TESTS SKIP, THEY DO NOT FAIL.
 *
 * That is a deliberate and slightly uncomfortable choice, so: a suite that
 * fails on every machine without a database is a suite people start
 * running with `--ignore`, and then it protects nothing. Skipping keeps
 * the local run green and honest - node:test reports the skips in its
 * summary, and CI runs them for real on every push, which is where the
 * guarantee actually comes from.
 *
 * WHAT IS HERE THAT IS NOT IN THE CONTRACT
 * The contract covers behaviour both stores must share. This file adds
 * what only Mongo can be asked: that the indexes the behaviour DEPENDS on
 * actually exist. The unique index on emailKey is not a performance
 * detail - duplicate-signup rejection is implemented by catching its
 * collision, so without the index two accounts can share an address and
 * nothing anywhere notices.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { createMongoStore } from '../stores/mongo.js';
import { runStoreContract } from './store-contract.js';

const URI = process.env.MONGO_TEST_URI;

/*
 * Every test in this file carries this. node:test has no file-level skip
 * that also covers the imported contract, so the flag is passed down.
 */
const skip = URI
  ? false
  : 'set MONGO_TEST_URI to run the Mongo store tests (see the header)';

if (skip) {
  test('Mongo store integration', { skip }, () => {});
}

if (URI) {
  let store;

  test.before(async () => {
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 8000 });

    /*
     * Build the indexes before anything runs.
     *
     * Mongoose creates indexes in the background and does NOT wait, so
     * without this the first few tests race the unique index on emailKey
     * - and a duplicate-signup test that runs before the index exists
     * passes a document it should have rejected. Intermittently. In CI.
     */
    store = createMongoStore({ randomId: () => crypto.randomUUID() });
    await Promise.all(
      Object.values(mongoose.models).map((model) => model.createIndexes())
    );
  });

  test.after(async () => {
    // Drop the whole test database, then disconnect.
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.connection.close();
    }
  });

  /** Empty every collection between tests, keeping the indexes. */
  const cleanup = async () => {
    const collections = await mongoose.connection.db.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
  };

  /* ---------------------------------------------------------------- *
   * The same contract the memory store passes
   * ---------------------------------------------------------------- */

  runStoreContract(test, {
    label: 'mongo',
    makeStore: async () => store,
    cleanup,
  });

  /* ---------------------------------------------------------------- *
   * Mongo-specific: the indexes the behaviour depends on
   * ---------------------------------------------------------------- */

  test('[mongo] emailKey has a UNIQUE index', async () => {
    const indexes = await mongoose.connection
      .collection('wayline_users')
      .indexes();

    const unique = indexes.find(
      (index) => index.key?.emailKey === 1 && index.unique === true
    );

    assert.ok(
      unique,
      'no unique index on emailKey - duplicate signup detection relies on ' +
        'its collision, so without it two accounts can share an address'
    );
  });

  test('[mongo] the unique index is enforced by the database, not by code', async () => {
    await cleanup();

    // Insert straight through the driver, bypassing createUser entirely.
    const collection = mongoose.connection.collection('wayline_users');
    await collection.insertOne({
      _id: 'u1',
      email: 'ada@example.com',
      emailKey: 'ada@example.com',
      passwordHash: 'h',
    });

    await assert.rejects(
      () =>
        collection.insertOne({
          _id: 'u2',
          email: 'ADA@example.com',
          emailKey: 'ada@example.com',
          passwordHash: 'h',
        }),
      (error) => error.code === 11000,
      'the database itself must refuse the duplicate'
    );
  });

  test('[mongo] refresh tokens have a TTL index', async () => {
    const indexes = await mongoose.connection
      .collection('wayline_refresh_tokens')
      .indexes();

    const ttl = indexes.find(
      (index) =>
        index.key?.expiresAt === 1 && index.expireAfterSeconds === 0
    );

    assert.ok(
      ttl,
      'no TTL index on expiresAt - the collection would grow forever, ' +
        'because the only code that touches a token is the code redeeming it'
    );
  });

  test('[mongo] the usage query is indexed', async () => {
    // The dashboard asks for one org, recent first, on every page load.
    const indexes = await mongoose.connection.collection('wayline_usage').indexes();

    const compound = indexes.find(
      (index) => index.key?.orgId === 1 && index.key?.at === -1
    );

    assert.ok(compound, 'usage needs a { orgId: 1, at: -1 } index');
  });

  test('[mongo] membership is unique per person per org', async () => {
    const indexes = await mongoose.connection
      .collection('wayline_memberships')
      .indexes();

    const unique = indexes.find(
      (index) =>
        index.key?.orgId === 1 && index.key?.userId === 1 && index.unique === true
    );

    assert.ok(unique, 'membership needs a unique { orgId, userId } index');
  });

  /* ---------------------------------------------------------------- *
   * Mongo-specific: the Mixed-field trap
   * ---------------------------------------------------------------- */

  test('[mongo] a branding update actually reaches the database', async () => {
    await cleanup();

    const owner = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({
      name: 'O',
      slug: 'o',
      ownerId: owner.id,
      branding: { name: 'Before' },
    });

    await store.updateOrgBranding(org.id, { primaryColor: '#2f6fd0' });

    /*
     * Read through the raw driver, not through the store.
     *
     * branding is a Mixed field and Mongoose does not change-track those.
     * Without markModified() the save is a silent no-op - and the Mongoose
     * document in memory still shows the new value, so a re-read via the
     * store's own cache-free path is the only thing that catches it. Going
     * through the driver removes all doubt.
     */
    const raw = await mongoose.connection
      .collection('wayline_orgs')
      .findOne({ _id: org.id });

    assert.equal(
      raw.branding.primaryColor,
      '#2f6fd0',
      'branding did not persist - markModified() is missing or ineffective'
    );
    assert.equal(raw.branding.name, 'Before', 'the merge dropped a field');
  });

  /* ---------------------------------------------------------------- *
   * Mongo-specific: the tenant boundary, in the query
   * ---------------------------------------------------------------- */

  test('[mongo] findTrip scopes by orgId in the query itself', async () => {
    await cleanup();

    const a = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const orgA = await store.createOrg({ name: 'A', slug: 'a', ownerId: a.id });
    const saved = await store.saveTrip({ orgId: orgA.id, trip: { destination: 'Kyoto' } });

    // A plausible-looking but wrong org id must not match.
    assert.equal(await store.findTrip('not-an-org', saved.id), null);

    // And the document really is there - so the null above is the scope
    // working, not the row being absent.
    const raw = await mongoose.connection
      .collection('wayline_saved_trips')
      .findOne({ _id: saved.id });
    assert.ok(raw, 'the trip should exist in the database');
    assert.equal(raw.orgId, orgA.id);
  });

  test('[mongo] revokeApiKey will not revoke twice', async () => {
    await cleanup();

    const a = await store.createUser({ email: 'a@b.com', passwordHash: 'h' });
    const org = await store.createOrg({ name: 'A', slug: 'a', ownerId: a.id });

    await store.createApiKey({
      orgId: org.id,
      id: 'eeeeeeeeeeee',
      hash: 'f'.repeat(64),
      environment: 'live',
      last4: 'wxyz',
    });

    const first = await store.revokeApiKey(org.id, 'eeeeeeeeeeee');
    assert.ok(first.revokedAt);

    // The query includes revokedAt: null, so a second revoke is a no-op
    // rather than silently moving the timestamp.
    assert.equal(await store.revokeApiKey(org.id, 'eeeeeeeeeeee'), null);
  });

  /* ---------------------------------------------------------------- *
   * Mongo-specific: durability
   * ---------------------------------------------------------------- */

  test('[mongo] data survives a new store instance', async () => {
    await cleanup();

    const user = await store.createUser({ email: 'durable@b.com', passwordHash: 'h' });

    // The whole point of this store, and the one thing the memory store
    // cannot do.
    const second = createMongoStore({ randomId: () => crypto.randomUUID() });
    const found = await second.findUserByEmail('durable@b.com');

    assert.equal(found.id, user.id);
  });
}
