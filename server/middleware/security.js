/**
 * The security middleware stack.
 *
 * Every choice here is a trade-off against something, so each one says what
 * it is protecting and what it costs.
 */

import cors from 'cors';
import helmet from 'helmet';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

import { config } from '../config/index.js';
import { createLogger } from '../services/logger.js';

const log = createLogger({ module: 'security' });

/* ------------------------------------------------------------------ *
 * Headers
 * ------------------------------------------------------------------ */

/**
 * Helmet, tuned for an API that also proxies images.
 *
 * `crossOriginResourcePolicy: cross-origin` is the one deliberate
 * loosening. Helmet's default is `same-origin`, which is correct for a
 * normal API and breaks the tile proxy: the client is served from a
 * different origin (Vercel) than the API (Render), so `same-origin` makes
 * every tile and photo fail to render. `cross-origin` on a route that
 * returns nothing but public map imagery is a safe exchange.
 *
 * The CSP is left at Helmet's default rather than being relaxed. This
 * server returns JSON and images, never HTML, so a restrictive CSP costs
 * nothing - and if a future route ever does return HTML, the default
 * failing loudly is a better outcome than a permissive policy nobody
 * revisits.
 */
export const securityHeaders = helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  // The API is JSON; a referrer leaking a full URL to a third party is
  // pointless risk.
  referrerPolicy: { policy: 'no-referrer' },
});

/* ------------------------------------------------------------------ *
 * CORS
 * ------------------------------------------------------------------ */

/**
 * An origin allow-list, or reflect-any in development.
 *
 * Reflecting any origin is genuinely fine for a keyless local API and
 * genuinely dangerous once there are credentials, which is why
 * config/index.js makes an empty CORS_ORIGINS a FATAL error in production
 * rather than a warning. By the time this function sees an empty list in
 * production, the process has already refused to start.
 *
 * Per-tenant allow-lists arrive with tenancy in the next phase; this is the
 * deployment-wide list that sits underneath them.
 */
export function corsMiddleware(allowed = config.CORS_ORIGINS) {
  if (!allowed.length) {
    log.warn(
      'CORS is reflecting any origin. Acceptable in development; set CORS_ORIGINS before production.'
    );
    return cors();
  }

  const list = new Set(allowed.map((origin) => origin.toLowerCase()));

  return cors({
    origin(origin, callback) {
      // No Origin header: curl, a server-to-server call, or a same-origin
      // navigation. CORS does not apply, so there is nothing to refuse.
      if (!origin) return callback(null, true);

      if (list.has(origin.toLowerCase())) return callback(null, true);

      log.warn('blocked a cross-origin request', { origin });
      // `false` sends the response without CORS headers, which the browser
      // then blocks. Throwing here would turn a routine blocked request
      // into a 500 and fill the error tracker with other people's noise.
      return callback(null, false);
    },
    credentials: true,
    maxAge: 86400,
  });
}

/* ------------------------------------------------------------------ *
 * Rate limiting
 * ------------------------------------------------------------------ */

/**
 * How a caller is identified for rate-limiting purposes.
 *
 * API keys arrive next phase; when they do, a key is a far better bucket
 * than an IP, because a whole agency behind one office NAT should not
 * share a budget with the public internet. Until then this reads a key if
 * one is present so the shape is right, and otherwise falls back to the IP.
 *
 * `ipKeyGenerator` rather than `req.ip` directly: it normalises IPv6 to a
 * /56 subnet, without which a single client can trivially evade the limit
 * by varying the low bits of its address.
 */
function callerKey(req) {
  const apiKey = req.get('x-api-key');
  if (apiKey) return `key:${apiKey.slice(0, 24)}`;
  return `ip:${ipKeyGenerator(req.ip)}`;
}

const sharedOptions = {
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: callerKey,
  // The health check is what a load balancer hammers; limiting it would
  // make the service look down precisely when it is under inspection.
  skip: (req) => req.path === '/api/health' || req.path === '/v1/health',
};

/**
 * Map tiles get their own, far larger budget.
 *
 * Found by running the trip-page screenshots: six page loads in a row
 * started returning 429s, because one trip page is a map plus eight
 * per-stop photo lookups, and a single map PAN is dozens of tile
 * requests on its own. Counting those against the same budget as planning
 * means a user who drags the map twice is rate-limited out of their own
 * itinerary.
 *
 * The tile route is cheap and cached, so a high ceiling is safe - and the
 * cost that actually matters (a billed upstream tile fetch) is bounded by
 * the proxy's own cache rather than by this.
 */
export function tileLimiter() {
  return rateLimit({
    ...sharedOptions,
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    limit: Math.max(600, config.RATE_LIMIT_MAX * 10),
    message: { error: 'Too many tile requests.' },
  });
}

/**
 * Photographs, likewise.
 *
 * A trip page asks for one per stop. Eight stops is eight requests before
 * the user has done anything at all.
 */
export function photoLimiter() {
  return rateLimit({
    ...sharedOptions,
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    limit: Math.max(240, config.RATE_LIMIT_MAX * 4),
    message: { error: 'Too many photo lookups.' },
  });
}

/** The broad limit, applied to everything. */
export function generalLimiter() {
  return rateLimit({
    ...sharedOptions,
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    limit: config.RATE_LIMIT_MAX,
    message: { error: 'Too many requests. Slow down and try again shortly.' },
  });
}

/**
 * A much tighter limit on planning.
 *
 * Planning is the expensive route by a wide margin: it calls a paid model,
 * then makes one geocoding request per suggested place, several of which
 * are rate-gated at one per second. A caller looping on this endpoint costs
 * real money and can exhaust a provider quota for every other tenant, so it
 * gets its own bucket an order of magnitude smaller than the general one.
 */
export function planLimiter() {
  return rateLimit({
    ...sharedOptions,
    windowMs: config.RATE_LIMIT_WINDOW_MS,
    limit: Math.max(2, Math.ceil(config.RATE_LIMIT_MAX / 12)),
    message: {
      error:
        'Too many planning requests. Each plan calls several upstream services, so this endpoint is limited separately.',
    },
  });
}

export default {
  securityHeaders,
  corsMiddleware,
  generalLimiter,
  planLimiter,
  tileLimiter,
  photoLimiter,
};
