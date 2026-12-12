/**
 * Who is calling, and on whose behalf.
 *
 * TWO WAYS IN, DELIBERATELY SEPARATE
 *
 *   requireUser   a signed-in human, via a bearer JWT. Used by the
 *                 dashboard.
 *   requireApiKey a machine, via `X-API-Key`. Used by /v1.
 *
 * They are not interchangeable and neither falls back to the other. A
 * dashboard endpoint that also accepted an API key would let a key issued
 * for planning trips change the organization's billing details; a /v1
 * endpoint that accepted a session cookie would be usable from a victim's
 * browser by any site on the internet.
 *
 * Both populate `req.auth` with the same shape, so handlers downstream do
 * not care which door was used:
 *
 *   { kind, userId, orgId, role, environment }
 *
 * `req.auth.orgId` is the ONLY tenant identifier a handler may use. An
 * orgId taken from a path, a query or a body is an orgId the caller chose.
 */

import { verifyAccessToken, bearerFrom, TokenError } from '../services/auth/tokens.js';
import { resolveApiKey, membershipOf } from '../services/tenancy.js';
import { getStore } from '../stores/index.js';
import { maskApiKey } from '../services/auth/apikeys.js';

/** A signed-in human. */
export function requireUser() {
  return async function requireUserMiddleware(req, res, next) {
    try {
      const token = bearerFrom(req.get('authorization'));
      const claims = verifyAccessToken(token);

      const store = getStore();
      const user = await store.findUserById(claims.userId);
      if (!user) throw new TokenError('Not signed in.');

      /*
       * The role is re-read from storage rather than trusted from the
       * token. A JWT is a snapshot: a user demoted from owner to member
       * keeps an owner token until it expires, and fifteen minutes of
       * stale privilege is fifteen minutes too many on an endpoint that
       * can issue API keys.
       */
      let role = null;
      let orgId = claims.orgId || null;

      if (orgId) {
        const membership = await membershipOf(user.id, orgId, store);
        if (!membership) {
          // Removed from the organization since the token was issued.
          orgId = null;
        } else {
          role = membership.role;
        }
      }

      req.auth = { kind: 'user', userId: user.id, orgId, role, environment: null };
      req.user = user;
      return next();
    } catch (error) {
      if (error instanceof TokenError) {
        return res.status(401).json({ error: error.message, requestId: req.id });
      }
      return next(error);
    }
  };
}

/**
 * A machine holding an API key.
 *
 * The key is read from `X-API-Key`, or from an `Authorization: Bearer`
 * header when it looks like one of ours - some HTTP clients make a custom
 * header awkward, and a key is recognisable by its prefix.
 */
export function requireApiKey() {
  return async function requireApiKeyMiddleware(req, res, next) {
    try {
      const header = req.get('x-api-key');
      const bearer = bearerFrom(req.get('authorization'));
      const presented = header || (bearer && bearer.startsWith('wk_') ? bearer : null);

      if (!presented) {
        return res.status(401).json({
          error: 'Provide an API key in the X-API-Key header.',
          docs: '/v1/openapi.json',
          requestId: req.id,
        });
      }

      const resolved = await resolveApiKey(presented);

      if (!resolved) {
        /*
         * One message for every failure: malformed, unknown, revoked,
         * wrong secret. Distinguishing them tells a caller holding a bad
         * key which part to work on, and "revoked" in particular confirms
         * the key once existed.
         *
         * The key is masked in the log, never printed.
         */
        req.log?.warn('api key rejected', { key: maskApiKey(presented) });
        return res.status(401).json({
          error: 'That API key is not valid.',
          requestId: req.id,
        });
      }

      req.auth = {
        kind: 'api-key',
        userId: null,
        orgId: resolved.orgId,
        role: 'api',
        environment: resolved.environment,
        keyId: resolved.key.id,
      };
      req.org = resolved.org;

      // Bind the request logger to the tenant, so an incident can be
      // traced to one customer without reading bodies.
      if (req.log) {
        req.log = req.log.child({ orgId: resolved.orgId, keyId: resolved.key.id });
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Require a role on the organization the caller is already scoped to.
 *
 * Never takes an organization from the request. See the note at the top.
 */
export function requireOrgRole(role = 'member') {
  return function requireOrgRoleMiddleware(req, res, next) {
    const auth = req.auth;

    if (!auth?.orgId) {
      return res.status(403).json({
        error: 'This needs an organization. Create one first.',
        requestId: req.id,
      });
    }

    if (role === 'owner' && auth.role !== 'owner') {
      return res.status(403).json({
        error: 'Only an owner can do that.',
        requestId: req.id,
      });
    }

    return next();
  };
}

export default { requireUser, requireApiKey, requireOrgRole };
