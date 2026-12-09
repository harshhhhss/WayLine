/**
 * Request context and the access log.
 *
 * Gives every request an id, hangs a logger bound to that id off `req`, and
 * logs one line when the response finishes.
 *
 * WHY A REQUEST ID MATTERS MORE THAN IT LOOKS
 * A single plan request fans out into one model call and a dozen rate-gated
 * geocoding lookups, each of which may log. Without a correlation id those
 * lines interleave with every other concurrent request and the log is
 * unreadable at exactly the moment you need it. With one, `grep <id>` is
 * the whole incident.
 *
 * The id is echoed back as `X-Request-Id`, so a customer reporting "my plan
 * failed at 14:32" can hand over an id instead of a timestamp.
 */

import { randomUUID } from 'node:crypto';

import { createLogger, logger } from '../services/logger.js';

/** Header names a proxy might already have set an id on. */
const INBOUND_ID_HEADERS = ['x-request-id', 'x-correlation-id'];

/** Ids are echoed into logs and responses, so they get a strict shape. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function requestContext() {
  return function requestContextMiddleware(req, res, next) {
    /*
     * An inbound id is trusted only if it looks like an id. Without this
     * check, an attacker controls a string that lands in every log line
     * for the request - which is log injection, and in a JSON log pipeline
     * it can forge whole entries.
     */
    const inbound = INBOUND_ID_HEADERS.map((header) => req.get(header)).find(
      (value) => typeof value === 'string' && SAFE_ID.test(value)
    );

    const id = inbound || randomUUID();

    req.id = id;
    req.log = createLogger({ requestId: id });
    res.setHeader('X-Request-Id', id);

    next();
  };
}

/**
 * One log line per completed request.
 *
 * Deliberately logs the ROUTE PATTERN rather than the URL. `req.originalUrl`
 * carries the query string, and the query string is where a destination
 * search term lives - logging it wholesale turns an access log into a
 * record of what every user searched for. The pattern answers the
 * operational question ("is /api/trips/plan slow?") without that.
 */
export function accessLog() {
  return function accessLogMiddleware(req, res, next) {
    const started = process.hrtime.bigint();

    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;

      const route = req.route?.path
        ? `${req.baseUrl || ''}${req.route.path}`
        : req.baseUrl || req.path;

      const line = {
        method: req.method,
        route,
        status: res.statusCode,
        ms: Math.round(ms),
      };

      const log = req.log || logger;

      if (res.statusCode >= 500) log.error('request failed', line);
      else if (res.statusCode >= 400) log.warn('request rejected', line);
      else log.info('request', line);
    });

    next();
  };
}

export default { requestContext, accessLog };
