/**
 * Where accounts, organizations, API keys and usage live.
 *
 * TWO IMPLEMENTATIONS BEHIND ONE INTERFACE
 *
 * `mongo`  - the real one. Used whenever MONGO_URI is set and connected.
 * `memory` - an in-process Map. Used otherwise.
 *
 * The memory store is not a toy stand-in; it does three jobs the product
 * actually needs:
 *
 *   1. The test suite exercises every tenancy path - sign-up, roles, key
 *      issuance, metering, cross-tenant isolation - with no database and
 *      no container. Those are the paths where a bug is a data breach, so
 *      "we could not test it locally" was not an acceptable answer.
 *   2. CI runs the same way, with no services and no secrets.
 *   3. A buyer evaluating the product can run it and click around before
 *      provisioning anything.
 *
 * It is NOT durable and says so: everything disappears on restart, and the
 * config audit makes running production without MONGO_URI a warning.
 *
 * WHY NOT JUST USE MONGO FOR TESTS
 * Because then there are no tests. Mongo is not installed on every
 * developer's machine, it is not in the CI job, and a test suite that only
 * runs where a database happens to exist is a test suite that stops being
 * run.
 */

import { randomUUID } from 'node:crypto';

import { createLogger } from '../services/logger.js';
import { isConnected } from '../db.js';

const log = createLogger({ module: 'store' });

/* ================================================================== *
 * The in-memory implementation
 * ================================================================== */

function createMemoryStore() {
  const users = new Map(); // id -> user
  const usersByEmail = new Map(); // lowercased email -> id
  const orgs = new Map(); // id -> org
  const memberships = new Map(); // `${orgId}:${userId}` -> membership
  const apiKeys = new Map(); // keyId -> record
  const refreshTokens = new Map(); // hash -> { userId, expiresAt }
  const usage = []; // append-only events
  const trips = new Map(); // id -> trip (scoped by orgId)

  const clone = (value) =>
    value === null || value === undefined ? value : structuredClone(value);

  return {
    kind: 'memory',
    durable: false,

    async reset() {
      users.clear();
      usersByEmail.clear();
      orgs.clear();
      memberships.clear();
      apiKeys.clear();
      refreshTokens.clear();
      usage.length = 0;
      trips.clear();
    },

    /* ----------------------------- users ---------------------------- */

    async createUser({ email, passwordHash, name }) {
      const key = email.toLowerCase();
      if (usersByEmail.has(key)) {
        const error = new Error('An account with that email already exists.');
        error.code = 'EMAIL_TAKEN';
        throw error;
      }

      const user = {
        id: randomUUID(),
        email,
        emailKey: key,
        passwordHash,
        name: name || '',
        createdAt: new Date(),
      };

      users.set(user.id, user);
      usersByEmail.set(key, user.id);
      return clone(user);
    },

    async findUserByEmail(email) {
      const id = usersByEmail.get(String(email).toLowerCase());
      return id ? clone(users.get(id)) : null;
    },

    async findUserById(id) {
      return clone(users.get(id)) || null;
    },

    async updateUserPasswordHash(id, passwordHash) {
      const user = users.get(id);
      if (!user) return null;
      user.passwordHash = passwordHash;
      return clone(user);
    },

    /* ------------------------------ orgs ---------------------------- */

    async createOrg({ name, slug, ownerId, branding }) {
      const org = {
        id: randomUUID(),
        name,
        slug,
        ownerId,
        branding: branding || {},
        createdAt: new Date(),
      };
      orgs.set(org.id, org);
      await this.addMember({ orgId: org.id, userId: ownerId, role: 'owner' });
      return clone(org);
    },

    async findOrgById(id) {
      return clone(orgs.get(id)) || null;
    },

    async findOrgBySlug(slug) {
      for (const org of orgs.values()) {
        if (org.slug === slug) return clone(org);
      }
      return null;
    },

    async listOrgs() {
      return [...orgs.values()].map(clone);
    },

    async updateOrgBranding(id, branding) {
      const org = orgs.get(id);
      if (!org) return null;
      org.branding = { ...org.branding, ...branding };
      return clone(org);
    },

    /* --------------------------- membership ------------------------- */

    async addMember({ orgId, userId, role }) {
      const membership = { orgId, userId, role, createdAt: new Date() };
      memberships.set(`${orgId}:${userId}`, membership);
      return clone(membership);
    },

    async findMembership(orgId, userId) {
      return clone(memberships.get(`${orgId}:${userId}`)) || null;
    },

    async listMemberships(userId) {
      return [...memberships.values()]
        .filter((m) => m.userId === userId)
        .map(clone);
    },

    async listMembers(orgId) {
      return [...memberships.values()]
        .filter((m) => m.orgId === orgId)
        .map(clone);
    },

    async removeMember(orgId, userId) {
      return memberships.delete(`${orgId}:${userId}`);
    },

    /* ---------------------------- api keys -------------------------- */

    async createApiKey({ orgId, id, hash, environment, last4, name, createdBy }) {
      const record = {
        id,
        orgId,
        hash,
        environment,
        last4,
        name: name || '',
        createdBy: createdBy || null,
        createdAt: new Date(),
        lastUsedAt: null,
        revokedAt: null,
      };
      apiKeys.set(id, record);
      return clone(record);
    },

    async findApiKeyById(id) {
      return clone(apiKeys.get(id)) || null;
    },

    async listApiKeys(orgId) {
      return [...apiKeys.values()].filter((k) => k.orgId === orgId).map(clone);
    },

    async revokeApiKey(orgId, id) {
      const record = apiKeys.get(id);
      // Scoped by orgId: one tenant must not be able to revoke another's.
      if (!record || record.orgId !== orgId) return null;
      record.revokedAt = new Date();
      return clone(record);
    },

    async touchApiKey(id) {
      const record = apiKeys.get(id);
      if (record) record.lastUsedAt = new Date();
    },

    /* --------------------------- refresh ---------------------------- */

    async storeRefreshToken({ hash, userId, expiresAt }) {
      refreshTokens.set(hash, { hash, userId, expiresAt });
    },

    async findRefreshToken(hash) {
      const found = refreshTokens.get(hash);
      if (!found) return null;
      if (found.expiresAt < new Date()) {
        refreshTokens.delete(hash);
        return null;
      }
      return clone(found);
    },

    async deleteRefreshToken(hash) {
      return refreshTokens.delete(hash);
    },

    async deleteRefreshTokensForUser(userId) {
      for (const [hash, record] of refreshTokens) {
        if (record.userId === userId) refreshTokens.delete(hash);
      }
    },

    /* ----------------------------- usage ---------------------------- */

    async recordUsage(event) {
      usage.push({ ...event, id: randomUUID(), at: event.at || new Date() });
    },

    async usageSince(orgId, since) {
      return usage
        .filter((e) => e.orgId === orgId && e.at >= since)
        .map(clone);
    },

    /* ----------------------------- trips ---------------------------- */

    async saveTrip({ orgId, trip }) {
      const record = {
        id: randomUUID(),
        orgId: orgId || null,
        trip,
        createdAt: new Date(),
      };
      trips.set(record.id, record);
      return clone(record);
    },

    async findTrip(orgId, id) {
      const record = trips.get(id);
      /*
       * The tenancy check lives HERE, not in the route.
       *
       * A route that forgets it is a cross-tenant read, and routes are
       * where people forget things. Making the store incapable of
       * returning another tenant's row means the mistake cannot be made
       * one layer up.
       */
      if (!record) return null;
      if ((record.orgId || null) !== (orgId || null)) return null;
      return clone(record);
    },

    async listTrips(orgId, { limit = 20 } = {}) {
      return [...trips.values()]
        .filter((t) => (t.orgId || null) === (orgId || null))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, limit)
        .map(clone);
    },
  };
}

