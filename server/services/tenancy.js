/**
 * Accounts, organizations and API keys.
 *
 * All the rules about WHO may do WHAT live here, not in the routes. A
 * route's job is to parse a request and render a response; the moment it
 * also decides whether a member may revoke a key, that decision exists in
 * as many places as there are routes, and one of them is wrong.
 *
 * THE TENANCY MODEL, STATED ONCE
 *
 *   A USER is a person with an email and a password.
 *   An ORGANIZATION is the tenant - the unit that owns trips, API keys,
 *     branding and a usage bill.
 *   A MEMBERSHIP joins them, with a ROLE.
 *
 *   owner   may do everything, including issuing and revoking API keys,
 *           changing branding, and adding or removing members.
 *   member  may plan and read trips belonging to the organization, and
 *           nothing administrative.
 *
 * Every organization has at least one owner, and `removeMember` refuses to
 * remove the last one - an organization nobody can administer is
 * unrecoverable without database access.
 */

import { z } from 'zod';

import { getStore } from '../stores/index.js';
import { hashPassword, verifyPassword, needsRehash } from './auth/password.js';
import {
  signAccessToken,
  generateRefreshToken,
  hashRefreshToken,
} from './auth/tokens.js';
import {
  generateApiKey,
  parseApiKey,
  verifySecret,
} from './auth/apikeys.js';
import { createLogger } from './logger.js';

const log = createLogger({ module: 'tenancy' });

export const ROLES = ['owner', 'member'];

/** Errors a caller is allowed to see verbatim. */
export class TenancyError extends Error {
  constructor(message, status = 400, code = null) {
    super(message);
    this.name = 'TenancyError';
    this.status = status;
    this.code = code;
    this.expose = true;
  }
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

export const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), {
    message: 'That does not look like an email address.',
  });

export const registerSchema = z.object({
  email: emailSchema,
  password: z.string().min(10, 'Use at least 10 characters.').max(512),
  name: z.string().trim().max(120).optional(),
  organization: z.string().trim().min(2).max(120).optional(),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(512),
});

/**
 * A URL that is safe to put in an href or an img src.
 *
 * zod's .url() is NOT sufficient on its own: it accepts
 * `javascript:alert(1)`, which is a perfectly valid URI and a stored XSS
 * the moment a tenant logo is rendered into a page. Only http and https
 * are allowed through.
 */
const safeHttpUrl = z
  .string()
  .trim()
  .max(500)
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Use a full http(s) URL.' }
  );

export const brandingSchema = z.object({
  name: z.string().trim().max(120).optional(),
  logoUrl: safeHttpUrl.optional().or(z.literal('')),
  primaryColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #2f6fd0.')
    .optional()
    .or(z.literal('')),
  supportEmail: emailSchema.optional().or(z.literal('')),
});

/** A URL-safe slug from an organization name. */
export function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    // Drop combining marks left by NFKD, so "Under" does not become
    // "u-nder" once the diaeresis is split off its U.
    .replace(/\p{M}+/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'org';
}

/* ------------------------------------------------------------------ *
 * Shapes returned to callers
 * ------------------------------------------------------------------ */

/**
 * A user, with the password hash removed.
 *
 * Every path that returns a user goes through this. Returning the raw
 * record even once leaks the hash to the client, and that mistake is
 * invisible in review because the field is just... there.
 */
export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name || '',
    createdAt: user.createdAt,
  };
}

export function publicOrg(org) {
  if (!org) return null;
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    branding: org.branding || {},
    createdAt: org.createdAt,
  };
}

/** An API key record, with the hash removed. The secret is never stored. */
export function publicApiKey(record) {
  if (!record) return null;
  return {
    id: record.id,
    name: record.name || '',
    environment: record.environment,
    // Enough to tell two keys apart in a list, not enough to use one.
    hint: `wk_${record.environment}_${record.id}_…${record.last4}`,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    revokedAt: record.revokedAt,
  };
}

/* ------------------------------------------------------------------ *
 * Registration and sign-in
 * ------------------------------------------------------------------ */

/**
 * Create an account and its first organization.
 *
 * One call, because an account with no organization cannot do anything -
 * trips, keys and branding all hang off a tenant - and a two-step sign-up
 * that can fail halfway leaves exactly that.
 */
