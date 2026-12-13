/**
 * Environment configuration, validated once at startup.
 *
 * WHY VALIDATE AT ALL
 * Every value here used to be read inline with `process.env.X || default`,
 * scattered across a dozen modules. That works until a typo in a deployment
 * variable turns into a silent fallback: `MAPBOX_TOKEN` misspelled does not
 * raise anything, it just quietly demotes the geocoder to the public
 * endpoint and the service carries on looking healthy while in breach of a
 * usage policy. Parsing in one place, at boot, turns that class of mistake
 * into a message on the console before the port is even open.
 *
 * WHAT THIS FILE WILL NOT DO
 * It does not throw on a missing optional key. Wayline's whole posture is
 * that it degrades rather than dies: no database, no Gemini key and no paid
 * providers should still give you a running server that tells you what it
 * cannot do. The one exception is the production guard below.
 */

import { z } from 'zod';

import {
  SERVICE_CATALOGUE,
  misconfiguredIn,
  publicServicesIn,
} from './services.js';

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

/** A comma-separated list, trimmed, lowercased and de-duplicated. */
const csv = (fallback) =>
  z
    .string()
    .optional()
    .transform((value) => {
      const raw = typeof value === 'string' && value.trim() ? value : fallback;
      return [
        ...new Set(
          raw
            .split(',')
            .map((part) => part.trim().toLowerCase())
            .filter(Boolean)
        ),
      ];
    });

/** A non-empty string, or null. Never an empty string, which reads as "set". */
const optionalString = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    return trimmed || null;
  });

const intWithin = (min, max, fallback) =>
  z
    .string()
    .optional()
    .transform((value) => {
      const parsed = Number.parseInt(value ?? '', 10);
      if (!Number.isFinite(parsed)) return fallback;
      return Math.min(max, Math.max(min, parsed));
    });

const boolean = (fallback) =>
  z
    .string()
    .optional()
    .transform((value) => {
      if (typeof value !== 'string' || !value.trim()) return fallback;
      return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
    });

