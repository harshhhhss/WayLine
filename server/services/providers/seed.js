/**
 * Deterministic pseudo-randomness for the mock providers.
 *
 * The mock data has to be *stable*: the same query must produce byte-identical
 * offers on every call, on every machine, forever. Otherwise the UI flickers
 * between renders, snapshots are useless and "is this a real result?" becomes
 * impossible to answer. So no Math.random anywhere - every mock value is
 * derived from a hash of the query itself.
 *
 * No I/O - safe to unit test.
 */

/** FNV-1a, 32-bit. Small, fast, and stable across Node versions. */
export function hashString(value) {
  const text = String(value ?? '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    // 32-bit FNV prime multiply, kept in range with Math.imul.
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * mulberry32: a tiny, well-distributed PRNG.
 * @param {number|string} seed
 * @returns {() => number} next() yielding [0, 1)
 */
export function makeRng(seed) {
  let state = (typeof seed === 'number' ? seed : hashString(seed)) >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [min, max] inclusive. */
export function rngInt(rng, min, max) {
  const lo = Math.ceil(min);
  const hi = Math.floor(max);
  if (hi <= lo) return lo;
  return lo + Math.floor(rng() * (hi - lo + 1));
}

/** Pick one element deterministically. */
export function rngPick(rng, list) {
  if (!Array.isArray(list) || !list.length) return undefined;
  return list[rngInt(rng, 0, list.length - 1)];
}

/** Round to the nearest `step` - prices that look like prices. */
export function roundTo(value, step = 10) {
  if (!Number.isFinite(value) || step <= 0) return value;
  return Math.round(value / step) * step;
}
