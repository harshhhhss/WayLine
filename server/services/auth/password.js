/**
 * Password hashing.
 *
 * WHY node:crypto scrypt AND NOT bcrypt OR argon2
 * Both of those are native modules: a compiler on the build host, a
 * prebuilt binary per platform, and a dependency that can fail to install
 * on the one architecture a customer deploys to. scrypt is in Node's
 * standard library, is a memory-hard KDF designed for exactly this, and is
 * the recommended choice in OWASP's password storage guidance alongside
 * argon2 and bcrypt. For a product that has to be easy to self-host, "no
 * native build step" is worth real money.
 *
 * This is the ONE piece of cryptography written here rather than imported,
 * so it is worth being explicit about what it does and does not do:
 *
 *   - a fresh 16-byte random salt per password, so two users with the same
 *     password have different hashes and a precomputed table is useless;
 *   - cost parameters stored IN the hash string, so they can be raised
 *     later without invalidating existing passwords - `needsRehash` below
 *     reports when a stored hash is weaker than the current policy;
 *   - a timing-safe comparison, so an attacker cannot learn how much of a
 *     hash they guessed correctly from how long the check took;
 *   - a constant-ish failure path: `verify` on a malformed or absent hash
 *     still does work before returning false, so "no such user" and "wrong
 *     password" do not differ by a measurable margin.
 *
 * What it is NOT: a defence against a weak password. That is what the
 * minimum length and the breach-list advice in the docs are for.
 */

import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);

/**
 * Cost parameters.
 *
 * N=2^15 with r=8, p=1 needs about 32 MB and ~100ms on a modern server.
 * That is the usual balance: slow enough that offline cracking is
 * expensive, fast enough that a login does not feel broken and a burst of
 * them does not exhaust the event loop.
 *
 * `maxmem` must be raised explicitly - Node's default is 32 MB and N=2^15
 * sits right on that boundary, which fails intermittently rather than
 * cleanly.
 */
export const PARAMS = {
  N: 32768,
  r: 8,
  p: 1,
  keyLength: 64,
  saltLength: 16,
  maxmem: 128 * 1024 * 1024,
};

const PREFIX = 'scrypt';

/** The shortest password this will hash at all. */
export const MIN_LENGTH = 10;

/**
 * Longest password accepted.
 *
 * Not a security limit - it is a denial-of-service limit. scrypt's work is
 * dominated by N, not by input length, but hashing a 10 MB "password"
 * still costs memory and bandwidth for no benefit.
 */
export const MAX_LENGTH = 512;

/**
 * Hash a password into a self-describing string.
 *
 * Format: `scrypt$N$r$p$<salt-base64>$<hash-base64>`
 *
 * The parameters travel with the hash so that raising the cost later does
 * not lock anybody out: old hashes still verify under their own
 * parameters, and `needsRehash` flags them for upgrade on next login.
 */
export async function hashPassword(password, params = PARAMS) {
  if (typeof password !== 'string') {
    throw new TypeError('Password must be a string.');
  }
  if (password.length < MIN_LENGTH) {
    throw new Error(`Password must be at least ${MIN_LENGTH} characters.`);
  }
  if (password.length > MAX_LENGTH) {
    throw new Error(`Password must be at most ${MAX_LENGTH} characters.`);
  }

  const salt = randomBytes(params.saltLength);
  const derived = await scrypt(
    password.normalize('NFKC'),
    salt,
    params.keyLength,
    { N: params.N, r: params.r, p: params.p, maxmem: params.maxmem }
  );

  return [
    PREFIX,
    params.N,
    params.r,
    params.p,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join('$');
}

/** Parse a stored hash, or null if it is not one we recognise. */
export function parseHash(stored) {
  if (typeof stored !== 'string') return null;

  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== PREFIX) return null;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) {
    return null;
  }
  /*
   * Sanity-bound the parameters read from storage. A corrupted or hostile
   * row claiming N=2^30 would otherwise ask scrypt for gigabytes and take
   * the process down - a denial of service triggered by a database value.
   */
  if (N < 1024 || N > 1_048_576 || r < 1 || r > 32 || p < 1 || p > 16) {
    return null;
  }

  try {
    return {
      N,
      r,
      p,
      salt: Buffer.from(parts[4], 'base64'),
      hash: Buffer.from(parts[5], 'base64'),
    };
  } catch {
    return null;
  }
}

/**
 * Is this the right password?
 *
 * Always returns a boolean; never throws for bad input. A caller must not
 * be able to tell a malformed stored hash from a wrong password, because
 * that difference leaks which accounts exist.
 */
export async function verifyPassword(password, stored) {
  const parsed = parseHash(stored);

  /*
   * No usable hash - unknown user, or a corrupted row. Do the work anyway
   * against a throwaway salt, so the response time matches the real path.
   * Returning early here is the classic user-enumeration oracle: sign-in
   * for a non-existent address would answer in microseconds while a real
   * one took 100ms.
   */
  if (!parsed) {
    await scrypt('', randomBytes(PARAMS.saltLength), PARAMS.keyLength, {
      N: PARAMS.N,
      r: PARAMS.r,
      p: PARAMS.p,
      maxmem: PARAMS.maxmem,
    }).catch(() => null);
    return false;
  }

  if (typeof password !== 'string' || password.length > MAX_LENGTH) {
    return false;
  }

  let derived;
  try {
    derived = await scrypt(
      password.normalize('NFKC'),
      parsed.salt,
      parsed.hash.length,
      { N: parsed.N, r: parsed.r, p: parsed.p, maxmem: PARAMS.maxmem }
    );
  } catch {
    return false;
  }

  if (derived.length !== parsed.hash.length) return false;
  return timingSafeEqual(derived, parsed.hash);
}

/**
 * Was this hash made with weaker parameters than we now use?
 *
 * Call it after a successful login: if true, re-hash the password the user
 * just proved they know and store the stronger hash. That is the only
 * moment the plaintext is available to upgrade it.
 */
export function needsRehash(stored, params = PARAMS) {
  const parsed = parseHash(stored);
  if (!parsed) return true;
  return parsed.N < params.N || parsed.r < params.r || parsed.p < params.p;
}

export default { hashPassword, verifyPassword, needsRehash, parseHash };
