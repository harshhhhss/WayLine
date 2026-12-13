import 'dotenv/config';

import express from 'express';
import mongoose from 'mongoose';

import { config, configErrors, auditConfig } from './config/index.js';
import { catalogueRows } from './config/services.js';
import { connectDatabase, isConnected } from './db.js';
import { initStore } from './stores/index.js';
import { configureBreaker, geocoderBreaker } from './services/geocoding/breaker.js';

import {
  securityHeaders,
  corsMiddleware,
  generalLimiter,
  planLimiter,
  tileLimiter,
  photoLimiter,
} from './middleware/security.js';
import { requestContext, accessLog } from './middleware/context.js';
import {
  errorHandler,
  notFound,
  installProcessHandlers,
} from './middleware/errors.js';

import tripsRouter from './routes/trips.js';
import rescheduleRouter from './routes/reschedule.js';
import tweakRouter from './routes/tweak.js';
import insightsRouter from './routes/insights.js';
import transportRouter from './routes/transport.js';
import hotelsRouter from './routes/hotels.js';
import placesRouter from './routes/places.js';
import photosRouter from './routes/photos.js';
import tilesRouter from './routes/tiles.js';
import accountRouter from './routes/account.js';
import v1Router from './routes/v1.js';
import widgetRouter from './routes/widget.js';

import { describeLlm, isLlmConfigured } from './services/llm/index.js';
import { describeProviders } from './services/providers/index.js';
import { hasAffiliate } from './services/providers/deeplinks.js';
import { requireContact, userAgent } from './services/identity.js';
import { logger } from './services/logger.js';

const app = express();

/*
 * Behind a platform proxy (Render, Fly, Railway, a load balancer) the
 * client's real address arrives in X-Forwarded-For. Without this the rate
 * limiter buckets every request under the proxy's own IP, which means one
 * abusive caller rate-limits the entire customer base. It is opt-in because
 * trusting the header when NOT behind a proxy is the mirror-image bug: any
 * caller can then forge an address and evade limits entirely.
 */
if (config.TRUST_PROXY) app.set('trust proxy', 1);

app.disable('x-powered-by');

/* ------------------------------------------------------------------ *
 * Middleware, in the order it must run
 * ------------------------------------------------------------------ */

app.use(securityHeaders);
app.use(corsMiddleware());
app.use(requestContext());
app.use(accessLog());
/*
 * Tiles and photographs are mounted with their own budgets BEFORE the
 * general limiter, so the high-volume routes never eat the budget that
 * planning and editing need.
 */
app.use('/api/tiles', tileLimiter());
app.use('/api/photos', photoLimiter());

/*
 * The general limiter is built ONCE, here, and then applied conditionally.
 *
 * It was previously constructed inside the handler - `generalLimiter()(req,
 * res, next)` - which creates a brand new limiter, with an empty counter,
 * on every single request. The effect is a rate limiter that never limits
 * anything, silently: it has middleware installed, it returns the right
 * headers, and the count resets before it can ever be exceeded.
 *
 * express-rate-limit now detects this and throws, which is how it was
 * found. Hold the instance.
 */
const general = generalLimiter();

app.use((req, res, next) =>
  req.path.startsWith('/api/tiles') || req.path.startsWith('/api/photos')
    ? next()
    : general(req, res, next)
);
app.use(express.json({ limit: config.JSON_BODY_LIMIT }));

/* ------------------------------------------------------------------ *
 * Health
 * ------------------------------------------------------------------ */

/**
 * The operational truth about this process.
 *
 * Carries no secret VALUES - only whether each one is present - so it is
 * safe to leave unauthenticated, which it must be for a load balancer to
 * use it.
 */
app.get('/api/health', (req, res) => {
  const audit = auditConfig(config);

  res.json({
    status: audit.fatal.length ? 'degraded' : 'ok',
    version: process.env.npm_package_version || '1.0.0',
    environment: config.NODE_ENV,
    uptimeSec: Math.round(process.uptime()),

    mongo: isConnected() ? 'connected' : 'disconnected',
    llm: describeLlm(),

    providers: {
      geocoding: config.GEOCODER_PROVIDERS,
      /*
       * The breaker's live view. An operator seeing a provider stuck open
       * is seeing the real reason their results changed shape, which is
       * otherwise invisible and extremely confusing.
       */
      geocoderBreakers: geocoderBreaker.describe(),
      routing: config.ROUTING_PROVIDER,
      tiles: config.TILE_PROVIDER,
      photos: config.PHOTO_PROVIDER,
      ...describeProviders(),
    },

    /*
     * Surfaced rather than hidden. An operator who has accidentally
     * deployed against donated infrastructure should be able to see it
     * from a monitoring check, not only in the startup log they scrolled
     * past three weeks ago.
     */
    warnings: audit.warnings,
    errors: audit.fatal,

    affiliate: hasAffiliate(),
    currency: 'INR',
    timestamp: new Date().toISOString(),
  });
});

