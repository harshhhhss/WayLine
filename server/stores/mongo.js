/**
 * The durable store.
 *
 * ============================= UNVERIFIED =============================
 * This file has NEVER RUN against a database. MongoDB is not installed on
 * the machine it was written on and Docker is not available, so there was
 * nothing to point it at.
 *
 * Its INTERFACE is verified: the in-memory store in ./index.js is the
 * reference implementation and the whole tenancy suite runs against it,
 * so the semantics are pinned. What is unverified is that this file
 * reproduces them on Mongo.
 *
 * See docs/unverified.md for the five things to check first - the unique
 * index on emailKey and the orgId scoping in findTrip/revokeApiKey being
 * the two that matter most.
 * ======================================================================
 *
 * Implements exactly the interface in stores/index.js, backed by Mongoose.
 * The in-memory store is the reference implementation - it is what the
 * tests run against - and this one must behave identically, including the
 * parts that are easy to get wrong:
 *
 *   - `findTrip` enforces the tenant scope INSIDE the query, so a route
 *     that forgets to pass an orgId cannot read another tenant's row;
 *   - `revokeApiKey` is scoped by orgId for the same reason;
 *   - `createUser` turns a duplicate-key collision into the same
 *     EMAIL_TAKEN error the memory store throws, rather than leaking a
 *     driver error through to the caller.
 *
 * INDEXES ARE NOT OPTIONAL HERE. `apiKeys.id` is looked up on every single
 * authenticated API request, and `users.emailKey` on every sign-in; both
 * are declared unique below, which creates the index and enforces the
 * constraint in one go.
 */

import mongoose from 'mongoose';

const { Schema } = mongoose;

/* ------------------------------------------------------------------ *
 * Schemas
 * ------------------------------------------------------------------ */

const userSchema = new Schema({
  _id: { type: String },
  email: { type: String, required: true },
  // Lowercased, and the thing uniqueness is actually enforced on - two
  // accounts differing only in case are the same account to a human.
  emailKey: { type: String, required: true, unique: true, index: true },
  passwordHash: { type: String, required: true },
  name: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});

const orgSchema = new Schema({
  _id: { type: String },
  name: { type: String, required: true },
  slug: { type: String, required: true, index: true },
  ownerId: { type: String, required: true },
  branding: { type: Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now },
});

const membershipSchema = new Schema({
  orgId: { type: String, required: true, index: true },
  userId: { type: String, required: true, index: true },
  role: { type: String, enum: ['owner', 'member'], required: true },
  createdAt: { type: Date, default: Date.now },
});
// One membership per person per organization.
membershipSchema.index({ orgId: 1, userId: 1 }, { unique: true });

const apiKeySchema = new Schema({
  _id: { type: String }, // the public key id
  orgId: { type: String, required: true, index: true },
  hash: { type: String, required: true },
  environment: { type: String, enum: ['live', 'test'], required: true },
  last4: { type: String, default: '' },
  name: { type: String, default: '' },
  createdBy: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
  lastUsedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
});

const refreshSchema = new Schema({
  _id: { type: String }, // the token hash
  userId: { type: String, required: true, index: true },
  expiresAt: { type: Date, required: true },
});
/*
 * A TTL index: Mongo deletes expired sessions itself. Without it the
 * collection grows forever and nothing ever cleans it, because the only
 * code that touches a refresh token is the code redeeming it.
 */
refreshSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const usageSchema = new Schema({
  orgId: { type: String, required: true, index: true },
  keyId: { type: String, default: null },
  operation: { type: String, required: true },
  ok: { type: Boolean, default: true },
  ms: { type: Number, default: 0 },
  environment: { type: String, default: 'live' },
  modelCalls: { type: Number, default: 0 },
  geocodeCalls: { type: Number, default: 0 },
  at: { type: Date, default: Date.now, index: true },
});
// The query the dashboard makes: one org, recent first.
usageSchema.index({ orgId: 1, at: -1 });

const savedTripSchema = new Schema({
  _id: { type: String },
  orgId: { type: String, default: null, index: true },
  trip: { type: Schema.Types.Mixed, required: true },
  createdAt: { type: Date, default: Date.now },
});

/* ------------------------------------------------------------------ *
 * The store
 * ------------------------------------------------------------------ */

const model = (name, schema, collection) =>
  mongoose.models[name] || mongoose.model(name, schema, collection);

/** Strip Mongoose internals and present `id` rather than `_id`. */
function shape(doc) {
  if (!doc) return null;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  if (plain._id !== undefined) {
    plain.id = plain._id;
    delete plain._id;
  }
  delete plain.__v;
  return plain;
}