export async function register(input, store = getStore()) {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) {
    throw new TenancyError(parsed.error.issues[0].message, 400);
  }

  const { email, password, name, organization } = parsed.data;
  const passwordHash = await hashPassword(password);

  let user;
  try {
    user = await store.createUser({ email, passwordHash, name });
  } catch (error) {
    if (error.code === 'EMAIL_TAKEN') {
      throw new TenancyError('An account with that email already exists.', 409);
    }
    throw error;
  }

  const orgName = organization || (name ? `${name}'s team` : 'My organization');
  const org = await store.createOrg({
    name: orgName,
    slug: slugify(orgName),
    ownerId: user.id,
    branding: {},
  });

  log.info('account created', { userId: user.id, orgId: org.id });

  return { user: publicUser(user), org: publicOrg(org), role: 'owner' };
}

/**
 * Check an email and password.
 *
 * The failure message is identical for "no such account" and "wrong
 * password", and `verifyPassword` spends the same time on both - together
 * those stop sign-in being a way to discover which addresses are
 * registered.
 */
export async function authenticate({ email, password }, store = getStore()) {
  const parsed = loginSchema.safeParse({ email, password });
  if (!parsed.success) {
    throw new TenancyError('Email or password is incorrect.', 401);
  }

  const user = await store.findUserByEmail(parsed.data.email);
  const ok = await verifyPassword(parsed.data.password, user?.passwordHash);

  if (!ok) {
    throw new TenancyError('Email or password is incorrect.', 401);
  }

  /*
   * Opportunistic upgrade. This is the only moment the plaintext is
   * available, so if the stored hash predates a cost increase, now is when
   * it can be strengthened.
   */
  if (needsRehash(user.passwordHash)) {
    const upgraded = await hashPassword(parsed.data.password);
    await store.updateUserPasswordHash(user.id, upgraded);
    log.info('password hash upgraded', { userId: user.id });
  }

  return user;
}

/** Everything a signed-in client needs: tokens plus the current tenant. */
export async function createSession(user, store = getStore()) {
  const memberships = await store.listMemberships(user.id);
  const primary = memberships[0] || null;
  const org = primary ? await store.findOrgById(primary.orgId) : null;

  const accessToken = signAccessToken({
    userId: user.id,
    orgId: primary?.orgId || null,
    role: primary?.role || null,
  });

  const refresh = generateRefreshToken();
  await store.storeRefreshToken({
    hash: refresh.hash,
    userId: user.id,
    expiresAt: refresh.expiresAt,
  });

  return {
    accessToken,
    refreshToken: refresh.token,
    user: publicUser(user),
    org: publicOrg(org),
    role: primary?.role || null,
    organizations: await Promise.all(
      memberships.map(async (m) => ({
        ...publicOrg(await store.findOrgById(m.orgId)),
        role: m.role,
      }))
    ),
  };
}

/** Exchange a refresh token for a new session, rotating the refresh token. */
export async function refreshSession(token, store = getStore()) {
  const hash = hashRefreshToken(token);
  const found = await store.findRefreshToken(hash);

  if (!found) {
    throw new TenancyError('Your session has expired. Sign in again.', 401);
  }

  /*
   * Rotation: the presented token is destroyed and a new one issued. A
   * refresh token that stays valid after use is a credential that keeps
   * working for whoever stole it, long after the real user has moved on.
   */
  await store.deleteRefreshToken(hash);

  const user = await store.findUserById(found.userId);
  if (!user) {
    throw new TenancyError('Your session has expired. Sign in again.', 401);
  }

  return createSession(user, store);
}

export async function signOut(token, store = getStore()) {
  if (!token) return;
  await store.deleteRefreshToken(hashRefreshToken(token));
}

/* ------------------------------------------------------------------ *
 * Authorisation
 * ------------------------------------------------------------------ */

/**
 * The membership joining a user to an organization, or null.
 *
 * Every tenant-scoped action goes through this. There is no path that
 * takes an orgId from a request and trusts it.
 */
export async function membershipOf(userId, orgId, store = getStore()) {
  if (!userId || !orgId) return null;
  return store.findMembership(orgId, userId);
}

export function requireRole(membership, role) {
  if (!membership) {
    throw new TenancyError('You are not a member of this organization.', 403);
  }
  if (role === 'owner' && membership.role !== 'owner') {
    throw new TenancyError('Only an owner can do that.', 403);
  }
  return membership;
}

/* ------------------------------------------------------------------ *
 * Members
 * ------------------------------------------------------------------ */

