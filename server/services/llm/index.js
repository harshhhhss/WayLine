/**
 * The language-model boundary.
 *
 * WHY THIS EXISTS
 * `planner.js` used to import `suggestPlaces` straight from `gemini.js`,
 * which meant the choice of model vendor was welded into the planning code.
 * For a product being sold to agencies that is a problem on three fronts: a
 * buyer may already have a contract with a different vendor, some buyers
 * cannot send data to Google at all for data-residency reasons, and a demo
 * needs to run with no vendor and no key. One seam fixes all three.
 *
 * WHAT IT ADDS BEYOND INDIRECTION
 *
 * A hard timeout. `gemini.js` already retries a 429/500/503 twice with
 * backoff, which is right, but the retry budget bounds the number of
 * attempts rather than the total wall time - a connection that opens and
 * then stalls is not a retryable failure, it just hangs. In front of a
 * public API that is a request that never returns and a socket that is
 * never freed. `LLM_TIMEOUT_MS` is the ceiling on the whole operation.
 *
 * The timeout is deliberately enforced HERE and not inside gemini.js,
 * because it must apply to every adapter, including ones written later by
 * someone who forgets.
 */

import { config } from '../../config/index.js';
import { createLogger } from '../logger.js';
import { suggestPlaces as geminiSuggest, isGeminiConfigured } from '../gemini.js';
import { mockSuggest, mockTweak } from './mock.js';

const log = createLogger({ module: 'llm' });

/** Thrown when the model did not answer inside the configured ceiling. */
export class LlmTimeout extends Error {
  constructor(ms) {
    super(`The suggestion model did not respond within ${ms}ms.`);
    this.name = 'LlmTimeout';
    this.status = 504;
  }
}

export const LLM_ADAPTERS = {
  gemini: {
    name: 'gemini',
    suggest: geminiSuggest,
    // null means "use the prompt path"; see proposeTweak below.
    tweak: null,
    configured: () => isGeminiConfigured(),
  },
  mock: {
    name: 'mock',
    suggest: mockSuggest,
    tweak: mockTweak,
    configured: () => true,
  },
};

/** The adapter the environment selects. Unknown names fall back to gemini. */
export function selectAdapter(name = config.LLM_PROVIDER) {
  return LLM_ADAPTERS[name] || LLM_ADAPTERS.gemini;
}

/** Whether the configured provider can actually run. Used by /health. */
export function isLlmConfigured() {
  return selectAdapter().configured();
}

/** Which provider is in use, for diagnostics. */
export function describeLlm() {
  const adapter = selectAdapter();
  return {
    provider: adapter.name,
    configured: adapter.configured(),
    timeoutMs: config.LLM_TIMEOUT_MS,
  };
}

/**
 * Race a promise against the configured ceiling.
 *
 * Note that this does not CANCEL the underlying work - the fetch inside the
 * adapter carries on until its own timeout. It bounds how long the caller
 * waits, which is the thing that matters for an HTTP request. Properly
 * cancelling would mean threading an AbortSignal through every adapter, and
 * is worth doing once more than one real adapter exists.
 */
function withTimeout(promise, ms) {
  let timer;
  const ceiling = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new LlmTimeout(ms)), ms);
  });

  return Promise.race([promise, ceiling]).finally(() => clearTimeout(timer));
}

/**
 * Ask the configured model for candidate places.
 *
 * Same signature and same return shape as gemini.js#suggestPlaces, so this
 * is a drop-in replacement at the planner's injection point.
 *
 * @returns {Promise<Array<object>>} raw, unsanitized place objects
 */
export async function suggestPlaces(request) {
  const adapter = selectAdapter();
  const started = Date.now();

  try {
    const places = await withTimeout(
      adapter.suggest(request),
      config.LLM_TIMEOUT_MS
    );

    log.debug('suggestions returned', {
      provider: adapter.name,
      destination: request?.destination,
      count: Array.isArray(places) ? places.length : 0,
      ms: Date.now() - started,
    });

    return places;
  } catch (error) {
    log.warn('suggestion request failed', {
      provider: adapter.name,
      destination: request?.destination,
      ms: Date.now() - started,
      error: error.message,
    });
    throw error;
  }
}

/**
 * Propose tweak operations for an instruction.
 *
 * Returns null when the configured adapter has no tweak implementation of
 * its own, which tells the caller to go through the normal prompt path.
 * That keeps the real behaviour - a model reading a prompt - as the
 * default, with the rule-based adapter as a genuine alternative rather
 * than a shim wrapped around the prompt.
 */
export async function proposeTweak(input) {
  const adapter = selectAdapter();
  if (typeof adapter.tweak !== 'function') return null;

  return withTimeout(adapter.tweak(input), config.LLM_TIMEOUT_MS);
}

export default {
  suggestPlaces,
  proposeTweak,
  selectAdapter,
  isLlmConfigured,
  describeLlm,
};
