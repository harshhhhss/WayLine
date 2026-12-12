/**
 * Session tokens.
 *
 * HS256 JWTs via `jsonwebtoken`, signed with a server-side secret.
 *
 * WHY A LIBRARY AND NOT node:crypto
 * The JWT format is easy to implement and notoriously easy to implement
 * insecurely - the `alg: none` acceptance bug and the HS256/RS256
 * confusion attack both come from hand-rolled verification. `verify` below
 * pins the algorithm explicitly for exactly that reason, which is the one
 * thing you must do even with a library.
 *
 * WHY SHORT-LIVED ACCESS TOKENS PLUS A REFRESH TOKEN
 * A JWT cannot be revoked - that is the trade for not hitting the database
 * on every request. So the access token lives 15 minutes, which bounds how
 * long a stolen one is useful, and the refresh token is long-lived but
 * stored server-side where it CAN be revoked. Signing somebody out then
 * actually signs them out, within one access-token lifetime.
 */

import { randomBytes, createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';

import { config } from '../../config/index.js';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

const ALGORITHM = 'HS256';
const ISSUER = 'wayline';

/** Thrown for anything a caller should see as "not signed in". */
export class TokenError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TokenError';
    this.status = 401;
    this.expose = true;
  }
}

/**
 * The signing secret.
 *
 * Deliberately NOT given a default. A hard-coded fallback secret is the
 * single worst thing in this file's category of mistake: every deployment
 * that forgot to set the variable would share it, and anyone reading this
 * open-source repository could mint a valid token for any of them.
 *
 * config/index.js makes a missing secret a fatal error in production. In
 * development a random one is generated per process, which means restarts
 * sign you out - mildly annoying, and far better than a shared default.
 */
let developmentSecret = null;

export function signingSecret(cfg = config) {
  if (cfg.AUTH_SECRET) return cfg.AUTH_SECRET;

  if (cfg.NODE_ENV === 'production') {
    throw new Error(
      'AUTH_SECRET is not set. Refusing to sign tokens with a generated secret in production.'
    );
  }

  if (!developmentSecret) {
    developmentSecret = randomBytes(32).toString('hex');
  }
  return developmentSecret;
}

/** Reset the generated development secret. Tests only. */
export function resetDevelopmentSecret() {
  developmentSecret = null;
}

/**
 * Sign an access token.
 *
 * The payload is deliberately minimal: an id, the tenant, and the role.
 * Anything else - an email address, a name, a plan - would be duplicated
 * state that goes stale the moment it changes, and a JWT payload is only
 * base64, not encrypted, so it is visible to anyone holding the token.
 */
export function signAccessToken({ userId, orgId, role }, cfg = config) {
  if (!userId) throw new Error('userId is required');

  return jwt.sign(
    {
      sub: String(userId),
      org: orgId ? String(orgId) : undefined,
      role: role || undefined,
      typ: 'access',
    },
    signingSecret(cfg),
    {
      algorithm: ALGORITHM,
      expiresIn: ACCESS_TTL_SECONDS,
      issuer: ISSUER,
    }
  );
}

/**
 * Verify an access token.
 *
 * `algorithms` is pinned. Without it, a token claiming `alg: none` - or
 * claiming HS256 while the server expects RS256 - is the classic JWT
 * bypass. This is the line that matters most in the file.
 */
export function verifyAccessToken(token, cfg = config) {
  if (typeof token !== 'string' || !token) {
    throw new TokenError('No token supplied.');
  }

  let payload;
  try {
    payload = jwt.verify(token, signingSecret(cfg), {
      algorithms: [ALGORITHM],
      issuer: ISSUER,
    });
  } catch (error) {
    // The reason is logged, never returned: "expired" vs "malformed" vs
    // "bad signature" tells an attacker which part to work on.
    if (error.name === 'TokenExpiredError') {
      throw new TokenError('Your session has expired. Sign in again.');
    }
    throw new TokenError('Not signed in.');
  }

  if (payload.typ !== 'access') {
    // A refresh token presented as an access token. They have different
    // lifetimes for a reason, so the swap must not work.
    throw new TokenError('Not signed in.');
  }

  return { userId: payload.sub, orgId: payload.org || null, role: payload.role || null };
}

/* ------------------------------------------------------------------ *
 * Refresh tokens
 * ------------------------------------------------------------------ */

/**
 * Mint a refresh token.
 *
 * Opaque random bytes, not a JWT: the entire point is that it is checked
 * against the database, so a self-contained token would buy nothing and
 * could not be revoked.
 *
 * The hash is what gets stored. A stolen database must not yield usable
 * sessions - same reasoning as API keys, and the same fast hash, because
 * this is 32 bytes of CSPRNG output rather than a human-chosen secret.
 */
export function generateRefreshToken() {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    hash: hashRefreshToken(token),
    expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
  };
}

export function hashRefreshToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex');
}

/**
 * Pull a bearer token out of an Authorization header.
 *
 * Returns null rather than throwing: a request with no header is not
 * signed in, which is an ordinary state and not an error.
 */
export function bearerFrom(header) {
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export default {
  signAccessToken,
  verifyAccessToken,
  generateRefreshToken,
  hashRefreshToken,
  bearerFrom,
  TokenError,
};