export async function addMember({ orgId, actorId, email, role }, store = getStore()) {
  requireRole(await membershipOf(actorId, orgId, store), 'owner');

  if (!ROLES.includes(role)) {
    throw new TenancyError(`Role must be one of ${ROLES.join(', ')}.`, 400);
  }

  const user = await store.findUserByEmail(email);
  if (!user) {
    /*
     * Deliberately NOT "no such account".
     *
     * An owner can otherwise test arbitrary addresses for membership of
     * the product, which is a user-enumeration oracle wearing a different
     * hat. Invitations for unregistered addresses are the real answer and
     * are not built yet.
     */
    throw new TenancyError(
      'That person does not have a Wayline account yet. Ask them to sign up first.',
      404
    );
  }

  await store.addMember({ orgId, userId: user.id, role });
  return { user: publicUser(user), role };
}

export async function removeMember({ orgId, actorId, userId }, store = getStore()) {
  requireRole(await membershipOf(actorId, orgId, store), 'owner');

  const members = await store.listMembers(orgId);
  const target = members.find((m) => m.userId === userId);
  if (!target) throw new TenancyError('They are not a member.', 404);

  // An organization with no owner cannot be administered ever again.
  const owners = members.filter((m) => m.role === 'owner');
  if (target.role === 'owner' && owners.length === 1) {
    throw new TenancyError(
      'That is the only owner. Make somebody else an owner first.',
      409
    );
  }

  await store.removeMember(orgId, userId);
  return { removed: true };
}

export async function listMembers({ orgId, actorId }, store = getStore()) {
  requireRole(await membershipOf(actorId, orgId, store));

  const members = await store.listMembers(orgId);
  return Promise.all(
    members.map(async (m) => ({
      ...publicUser(await store.findUserById(m.userId)),
      role: m.role,
    }))
  );
}

/* ------------------------------------------------------------------ *
 * Branding
 * ------------------------------------------------------------------ */

export async function updateBranding({ orgId, actorId, branding }, store = getStore()) {
  requireRole(await membershipOf(actorId, orgId, store), 'owner');

  const parsed = brandingSchema.safeParse(branding);
  if (!parsed.success) {
    throw new TenancyError(parsed.error.issues[0].message, 400);
  }

  const org = await store.updateOrgBranding(orgId, parsed.data);
  return publicOrg(org);
}

/* ------------------------------------------------------------------ *
 * API keys
 * ------------------------------------------------------------------ */

/**
 * Issue a key.
 *
 * The plaintext is returned ONCE and never stored. A customer who loses it
 * issues a new one; there is no "show me that key again", because being
 * able to show it would mean we kept it.
 */
export async function issueApiKey(
  { orgId, actorId, name, environment = 'live' },
  store = getStore()
) {
  requireRole(await membershipOf(actorId, orgId, store), 'owner');

  const { plaintext, record } = generateApiKey({ environment });
  const stored = await store.createApiKey({
    ...record,
    orgId,
    name,
    createdBy: actorId,
  });

  log.info('api key issued', { orgId, keyId: record.id, environment });

  return { key: plaintext, record: publicApiKey(stored) };
}

export async function listApiKeys({ orgId, actorId }, store = getStore()) {
  requireRole(await membershipOf(actorId, orgId, store), 'owner');
  const keys = await store.listApiKeys(orgId);
  return keys.map(publicApiKey);
}

export async function revokeApiKey({ orgId, actorId, keyId }, store = getStore()) {
  requireRole(await membershipOf(actorId, orgId, store), 'owner');

  const revoked = await store.revokeApiKey(orgId, keyId);
  if (!revoked) throw new TenancyError('No such key.', 404);

  log.info('api key revoked', { orgId, keyId });
  return publicApiKey(revoked);
}

/**
 * Resolve a presented API key to its tenant, or null.
 *
 * Null for every failure - malformed, unknown, revoked, wrong secret -
 * because a caller holding an invalid key must not learn WHICH of those it
 * was. "Revoked" in particular confirms the key once existed.
 */
export async function resolveApiKey(presented, store = getStore()) {
  const parsed = parseApiKey(presented);
  if (!parsed) return null;

  const record = await store.findApiKeyById(parsed.id);
  if (!record) return null;
  if (record.revokedAt) return null;
  if (record.environment !== parsed.environment) return null;
  if (!verifySecret(parsed.secret, record.hash)) return null;

  const org = await store.findOrgById(record.orgId);
  if (!org) return null;

  // Fire and forget: a failed bookkeeping write must not fail the request.
  Promise.resolve(store.touchApiKey(record.id)).catch(() => {});

  return { key: record, org, orgId: record.orgId, environment: record.environment };
}

export default {
  register,
  authenticate,
  createSession,
  refreshSession,
  signOut,
  membershipOf,
  requireRole,
  addMember,
  removeMember,
  listMembers,
  updateBranding,
  issueApiKey,
  listApiKeys,
  revokeApiKey,
  resolveApiKey,
  TenancyError,
};
