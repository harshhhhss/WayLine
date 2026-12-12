/**
 * Accounts and organization administration.
 *
 * Mounted at /api/account. This is the DASHBOARD surface - a human with a
 * session - and it is deliberately separate from /v1, which is machines
 * with API keys. See middleware/tenant.js for why the two never overlap.
 *
 * Every handler here is thin. The rules about who may do what live in
 * services/tenancy.js, so there is exactly one place to read them and one
 * place to get them wrong.
 */

import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

import {
  register,
  authenticate,
  createSession,
  refreshSession,
  signOut,
  listMembers,
  addMember,
  removeMember,
  updateBranding,
  issueApiKey,
  listApiKeys,
  revokeApiKey,
  publicUser,
  publicOrg,
  TenancyError,
} from '../services/tenancy.js';
import { summarise } from '../services/metering.js';
import { getStore } from '../stores/index.js';
import { requireUser, requireOrgRole } from '../middleware/tenant.js';
import { config } from '../config/index.js';

const router = Router();

/**
 * Sign-in and sign-up are brute-force targets, so they get their own very
 * tight budget - independent of the general API limit, and keyed by IP
 * because an attacker has no session yet.
 */
const credentialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `auth:${ipKeyGenerator(req.ip)}`,
  message: {
    error: 'Too many attempts. Wait a few minutes and try again.',
  },
});

/** Turn a TenancyError into its status; anything else is a real 500. */
function fail(res, req, error, next) {
  if (error instanceof TenancyError) {
    return res.status(error.status).json({ error: error.message, requestId: req.id });
  }
  return next(error);
}

/* ------------------------------------------------------------------ *
 * Sessions
 * ------------------------------------------------------------------ */

router.post('/register', credentialLimiter, async (req, res, next) => {
  try {
    const { user } = await register(req.body || {});
    const stored = await getStore().findUserById(user.id);
    const session = await createSession(stored);
    return res.status(201).json(session);
  } catch (error) {
    return fail(res, req, error, next);
  }
});

router.post('/login', credentialLimiter, async (req, res, next) => {
  try {
    const user = await authenticate(req.body || {});
    const session = await createSession(user);
    return res.json(session);
  } catch (error) {
    return fail(res, req, error, next);
  }
});

router.post('/refresh', async (req, res, next) => {
  try {
    const token = req.body?.refreshToken;
    if (!token) {
      return res.status(400).json({ error: 'refreshToken is required.', requestId: req.id });
    }
    return res.json(await refreshSession(token));
  } catch (error) {
    return fail(res, req, error, next);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    await signOut(req.body?.refreshToken);
    // 204 whether or not the token existed: a caller must not learn
    // whether they held a valid session.
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

/* ------------------------------------------------------------------ *
 * Me
 * ------------------------------------------------------------------ */

router.get('/me', requireUser(), async (req, res, next) => {
  try {
    const store = getStore();
    const org = req.auth.orgId ? await store.findOrgById(req.auth.orgId) : null;

    return res.json({
      user: publicUser(req.user),
      org: publicOrg(org),
      role: req.auth.role,
    });
  } catch (error) {
    return next(error);
  }
});

/* ------------------------------------------------------------------ *
 * Organization
 * ------------------------------------------------------------------ */

router.get('/org', requireUser(), requireOrgRole(), async (req, res, next) => {
  try {
    const org = await getStore().findOrgById(req.auth.orgId);
    return res.json({ org: publicOrg(org), role: req.auth.role });
  } catch (error) {
    return next(error);
  }
});

router.patch('/org/branding', requireUser(), requireOrgRole('owner'), async (req, res, next) => {
  try {
    const org = await updateBranding({
      orgId: req.auth.orgId,
      actorId: req.auth.userId,
      branding: req.body || {},
    });
    return res.json({ org });
  } catch (error) {
    return fail(res, req, error, next);
  }
});

router.get('/org/members', requireUser(), requireOrgRole(), async (req, res, next) => {
  try {
    const members = await listMembers({
      orgId: req.auth.orgId,
      actorId: req.auth.userId,
    });
    return res.json({ members });
  } catch (error) {
    return fail(res, req, error, next);
  }
});

router.post('/org/members', requireUser(), requireOrgRole('owner'), async (req, res, next) => {
  try {
    const added = await addMember({
      orgId: req.auth.orgId,
      actorId: req.auth.userId,
      email: req.body?.email,
      role: req.body?.role || 'member',
    });
    return res.status(201).json(added);
  } catch (error) {
    return fail(res, req, error, next);
  }
});

router.delete('/org/members/:userId', requireUser(), requireOrgRole('owner'), async (req, res, next) => {
  try {
    await removeMember({
      orgId: req.auth.orgId,
      actorId: req.auth.userId,
      userId: req.params.userId,
    });
    return res.status(204).end();
  } catch (error) {
    return fail(res, req, error, next);
  }
});

/* ------------------------------------------------------------------ *
 * API keys
 * ------------------------------------------------------------------ */

router.get('/keys', requireUser(), requireOrgRole('owner'), async (req, res, next) => {
  try {
    return res.json({ keys: await listApiKeys({ orgId: req.auth.orgId, actorId: req.auth.userId }) });
  } catch (error) {
    return fail(res, req, error, next);
  }
});

router.post('/keys', requireUser(), requireOrgRole('owner'), async (req, res, next) => {
  try {
    const issued = await issueApiKey({
      orgId: req.auth.orgId,
      actorId: req.auth.userId,
      name: String(req.body?.name || '').slice(0, 80),
      environment: req.body?.environment === 'test' ? 'test' : 'live',
    });

    return res.status(201).json({
      ...issued,
      // Said plainly, because there is no way to recover it afterwards.
      notice:
        'Copy this key now. It is not stored and cannot be shown again. ' +
        'If you lose it, revoke it and issue another.',
    });
  } catch (error) {
    return fail(res, req, error, next);
  }
});

router.delete('/keys/:keyId', requireUser(), requireOrgRole('owner'), async (req, res, next) => {
  try {
    await revokeApiKey({
      orgId: req.auth.orgId,
      actorId: req.auth.userId,
      keyId: req.params.keyId,
    });
    return res.status(204).end();
  } catch (error) {
    return fail(res, req, error, next);
  }
});

/* ------------------------------------------------------------------ *
 * Usage
 * ------------------------------------------------------------------ */

router.get('/usage', requireUser(), requireOrgRole(), async (req, res, next) => {
  try {
    const days = Math.min(90, Math.max(1, Number.parseInt(req.query.days, 10) || 30));
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const usage = await summarise(req.auth.orgId, { since });
    return res.json({ usage, days });
  } catch (error) {
    return next(error);
  }
});

export default router;
