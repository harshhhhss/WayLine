/**
 * Error handling, and the hook an error tracker plugs into.
 *
 * TWO RULES THIS FILE ENFORCES
 *
 * 1. The client is told what it can act on, and nothing else. A 500 says
 *    "internal server error" and carries the request id; it never carries a
 *    stack, a file path, an upstream URL or a driver message. Those go to
 *    the log, where the id ties them back together. Leaking internals in an
 *    error body is how a stack trace ends up in a customer's browser
 *    console, and in this codebase an upstream URL can contain a key.
 *
 * 2. Reporting never breaks the response. The tracker is fire-and-forget: a
 *    tracker that is down, slow or misconfigured must not turn a handled
 *    500 into a hung socket.
 *
 * WHY A WEBHOOK AND NOT A SENTRY SDK
 * The payload shape below is close enough to a generic collector that
 * Sentry, Highlight or a plain internal endpoint all accept it, and it
 * costs no dependency, no vendor decision made on a buyer's behalf, and no
 * agent in the process. Swapping in a real SDK later is a change to one
 * function.
 */

import { config } from '../config/index.js';
import { createLogger, redact } from '../services/logger.js';

const log = createLogger({ module: 'errors' });

/**
 * Pluggable sink, so tests can assert what would have been reported and a
 * deployment can swap in a vendor SDK without touching the handler.
 *
 * @type {null | ((event: object) => void | Promise<void>)}
 */
let reporter = null;

/** Install a custom error sink. Pass null to go back to the webhook. */
export function setErrorReporter(fn) {
  reporter = typeof fn === 'function' ? fn : null;
}

/** The default sink: POST the event at ERROR_WEBHOOK_URL, if one is set. */
async function webhookReporter(event) {
  if (!config.ERROR_WEBHOOK_URL) return;

  await fetch(config.ERROR_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(3000),
  });
}

/**
 * Report an error, without ever letting the reporting fail anything.
 *
 * Note the `redact` call: the event is built from an Error and a request,
 * both of which can contain a URL with a credential in it, and this payload
 * leaves the building.
 */
export function reportError(error, context = {}) {
  const event = redact({
    message: error?.message || String(error),
    name: error?.name || 'Error',
    stack: error?.stack,
    environment: config.NODE_ENV,
    service: 'wayline-api',
    ...context,
  });

  const sink = reporter || webhookReporter;

  try {
    Promise.resolve(sink(event)).catch((err) =>
      log.warn('error reporting failed', { error: err.message })
    );
  } catch (err) {
    log.warn('error reporting threw synchronously', { error: err.message });
  }
}

/* ------------------------------------------------------------------ *
 * Express handlers
 * ------------------------------------------------------------------ */

/** 404, in the same JSON shape as every other error. */
export function notFound() {
  return function notFoundHandler(req, res) {
    res.status(404).json({
      error: `No route for ${req.method} ${req.path}`,
      requestId: req.id,
    });
  };
}

/**
 * The terminal error handler.
 *
 * An error may carry `status` and `expose: true` to say "this message is
 * safe for the client" - which is how the planner surfaces "Gemini is not
 * configured" rather than a blank 500. Anything without `expose` is
 * reduced to a generic message whatever it says.
 */
export function errorHandler() {
  // eslint-disable-next-line no-unused-vars -- Express needs all four.
  return function errorMiddleware(err, req, res, next) {
    const log = req.log || createLogger({ module: 'errors' });

    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: 'Request body is not valid JSON.',
        requestId: req.id,
      });
    }

    if (err?.type === 'entity.too.large') {
      return res.status(413).json({
        error: 'Request body is too large.',
        requestId: req.id,
      });
    }

    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600
      ? err.status
      : 500;

    // 4xx is the caller's problem and routine; 5xx is ours and is reported.
    if (status >= 500) {
      log.error('unhandled error', { error: err, status });
      reportError(err, {
        requestId: req.id,
        method: req.method,
        // Route pattern, not URL: the query string can carry user input.
        route: req.route?.path || req.path,
      });
    } else {
      log.warn('request error', { error: err?.message, status });
    }

    const safeMessage =
      status < 500 || err?.expose
        ? err.message || 'Request failed.'
        : 'Internal server error.';

    if (res.headersSent) {
      // Streaming responses (NDJSON planning) may already have sent a 200.
      // Destroying is the only honest signal left that the body is partial.
      return res.destroy();
    }

    return res.status(status).json({ error: safeMessage, requestId: req.id });
  };
}

/**
 * Catch what Express cannot.
 *
 * An unhandled rejection in a background task never reaches the error
 * middleware, so without this it is invisible. The process is deliberately
 * NOT killed: Wayline's whole posture is to degrade rather than die, and a
 * failed photo lookup in a detached promise is not a reason to drop every
 * in-flight plan.
 */
export function installProcessHandlers() {
  process.on('unhandledRejection', (reason) => {
    log.error('unhandled promise rejection', { error: reason });
    reportError(reason instanceof Error ? reason : new Error(String(reason)), {
      kind: 'unhandledRejection',
    });
  });

  process.on('uncaughtException', (error) => {
    // An uncaught exception HAS left the process in an unknown state, so
    // this one is genuinely fatal. Report, then let the supervisor restart.
    log.error('uncaught exception, shutting down', { error });
    reportError(error, { kind: 'uncaughtException' });
    setTimeout(() => process.exit(1), 250).unref();
  });
}

export default { errorHandler, notFound, reportError, setErrorReporter };