export function createMongoStore({ randomId = () => crypto.randomUUID() } = {}) {
  const User = model('WaylineUser', userSchema, 'wayline_users');
  const Org = model('WaylineOrg', orgSchema, 'wayline_orgs');
  const Membership = model('WaylineMembership', membershipSchema, 'wayline_memberships');
  const ApiKey = model('WaylineApiKey', apiKeySchema, 'wayline_api_keys');
  const Refresh = model('WaylineRefresh', refreshSchema, 'wayline_refresh_tokens');
  const Usage = model('WaylineUsage', usageSchema, 'wayline_usage');
  const SavedTrip = model('WaylineSavedTrip', savedTripSchema, 'wayline_saved_trips');

  return {
    kind: 'mongo',
    durable: true,

    async reset() {
      // Only ever called by tests, and never against a real database.
      throw new Error('reset() is not available on the Mongo store.');
    },

    /* ----------------------------- users ---------------------------- */

    async createUser({ email, passwordHash, name }) {
      try {
        const doc = await User.create({
          _id: randomId(),
          email,
          emailKey: String(email).toLowerCase(),
          passwordHash,
          name: name || '',
        });
        return shape(doc);
      } catch (error) {
        // 11000 is a unique-index collision. Translated to the same error
        // the memory store raises, so callers need not know the backend.
        if (error?.code === 11000) {
          const taken = new Error('An account with that email already exists.');
          taken.code = 'EMAIL_TAKEN';
          throw taken;
        }
        throw error;
      }
    },

    async findUserByEmail(email) {
      return shape(await User.findOne({ emailKey: String(email).toLowerCase() }));
    },

    async findUserById(id) {
      return shape(await User.findById(id));
    },

    async updateUserPasswordHash(id, passwordHash) {
      return shape(
        await User.findByIdAndUpdate(id, { passwordHash }, { new: true })
      );
    },

    /* ------------------------------ orgs ---------------------------- */

    async createOrg({ name, slug, ownerId, branding }) {
      const doc = await Org.create({
        _id: randomId(),
        name,
        slug,
        ownerId,
        branding: branding || {},
      });
      await this.addMember({ orgId: doc._id, userId: ownerId, role: 'owner' });
      return shape(doc);
    },

    async findOrgById(id) {
      return shape(await Org.findById(id));
    },

    async findOrgBySlug(slug) {
      return shape(await Org.findOne({ slug }));
    },

    async listOrgs() {
      return (await Org.find().limit(1000)).map(shape);
    },

    async updateOrgBranding(id, branding) {
      const org = await Org.findById(id);
      if (!org) return null;
      org.branding = { ...(org.branding || {}), ...branding };
      org.markModified('branding');
      await org.save();
      return shape(org);
    },

    /* --------------------------- membership ------------------------- */

    async addMember({ orgId, userId, role }) {
      const doc = await Membership.findOneAndUpdate(
        { orgId, userId },
        { orgId, userId, role },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      return shape(doc);
    },

    async findMembership(orgId, userId) {
      return shape(await Membership.findOne({ orgId, userId }));
    },

    async listMemberships(userId) {
      return (await Membership.find({ userId })).map(shape);
    },

    async listMembers(orgId) {
      return (await Membership.find({ orgId })).map(shape);
    },

    async removeMember(orgId, userId) {
      const result = await Membership.deleteOne({ orgId, userId });
      return result.deletedCount > 0;
    },

    /* ---------------------------- api keys -------------------------- */

    async createApiKey({ orgId, id, hash, environment, last4, name, createdBy }) {
      const doc = await ApiKey.create({
        _id: id,
        orgId,
        hash,
        environment,
        last4,
        name: name || '',
        createdBy: createdBy || null,
      });
      return shape(doc);
    },

    async findApiKeyById(id) {
      return shape(await ApiKey.findById(id));
    },

    async listApiKeys(orgId) {
      return (await ApiKey.find({ orgId }).sort({ createdAt: -1 })).map(shape);
    },

    async revokeApiKey(orgId, id) {
      // Scoped by orgId in the QUERY: one tenant cannot revoke another's
      // key even by guessing its id.
      return shape(
        await ApiKey.findOneAndUpdate(
          { _id: id, orgId, revokedAt: null },
          { revokedAt: new Date() },
          { new: true }
        )
      );
    },

    async touchApiKey(id) {
      await ApiKey.updateOne({ _id: id }, { lastUsedAt: new Date() });
    },

    /* --------------------------- refresh ---------------------------- */

    async storeRefreshToken({ hash, userId, expiresAt }) {
      await Refresh.findByIdAndUpdate(
        hash,
        { _id: hash, userId, expiresAt },
        { upsert: true }
      );
    },

    async findRefreshToken(hash) {
      const doc = await Refresh.findById(hash);
      if (!doc) return null;
      /*
       * Checked in code as well as by the TTL index. Mongo's TTL sweeper
       * runs about once a minute, so an expired token can still be
       * present - and "about a minute" is a long time for a credential
       * that is supposed to be dead.
       */
      if (doc.expiresAt < new Date()) {
        await Refresh.deleteOne({ _id: hash });
        return null;
      }
      return { hash: doc._id, userId: doc.userId, expiresAt: doc.expiresAt };
    },

    async deleteRefreshToken(hash) {
      const result = await Refresh.deleteOne({ _id: hash });
      return result.deletedCount > 0;
    },

    async deleteRefreshTokensForUser(userId) {
      await Refresh.deleteMany({ userId });
    },

    /* ----------------------------- usage ---------------------------- */

    async recordUsage(event) {
      await Usage.create(event);
    },

    async usageSince(orgId, since) {
      return (
        await Usage.find({ orgId, at: { $gte: since } })
          .sort({ at: -1 })
          .limit(50_000)
      ).map(shape);
    },

    /* ----------------------------- trips ---------------------------- */

    async saveTrip({ orgId, trip }) {
      const doc = await SavedTrip.create({
        _id: randomId(),
        orgId: orgId || null,
        trip,
      });
      return shape(doc);
    },

    async findTrip(orgId, id) {
      // The tenant scope is part of the QUERY, so it cannot be forgotten
      // by a caller.
      return shape(await SavedTrip.findOne({ _id: id, orgId: orgId || null }));
    },

    async listTrips(orgId, { limit = 20 } = {}) {
      return (
        await SavedTrip.find({ orgId: orgId || null })
          .sort({ createdAt: -1 })
          .limit(Math.min(100, limit))
      ).map(shape);
    },
  };
}

export default createMongoStore;