/* ------------------------------------------------------------------ *
 * Schema
 * ------------------------------------------------------------------ */

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .optional()
    .transform((value) => value || 'development'),

  PORT: intWithin(1, 65535, 5000),
  MONGO_URI: optionalString,

  /* ---- LLM ---- */
  LLM_PROVIDER: z
    .enum(['gemini', 'mock'])
    .optional()
    .transform((value) => value || 'gemini'),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z
    .string()
    .optional()
    .transform((value) => value?.trim() || 'gemini-flash-lite-latest'),
  /*
   * A hard ceiling on one planning call, independent of the retry budget in
   * services/gemini.js. Without it a hung upstream connection holds a request
   * open until the proxy times out, and the client sees nothing at all.
   */
  LLM_TIMEOUT_MS: intWithin(1000, 120000, 30000),

  /* ---- Geocoding ---- */
  GEOCODER_PROVIDERS: csv('photon,nominatim'),

  /*
   * Circuit breaker.
   *
   * A provider that is down otherwise costs its full retry budget on every
   * single request. Measured with Photon unreachable: 25.6s per
   * autocomplete call, against 1.0s on a healthy chain.
   *
   * The breaker may ONLY skip a provider - it never affects how a result
   * is scored, matched or labelled.
   */
  GEOCODER_BREAKER_THRESHOLD: intWithin(1, 100, 2),
  GEOCODER_BREAKER_COOLDOWN_MS: intWithin(1000, 3600000, 60000),

  /* ---- Routing ---- */
  ROUTING_PROVIDER: z
    .enum(['none', 'mapbox', 'osrm'])
    .optional()
    .transform((value) => value || 'none'),
  OSRM_URL: optionalString,

  /* ---- Tiles ---- */
  TILE_PROVIDER: z
    .enum(['osm', 'mapbox'])
    .optional()
    .transform((value) => value || 'osm'),

  /* ---- Photos ---- */
  PHOTO_PROVIDER: z
    .enum(['wikimedia', 'none'])
    .optional()
    .transform((value) => value || 'wikimedia'),

  /* ---- Mapbox, shared by geocoding, routing and tiles ---- */
  MAPBOX_TOKEN: optionalString,

  /* ---- Existing provider flags, unchanged ---- */
  TRANSPORT_PROVIDERS: csv('mock,deeplink'),
  HOTEL_PROVIDERS: csv('osm,deeplink'),
  PROVIDER_TIMEOUT_MS: intWithin(500, 60000, 8000),
  OVERPASS_URL: optionalString,

  /* ---- Identity ---- */
  WAYLINE_CONTACT: optionalString,

  /*
   * The token signing secret.
   *
   * No default, deliberately. A hard-coded fallback would be shared by
   * every deployment that forgot to set it, and readable by anyone with
   * the repository. Fatal in production; a random per-process secret in
   * development, which means a restart signs you out.
   */
  AUTH_SECRET: optionalString,

  /* ---- HTTP surface ---- */
  /**
   * Allowed browser origins. Empty means "reflect any origin", which is the
   * right default for local development and completely wrong in production -
   * hence the guard below.
   */
  CORS_ORIGINS: csv(''),
  TRUST_PROXY: boolean(false),
  RATE_LIMIT_WINDOW_MS: intWithin(1000, 3600000, 60000),
  RATE_LIMIT_MAX: intWithin(1, 100000, 120),

  /*
   * Sign-in and sign-up attempts per IP per 15 minutes.
   *
   * Separate from the general limit because it defends against a different
   * thing - credential stuffing rather than load - and because the test
   * suite legitimately registers dozens of tenants from one address and
   * needs to raise it without loosening anything else.
   */
  AUTH_RATE_LIMIT_MAX: intWithin(1, 100000, 20),
  JSON_BODY_LIMIT: z
    .string()
    .optional()
    .transform((value) => value?.trim() || '256kb'),

  /* ---- Observability ---- */
  LOG_LEVEL: z
    .enum(['debug', 'info', 'warn', 'error', 'silent'])
    .optional()
    .transform((value) => value || 'info'),
  LOG_FORMAT: z
    .enum(['json', 'pretty'])
    .optional()
    .transform((value) => value || 'pretty'),
  /** Where uncaught errors are POSTed. Any Sentry-style collector will do. */
  ERROR_WEBHOOK_URL: optionalString,

  /* ---- Escape hatch for the production guard ---- */
  /**
   * Explicit, documented, and deliberately verbose to type.
   *
   * There are legitimate reasons to run a production build against public
   * services - a staging box, an internal demo, a buyer evaluating the
   * product before they have signed with Mapbox. What must not happen is
   * doing it BY ACCIDENT, so the override exists but has to be chosen.
   */
  ALLOW_PUBLIC_SERVICES_IN_PRODUCTION: boolean(false),

  /*
   * The public demo, declared rather than improvised.
   *
   * The deployed demo has to run `LLM_PROVIDER=mock`, because a public
   * URL with a real model key behind it is an open invoice. But
   * NODE_ENV=production plus mock is exactly the mistake the audit
   * exists to catch - someone shipping sample data believing it is
   * real - so it cannot simply be allowed through.
   *
   * This flag is the difference between "allowed" and "allowed because
   * you said so, in writing, and the whole product now says so too".
   * It permits mock in production and NOTHING ELSE: the public-services
   * guard, CORS, AUTH_SECRET and the contact requirement are all
   * untouched. In exchange it is loud - logged at startup, reported by
   * /api/health, and rendered as a banner on every plan.
   */
  WAYLINE_DEMO_MODE: boolean(false),
});

/* ------------------------------------------------------------------ *
 * Load
 * ------------------------------------------------------------------ */

/**
 * Parse an environment into a validated config object.
 *
 * @param {object} [env]
 * @returns {{config: object, errors: string[]}}
 */
