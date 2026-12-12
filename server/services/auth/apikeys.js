/**
 * API keys for the public /v1 API.
 *
 * THE SHAPE, AND WHY EACH PART OF IT EXISTS
 *
 *   wk_live_7f3a9c21_8Jd2mQ...   (prefix)_(env)_(id)_(secret)
 *
 * `wk_` makes a leaked key recognisable. GitHub, GitLab and the major
 * secret scanners match on distinctive prefixes, and a key that looks like
 * a random string is a key nobody notices in a commit. It also means a
 * support ticket containing one is obviously a credential.
 *
 * `live` / `test` stops the single most expensive mistake in a B2B
 * integration: running a test harness against production data because two
 * opaque strings looked alike.
 *
 * The `id` is stored in clear and is what we look up by. Without it,
 * verifying a key would mean hashing the candidate against every key in
 * the table.
 *
 * The `secret` is shown ONCE, at creation, and never again.
 *
 * WHY SHA-256 HERE AND scrypt FOR PASSWORDS
 * They defend against different things. A password is low-entropy and
 * human-chosen, so it needs a deliberately slow KDF to make offline
 * guessing expensive. An API key is 32 bytes of CSPRNG output - guessing
 * it is not on the table - so the only requirement is that a stolen
 * database does not yield usable keys. A fast hash is correct here, and
 * running scrypt on every single API request would add 100ms to every call
 * for no security gain.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const KEY_PREFIX = 'wk';
export const ENVIRONMENTS = ['live', 'test'];

/** Bytes of entropy in the secret portion. 32 is 256 bits. */
const SECRET_BYTES = 32;

/** Bytes in the public id portion. */
const ID_BYTES = 6;

/**
 * base64url, because a key travels in HTTP headers, URLs and shell
 * commands. Standard base64's `+`, `/` and `=` need escaping in all three.
 */
const b64url = (buffer) => buffer.toString('base64url');

/**
 * Mint a new key.
 *
 * Returns BOTH the plaintext to show the user once and the record to
 * store. The caller must never persist `secret` or `plaintext`.
 *
 * @param {object} [options]
 * @param {'live'|'test'} [options.environment]
 * @returns {{plaintext: string, record: {id: string, environment: string, hash: string, last4: string}}}
 */
export function generateApiKey({ environment = 'live' } = {}) {
  if (!ENVIRONMENTS.includes(environment)) {
    throw new Error(`environment must be one of ${ENVIRONMENTS.join(', ')}`);
  }

  const id = randomBytes(ID_BYTES).toString('hex');
  const secret = b64url(randomBytes(SECRET_BYTES));
  const plaintext = `${KEY_PREFIX}_${environment}_${id}_${secret}`;

  return {
    plaintext,
    record: {
      id,
      environment,
      hash: hashSecret(secret),
      /*
       * The last four characters, stored in clear so the UI can show
       * "wk_live_7f3a9c21_…mQ4x" in a key list. Four characters of a
       * 43-character base64url secret is ~24 bits - not enough to narrow
       * a guess meaningfully, and enough for a human to tell two keys
       * apart.
       */
      last4: secret.slice(-4),
    },
  };
}

/** The stored form of a secret. */
export function hashSecret(secret) {
  return createHash('sha256').update(String(secret), 'utf8').digest('hex');
}

/**
 * Split a presented key into its parts, or null if it is malformed.
 *
 * Deliberately strict. A key with the wrong number of segments, an unknown
 * prefix or an unknown environment is rejected here rather than being
 * partially interpreted.
 */
export function parseApiKey(presented) {
  if (typeof presented !== 'string') return null;

  const trimmed = presented.trim();
  // Guard before splitting: an attacker controls this string entirely.
  if (trimmed.length < 20 || trimmed.length > 200) return null;

  /*
   * Split into AT MOST four parts, because the secret can legally contain
   * the separator.
   *
   * base64url's alphabet is [A-Za-z0-9_-], which includes the underscore
   * used to delimit the key's sections. A plain `split('_')` therefore
   * returns five or more parts whenever the random secret happens to
   * contain one - roughly half of all generated keys - and those keys are
   * rejected as malformed. Intermittently, depending on randomness, which
   * is the worst way for this to fail.
   *
   * Everything after the third separator is the secret.
   */
  const parts = trimmed.split('_');
  if (parts.length < 4) return null;

  const prefix = parts[0];
  const environment = parts[1];
  const id = parts[2];
  const secret = parts.slice(3).join('_');
  if (prefix !== KEY_PREFIX) return null;
  if (!ENVIRONMENTS.includes(environment)) return null;
  if (!/^[0-9a-f]{12}$/.test(id)) return null;
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(secret)) return null;

  return { prefix, environment, id, secret };
}

/**
 * Does a presented secret match a stored hash?
 *
 * Timing-safe, even though the comparison is of hex digests rather than
 * the secret itself - a non-constant-time compare here would still leak
 * digest bytes, and from those an attacker learns whether a guessed id
 * exists.
 */
export function verifySecret(secret, storedHash) {
  if (typeof storedHash !== 'string' || storedHash.length !== 64) return false;

  const candidate = Buffer.from(hashSecret(secret), 'hex');
  let stored;
  try {
    stored = Buffer.from(storedHash, 'hex');
  } catch {
    return false;
  }

  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}

/**
 * A redacted key, safe to log or display.
 *
 * Never log a presented key, even a rejected one: a key rejected because
 * it was revoked is still a live-looking credential for a different
 * tenant, and a typo'd key may be one character off a valid one.
 */
export function maskApiKey(presented) {
  const parsed = parseApiKey(presented);
  if (!parsed) return '[invalid key]';
  return `${parsed.prefix}_${parsed.environment}_${parsed.id}_…${parsed.secret.slice(-4)}`;
}

export default {
  generateApiKey,
  parseApiKey,
  verifySecret,
  hashSecret,
  maskApiKey,
};