/* ================================================================== *
 * Selection
 * ================================================================== */

let active = null;

/**
 * The store this process is using.
 *
 * Chosen once and cached: a store that changes identity mid-process would
 * mean data written before a reconnect is invisible afterwards.
 */
export function getStore() {
  if (active) return active;

  /*
   * Falls back to memory rather than throwing.
   *
   * An earlier version threw here when Mongo was connected but initStore()
   * had not run - which meant every account route returned 500 in exactly
   * the configuration this feature exists for. A store is infrastructure;
   * it does not get to take the server down because of its own startup
   * ordering.
   */
  active = createMemoryStore();
  log.warn(
    'using the in-memory store - accounts, organizations and API keys will ' +
      'be lost on restart. Set MONGO_URI for anything beyond a demo.'
  );
  return active;
}

/**
 * Choose the store, once, at startup.
 *
 * Called from server.js AFTER the database connection has been attempted,
 * so the choice reflects whether Mongo actually answered rather than
 * whether a URI was present.
 */
export async function initStore() {
  if (isConnected()) {
    const { createMongoStore } = await import('./mongo.js');
    active = createMongoStore({ randomId: () => randomUUID() });
    log.info('using the durable store', { kind: 'mongo' });
    return active;
  }

  active = createMemoryStore();
  log.warn(
    'no database connected - accounts, organizations and API keys are ' +
      'in memory and will be lost on restart.'
  );
  return active;
}

/** Install a store explicitly. Used at startup and by tests. */
export function setStore(store) {
  active = store;
  return active;
}

/** Replace the active store with a fresh in-memory one. Tests only. */
export function useMemoryStore() {
  active = createMemoryStore();
  return active;
}

export { createMemoryStore };
export default { getStore, setStore, useMemoryStore, createMemoryStore, initStore };
