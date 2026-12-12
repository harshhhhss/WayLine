/**
 * A circuit breaker for geocoding backends.
 *
 * THE PROBLEM, MEASURED
 * When Photon is unreachable, every single geocoding request pays its full
 * retry-and-backoff budget before falling through to Nominatim. Observed on
 * a network that blocks Photon:
 *
 *   GEOCODER_PROVIDERS=photon,nominatim   /api/places/suggest -> 25.6 s
 *   GEOCODER_PROVIDERS=nominatim          /api/places/suggest ->  1.0 s
 *
 * The chain works. It is just 25 seconds slower than it needs to be, on
 * every request, for as long as the provider stays down - and autocomplete
 * is latency-critical, so a dead first provider does not merely slow the
 * destination field, it makes it unusable.
 *
 * WHAT THIS IS ALLOWED TO DO, AND WHAT IT IS NOT
 *
 * It may ONLY decide whether a backend is tried. It never sees a result,
 * never scores a candidate, never touches a verification status. Feed it a
 * healthy set of providers and it stays closed forever, every backend is
 * tried in the configured order, and the output is byte-for-byte what it
 * was before this file existed. There is a test pinning exactly that.
 *
 * THE THREE STATES
 *
 *   closed     Normal. Requests go through. Consecutive failures counted.
 *   open       Threshold reached. Requests are SKIPPED, instantly, until
 *              the cooldown expires.
 *   half-open  Cooldown expired. Exactly ONE probe is allowed through.
 *              Success closes the breaker; failure opens it again for a
 *              fresh cooldown. Further requests are skipped while the
 *              probe is in flight, so a recovering provider gets one
 *              caller's patience rather than everybody's.
 *
 * WHY A SUCCESS RESETS THE COUNT TO ZERO
 * The count is of CONSECUTIVE failures. A provider that fails, succeeds,
 * fails, succeeds is flaky but usable, and tripping on cumulative failures
 * would eventually take it out for no good reason.
 */

/**
 * Defaults, overridable per instance and from the environment.
 *
 * THRESHOLD IS 2, NOT 3.
 *
 * Measured with Photon unreachable: each failing request costs ~26s before
 * the chain falls through, so the threshold is literally the number of
 * 26-second requests a user waits through before the breaker starts
 * helping. At 3 that is 78 seconds of a destination field that appears
 * broken; at 2 it is 52.
 *
 * Lower is not free - a provider with a brief hiccup is taken out sooner -
 * but the cooldown is only 60s and recovery costs one probe, so the
 * downside of being too eager is small and the downside of being too
 * patient is a feature nobody can use.
 */
export const DEFAULT_THRESHOLD = 2;
export const DEFAULT_COOLDOWN_MS = 60_000;

export const CLOSED = 'closed';
export const OPEN = 'open';
export const HALF_OPEN = 'half-open';

export class CircuitBreaker {
  /**
   * @param {object} [options]
   * @param {number} [options.threshold]  consecutive failures before opening
   * @param {number} [options.cooldownMs] how long to stay open
   * @param {Function} [options.now]      injectable clock, for tests
   * @param {Function} [options.onChange] called with (name, from, to)
   */
  constructor({
    threshold = DEFAULT_THRESHOLD,
    cooldownMs = DEFAULT_COOLDOWN_MS,
    now = Date.now,
    onChange = null,
  } = {}) {
    this.threshold = Math.max(1, threshold);
    this.cooldownMs = Math.max(0, cooldownMs);
    this.now = now;
    this.onChange = onChange;
    /** @type {Map<string, {state: string, failures: number, openedAt: number, probing: boolean}>} */
    this.entries = new Map();
  }

  /** The record for a backend, created closed on first sight. */
  entry(name) {
    let found = this.entries.get(name);
    if (!found) {
      found = { state: CLOSED, failures: 0, openedAt: 0, probing: false };
      this.entries.set(name, found);
    }
    return found;
  }

  transition(name, entry, next) {
    if (entry.state === next) return;
    const from = entry.state;
    entry.state = next;
    this.onChange?.(name, from, next);
  }

  /**
   * The breaker's view of a backend right now.
   *
   * Reading the state is not free of side effects: an open breaker whose
   * cooldown has expired becomes half-open here. That is deliberate - the
   * alternative is a timer per backend, and a lazily-evaluated state needs
   * no cleanup and cannot leak.
   */
  state(name) {
    /*
     * A read does NOT create a record.
     *
     * `entry()` would, and that made merely asking about a provider enough
     * to make it appear in `describe()` - so /api/health would list
     * backends that have never been called, with a made-up clean bill of
     * health. A provider nobody has tried is closed by definition; saying
     * so costs nothing and invents nothing.
     */
    const entry = this.entries.get(name);
    if (!entry) return CLOSED;

    if (
      entry.state === OPEN &&
      this.now() - entry.openedAt >= this.cooldownMs
    ) {
      this.transition(name, entry, HALF_OPEN);
      entry.probing = false;
    }

    return entry.state;
  }

  /**
   * May this backend be tried?
   *
   * Calling this CLAIMS the probe slot when half-open, so two concurrent
   * callers cannot both decide they are the probe.
   */
  allow(name) {
    const state = this.state(name);
    const entry = this.entry(name);

    if (state === CLOSED) return true;
    if (state === OPEN) return false;

    // Half-open: exactly one caller gets through.
    if (entry.probing) return false;
    entry.probing = true;
    return true;
  }

  /** The backend answered. */
  recordSuccess(name) {
    const entry = this.entry(name);
    entry.failures = 0;
    entry.probing = false;
    this.transition(name, entry, CLOSED);
  }

  /**
   * The backend failed.
   *
   * A failure while half-open re-opens immediately, without waiting to
   * re-reach the threshold: the probe existed precisely to answer "is it
   * back yet", and the answer was no.
   */
  recordFailure(name) {
    const entry = this.entry(name);

    if (entry.state === HALF_OPEN) {
      entry.probing = false;
      entry.openedAt = this.now();
      this.transition(name, entry, OPEN);
      return;
    }

    entry.failures += 1;

    if (entry.failures >= this.threshold) {
      entry.openedAt = this.now();
      entry.probing = false;
      this.transition(name, entry, OPEN);
    }
  }

  /** Milliseconds until an open breaker will offer a probe. 0 otherwise. */
  cooldownRemaining(name) {
    const entry = this.entry(name);
    if (entry.state !== OPEN) return 0;
    return Math.max(0, entry.openedAt + this.cooldownMs - this.now());
  }

  /** Forget everything. Tests must not inherit another test's state. */
  reset() {
    this.entries.clear();
  }

  /** A plain snapshot, for /api/health and for logs. */
  describe() {
    const out = {};
    for (const [name] of this.entries) {
      out[name] = {
        state: this.state(name),
        failures: this.entry(name).failures,
        cooldownMsRemaining: this.cooldownRemaining(name),
      };
    }
    return out;
  }
}

/**
 * The process-wide breaker used by services/geocode.js.
 *
 * Shared deliberately: the whole point is that one request's discovery that
 * a provider is down saves every other request from finding out the same
 * way. A per-request breaker would learn nothing.
 */
export const geocoderBreaker = new CircuitBreaker();

/** Apply environment configuration. Called once at startup. */
export function configureBreaker({ threshold, cooldownMs } = {}) {
  if (Number.isFinite(threshold)) {
    geocoderBreaker.threshold = Math.max(1, threshold);
  }
  if (Number.isFinite(cooldownMs)) {
    geocoderBreaker.cooldownMs = Math.max(0, cooldownMs);
  }
  return geocoderBreaker;
}

export default geocoderBreaker;
