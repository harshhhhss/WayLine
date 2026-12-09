/**
 * Structured logging, with secrets redacted on the way out.
 *
 * WHY REDACTION LIVES HERE AND NOT AT THE CALL SITES
 * Asking every caller to remember not to log a token is a policy that holds
 * right up until someone logs the thing they are debugging - which is, of
 * course, the request URL, and the request URL is exactly where Mapbox and
 * Gemini put the key. Centralising it means a careless `log.debug({ url })`
 * is safe by construction rather than by vigilance.
 *
 * Two independent passes, because they catch different mistakes:
 *
 *   1. By KEY NAME. Any field whose name looks like a credential is replaced
 *      wholesale, however deeply nested.
 *   2. By VALUE SHAPE. Any string is scrubbed of `access_token=...`,
 *      `key=...`, `Bearer ...` and the two API-key formats this project
 *      actually handles. This is the pass that saves you when the secret is
 *      inside a URL in an innocently-named field.
 *
 * Neither pass is a guarantee against a determined mistake - nothing is - but
 * together they cover every way a key reaches a log in this codebase today,
 * and the tests pin that down.
 */

import { config } from '../config/index.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export const REDACTED = '[redacted]';

/** Field names that may never be printed, matched case-insensitively. */
const SECRET_KEY_PATTERN =
  /(pass(word|phrase)?|secret|token|api[-_]?key|apikey|authorization|auth|credential|cookie|session|signature|private)/i;

/**
 * Value patterns that are secrets wherever they appear.
 *
 * Ordered most specific first: `access_token=` must be caught before the
 * generic `key=` rule, or the replacement leaves a fragment behind.
 */
const SECRET_VALUE_PATTERNS = [
  // Query parameters: ?access_token=..., &key=..., ?apikey=...
  /([?&](?:access_token|api_key|apikey|key|token|signature|sig)=)[^&\s"']+/gi,
  // Authorization: Bearer <jwt>  /  Basic <base64>
  // The whitespace is inside the capture so the scheme keeps its space and
  // the line still reads as a header rather than as "Bearer[redacted]".
  /\b(Bearer\s+|Basic\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  // Google API keys have a fixed, recognisable shape.
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  // Mapbox tokens likewise.
  /\bpk\.[A-Za-z0-9._-]{20,}\b/g,
  /\bsk\.[A-Za-z0-9._-]{20,}\b/g,
];

/** Scrub a single string of anything that looks like a credential. */
export function redactString(value) {
  if (typeof value !== 'string' || !value) return value;

  let out = value;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, (match, prefix) =>
      // Query-param and Authorization rules capture their prefix so the shape
      // of the log line survives; the standalone key patterns do not.
      prefix ? `${prefix}${REDACTED}` : REDACTED
    );
  }
  return out;
}

/**
 * Deep-redact an arbitrary value.
 *
 * Depth-limited and cycle-safe: a log call must never be the thing that
 * takes the process down.
 */
export function redact(value, depth = 0, seen = new WeakSet()) {
  if (depth > 8) return '[depth limit]';

  if (typeof value === 'string') return redactString(value);
  if (value === null || typeof value !== 'object') return value;

  if (seen.has(value)) return '[circular]';
  seen.add(value);

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      // Stacks contain file paths, not secrets, but they can contain a URL
      // from a fetch frame, so they go through the same scrub.
      stack: redactString(value.stack || '').split('\n').slice(0, 6).join('\n'),
    };
  }

  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => redact(item, depth + 1, seen));
  }

  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SECRET_KEY_PATTERN.test(key)
      ? REDACTED
      : redact(item, depth + 1, seen);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The logger
 * ------------------------------------------------------------------ */

function shouldLog(level) {
  const configured = LEVELS[config.LOG_LEVEL] ?? LEVELS.info;
  return (LEVELS[level] ?? LEVELS.info) >= configured;
}

const CONSOLE_FOR = {
  debug: console.debug,
  info: console.log,
  warn: console.warn,
  error: console.error,
};

function emit(level, message, fields) {
  if (!shouldLog(level)) return;

  const safeFields = fields ? redact(fields) : undefined;
  const write = CONSOLE_FOR[level] || console.log;

  if (config.LOG_FORMAT === 'json') {
    write(
      JSON.stringify({
        ts: new Date().toISOString(),
        level,
        msg: redactString(message),
        ...safeFields,
      })
    );
    return;
  }

  // Pretty: a human is reading this in a terminal.
  const tag = `[${level}]`.padEnd(7);
  const extra =
    safeFields && Object.keys(safeFields).length
      ? ` ${JSON.stringify(safeFields)}`
      : '';
  write(`${tag}${redactString(message)}${extra}`);
}

/**
 * A logger bound to some always-present fields, e.g. a request id.
 *
 * @param {object} [bindings]
 */
export function createLogger(bindings = {}) {
  const base = redact(bindings);

  const at = (level) => (message, fields) =>
    emit(level, message, { ...base, ...(fields || {}) });

  return {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    /** A child logger with extra bound fields. */
    child: (extra) => createLogger({ ...base, ...extra }),
  };
}

export const logger = createLogger();

export default logger;