export function loadConfig(env = process.env) {
  const result = envSchema.safeParse(env);

  if (!result.success) {
    const errors = result.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`
    );
    // Fall back to defaults so the caller can still report rather than crash
    // on an unparseable environment.
    return { config: envSchema.parse({}), errors };
  }

  return { config: result.data, errors: [] };
}

/**
 * Which adapter names are selected, per capability.
 *
 * Shaped for publicServicesIn and misconfiguredIn, both of which take
 * capability -> list.
 */
export function selectedAdapters(config) {
  return {
    geocoding: config.GEOCODER_PROVIDERS,
    routing: [config.ROUTING_PROVIDER],
    tiles: [config.TILE_PROVIDER],
    llm: [config.LLM_PROVIDER],
    photos: [config.PHOTO_PROVIDER],
  };
}

/* ------------------------------------------------------------------ *
 * The production guard
 * ------------------------------------------------------------------ */

/**
 * Everything wrong with this configuration for a production deployment.
 *
 * Returns, rather than throws, so the caller decides what is fatal and the
 * whole report can be printed at once. Nothing here reads a secret's VALUE -
 * only whether it is present - so the result is always safe to log.
 *
 * @returns {{fatal: string[], warnings: string[], offenders: object[]}}
 */
export function auditConfig(config, env = process.env) {
  const selected = selectedAdapters(config);
  const isProduction = config.NODE_ENV === 'production';

  const fatal = [];
  const warnings = [];

  /* ---- public infrastructure in production ---- */
  const offenders = publicServicesIn(selected);

  if (offenders.length) {
    const lines = offenders.map(
      (entry) =>
        `  - ${entry.capability}: ${entry.label}\n` +
        `      ${entry.limits}\n` +
        `      ${entry.replaceBefore}`
    );

    const message =
      `This deployment is configured to use public, donated infrastructure:\n` +
      `${lines.join('\n')}\n` +
      `  These services are run on donations for the public good. Their usage\n` +
      `  policies do not permit commercial or heavy traffic, and pointing\n` +
      `  customer traffic at them risks both a licence breach and an IP ban.`;

    if (isProduction && !config.ALLOW_PUBLIC_SERVICES_IN_PRODUCTION) {
      fatal.push(
        `${message}\n` +
          `  Set the paid providers, or acknowledge the risk explicitly with\n` +
          `  ALLOW_PUBLIC_SERVICES_IN_PRODUCTION=true.`
      );
    } else if (isProduction) {
      warnings.push(
        `${message}\n` +
          `  Allowed only because ALLOW_PUBLIC_SERVICES_IN_PRODUCTION is set.`
      );
    }
  }

  /* ---- selected but unusable ---- */
  for (const problem of misconfiguredIn(selected, env)) {
    const text =
      `${problem.capability}: ${problem.reason}. ` +
      `It is selected but cannot run, so requests will fall through to the ` +
      `next provider or fail.`;
    if (isProduction) fatal.push(text);
    else warnings.push(text);
  }

  /* ---- CORS ---- */
  if (isProduction && config.CORS_ORIGINS.length === 0) {
    fatal.push(
      'CORS_ORIGINS is empty, which reflects any origin. Set the exact ' +
        'origins allowed to call this API.'
    );
  }

  /* ---- things that are merely unwise ---- */
  if (!config.WAYLINE_CONTACT) {
    warnings.push(
      'WAYLINE_CONTACT is not set. Nominatim, Overpass and Wikimedia all ask ' +
        'callers to identify themselves so they can reach a human before ' +
        'blocking traffic.'
    );
  }

  if (isProduction && !config.MONGO_URI) {
    warnings.push(
      'MONGO_URI is not set. Planning still works, but nothing is persisted ' +
        'and saved trips live only in the browser.'
    );
  }

  if (isProduction && config.LLM_PROVIDER === 'mock') {
    const text =
      'LLM_PROVIDER=mock returns sample places rather than model ' +
      'suggestions. That is a demo mode, not a production configuration.';

    if (config.WAYLINE_DEMO_MODE) {
      /*
       * Downgraded to a warning, never silently. The flag is an
       * explicit statement that this instance is a demo, and the
       * warning still appears in the startup log so nobody reads a
       * clean boot as a real deployment.
       */
      warnings.push(
        `${text}
` +
          `  Allowed because WAYLINE_DEMO_MODE is set. Every plan this ` +
          `instance returns is sample data and is labelled as such in the UI ` +
          `and in /api/health.`
      );
    } else {
      fatal.push(
        `${text} If this really is a public demo, set WAYLINE_DEMO_MODE=true ` +
          `so the product says so out loud.`
      );
    }
  }

  if (isProduction && !config.AUTH_SECRET) {
    fatal.push(
      'AUTH_SECRET is not set. Without it the server cannot sign session ' +
        'tokens, and a generated one would change on every restart and ' +
        'differ between instances. Generate 32 random bytes: ' +
        'openssl rand -hex 32'
    );
  }

  if (config.AUTH_SECRET && config.AUTH_SECRET.length < 32) {
    const text =
      'AUTH_SECRET is shorter than 32 characters. It signs every session ' +
      'token; a guessable one lets anybody mint a token for any account.';
    if (isProduction) fatal.push(text);
    else warnings.push(text);
  }

  if (isProduction && config.LOG_FORMAT !== 'json') {
    warnings.push(
      'LOG_FORMAT is not json. Structured logs are what make an incident ' +
        'searchable; pretty logs are for a terminal.'
    );
  }

  return { fatal, warnings, offenders };
}

/* ------------------------------------------------------------------ *
 * The singleton
 * ------------------------------------------------------------------ */

const loaded = loadConfig();

export const config = loaded.config;
export const configErrors = loaded.errors;
export const isProduction = config.NODE_ENV === 'production';
export const isTest = config.NODE_ENV === 'test';

export { SERVICE_CATALOGUE };
export default config;