/**
 * The data-source compliance table, as JSON.
 *
 * This is here because it is the question every buyer's legal team asks,
 * and an endpoint that reports what THIS deployment is actually running
 * beats a document that describes what it was running when the document
 * was written.
 */
app.get('/api/compliance', (req, res) => {
  res.json({
    environment: config.NODE_ENV,
    inUse: {
      geocoding: config.GEOCODER_PROVIDERS,
      routing: [config.ROUTING_PROVIDER],
      tiles: [config.TILE_PROVIDER],
      llm: [config.LLM_PROVIDER],
      photos: [config.PHOTO_PROVIDER],
    },
    catalogue: catalogueRows(),
  });
});

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

// Mounted before tripsRouter: its '/:id' route would otherwise swallow
// '/reschedule' as a trip id.
app.use('/api/trips', rescheduleRouter);
app.use('/api/trips', insightsRouter);

/*
 * ONE limiter instance, shared by planning and tweaking.
 *
 * Calling planLimiter() twice built two independent counters, so a caller
 * got the full budget on /plan AND the full budget on /tweak - double what
 * was intended, for two operations that cost the same model call. Sharing
 * the instance is what the comment always claimed was happening.
 */
const planning = planLimiter();

app.use('/api/trips', planning, tweakRouter);
app.use('/api/trips', planning, tripsRouter);
app.use('/api/transport', transportRouter);
app.use('/api/hotels', hotelsRouter);
app.use('/api/places', placesRouter);
app.use('/api/photos', photosRouter);
app.use('/api/tiles', tilesRouter);

/*
 * The dashboard surface (a human with a session) and the public API (a
 * machine with a key). Deliberately separate mounts with separate
 * middleware - see middleware/tenant.js for why neither accepts the
 * other's credential.
 */
app.use('/api/account', accountRouter);
/*
 * The widget mounts BEFORE v1Router, because v1Router applies
 * requireApiKey() to everything under it and the embed deliberately has
 * no key - see the security note in routes/widget.js.
 */
app.use('/v1', widgetRouter);
app.use('/v1', v1Router);

app.use(notFound());
app.use(errorHandler());

/* ------------------------------------------------------------------ *
 * Startup
 * ------------------------------------------------------------------ */

/**
 * Print the configuration audit, and decide whether to proceed.
 *
 * @returns {boolean} false when the process must not start
 */
export function reportStartupAudit(log = logger) {
  if (configErrors.length) {
    log.error('the environment did not validate', { issues: configErrors });
  }

  const { fatal, warnings } = auditConfig(config);

  for (const warning of warnings) log.warn(warning);

  if (!fatal.length) return true;

  /*
   * Deliberately loud, and deliberately on stderr via log.error. This is
   * the message that stops someone pointing a paying customer's traffic at
   * infrastructure donated for public use - it needs to be impossible to
   * miss in a deployment log.
   */
  log.error(
    'REFUSING TO START. This configuration is not safe for production:\n' +
      fatal.map((line) => `\n${line}`).join('\n')
  );

  return false;
}

async function start() {
  installProcessHandlers();

  configureBreaker({
    threshold: config.GEOCODER_BREAKER_THRESHOLD,
    cooldownMs: config.GEOCODER_BREAKER_COOLDOWN_MS,
  });

  if (!reportStartupAudit()) {
    process.exit(1);
    return;
  }

  // Never fatal: planning works without a database.
  await connectDatabase();

  // AFTER the connection attempt, so the choice reflects whether Mongo
  // actually answered rather than whether a URI happened to be set.
  await initStore();

  /*
   * Fatal in production, a warning here. See services/identity.js: a
   * deployed instance is making sustained automated requests to donated
   * infrastructure, and a contact address is the condition attached to
   * that. Refusing to start is the honest response to declining it.
   */
  const contactProblem = requireContact();
  if (contactProblem) {
    if (contactProblem.fatal) {
      logger.error(contactProblem.message);
      process.exit(1);
    }
    logger.warn(contactProblem.message);
  }

  if (!isLlmConfigured()) {
    logger.warn(
      'The suggestion model is not configured - POST /api/trips/plan will ' +
        'return 503 until a key is set.'
    );
  }

  const server = app.listen(config.PORT, () => {
    logger.info('Wayline API listening', {
      port: config.PORT,
      environment: config.NODE_ENV,
    });
  });

  const shutdown = async (signal) => {
    logger.info('shutting down', { signal });

    server.close(async () => {
      try {
        await mongoose.connection.close();
      } catch {
        /* nothing to close */
      }
      process.exit(0);
    });

    // A connection that refuses to drain must not hold the deploy open.
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

/*
 * Only listen when run directly. Importing this module - which the tests
 * do, to exercise the audit - must not open a port.
 */
if (process.env.NODE_ENV !== 'test') {
  start();
}

export default app;
