/**
 * Google Gemini REST client.
 *
 * The LLM's ONLY job is to propose candidate places. It never schedules
 * anything - that is the optimizer's job (services/optimizer.js).
 */

const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models';
/**
 * Rolling alias, deliberately.
 *
 * A pinned id retires: gemini-2.5-flash started returning
 * "no longer available to new users" and broke planning outright. An alias
 * keeps working as Google moves the underlying model on.
 */
const DEFAULT_MODEL = 'gemini-flash-lite-latest';
const REQUEST_TIMEOUT_MS = 45_000;

/**
 * Statuses worth a second go.
 *
 * 429 is rate limiting, 500 and 503 are Google's capacity errors - all of them
 * clear on their own. Deliberately absent: 400, 401, 403 and 404. A malformed
 * request, a bad key or a retired model will fail identically every time, and
 * retrying only delays a clear error.
 */
export const RETRYABLE_STATUSES = new Set([429, 500, 503]);

/** Three attempts total: immediate, then ~1s, then ~3s. */
export const RETRY_DELAYS_MS = [1000, 3000];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** +/-25%, so concurrent callers do not retry in lockstep. */
function withJitter(ms) {
  return Math.round(ms * (0.75 + Math.random() * 0.5));
}

export class GeminiError extends Error {
  constructor(message, status = 502, details = undefined) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
    this.details = details;
  }
}

export function isGeminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

function modelName() {
  return process.env.GEMINI_MODEL || DEFAULT_MODEL;
}

/**
 * Which models this API key can actually use.
 *
 * Exists so that a retired model id produces an actionable error instead of a
 * bare "model not found" - the operator gets told what to put in
 * GEMINI_MODEL instead.
 *
 * @returns {Promise<Array<{id: string, supportsGenerateContent: boolean}>>}
 */
export async function listModels({ fetchImpl = fetch } = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetchImpl(API_ROOT, {
      headers: { 'x-goog-api-key': apiKey },
      signal: controller.signal,
    });
    if (!response.ok) return [];

    const payload = await response.json();
    return (payload?.models ?? []).map((model) => ({
      // The API returns "models/gemini-2.5-flash"; GEMINI_MODEL wants the tail.
      id: String(model.name ?? '').replace(/^models\//, ''),
      supportsGenerateContent: Array.isArray(model.supportedGenerationMethods)
        ? model.supportedGenerationMethods.includes('generateContent')
        : true,
    }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Turn a non-retryable HTTP failure into the most useful error we can.
 *
 * A retired or misspelled model id is the single most likely cause of a 404 or
 * 400 here, and "model not found" alone leaves the operator guessing - so we
 * ask the API which models the key can actually use and name them.
 */
async function buildFailure(status, raw, fetchImpl = fetch) {
  let message = `Gemini returned HTTP ${status}.`;
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) message = parsed.error.message;
  } catch {
    /* keep the generic message */
  }

  if (status === 404 || status === 400) {
    // Same transport as the failed call, so this path is testable and a
    // stubbed fetch cannot silently fall through to the real network.
    const available = await listModels({ fetchImpl }).catch(() => []);
    const usable = available.filter((m) => m.supportsGenerateContent);
    if (usable.length) {
      return new GeminiError(
        `${message} GEMINI_MODEL is "${modelName()}". Models available to ` +
          `this key: ${usable.map((m) => m.id).join(', ')}. ` +
          'Set GEMINI_MODEL in server/.env to one of those.',
        502,
        { configuredModel: modelName(), availableModels: usable.map((m) => m.id) }
      );
    }
  }

  return new GeminiError(message, 502);
}

/** Stops per day, by requested pace. */
export function stopsPerDay(pace) {
  switch (pace) {
    case 'relaxed':
      return 3;
    case 'packed':
      return 6;
    case 'balanced':
    default:
      return 4;
  }
}

function buildPrompt({ destination, days, budget, pace, interests, count }) {
  const interestLine = interests.length
    ? interests.join(', ')
    : 'a broad mix of the destination’s best-known highlights';

  return `You are a local travel expert planning a trip to ${destination}.

List exactly ${count} real, individually visitable places in or very near ${destination}.

Traveller profile:
- Trip length: ${days} day(s)
- Pace: ${pace}
- Budget: ${budget}
- Interests: ${interestLine}

Hard rules:
- Only real places that exist today, with accurate real-world latitude and longitude.
- Every place must be within roughly 40 km of the centre of ${destination}.
- No duplicates, and no generic entries such as "city centre" or "local restaurant".
- Weight the selection toward the stated interests, and keep costs realistic for a ${budget} budget.
- "priority" means how strongly you recommend it: 5 = unmissable, 1 = only if there is spare time.
- "durationMin" is a realistic visit length in minutes, between 30 and 240.
- "estCost" is the typical entry/activity cost per person in INDIAN RUPEES (INR),
  as a plain number with no currency symbol or separators (0 for free places).
- "description" is one short sentence, at most 140 characters.
- "localName" is the name the place is known by LOCALLY and in OpenStreetMap,
  in the local language and script (for example "Salzwelten Hallstatt" for the
  Hallstatt Salt Mine, "Welterbemuseum Hallstatt" for its heritage museum,
  "金閣寺" for Kinkaku-ji). Use an empty string if the local name is the
  same as the English name. Do not translate word-by-word and do not invent
  one - leave it empty if you are unsure.

Reply with JSON only, matching exactly this shape:
{
  "places": [
    {
      "name": "string",
      "category": "string",
      "lat": 0.0,
      "lng": 0.0,
      "durationMin": 90,
      "priority": 4,
      "estCost": 20,
      "description": "string",
      "localName": "string"
    }
  ]
}`;
}

/**
 * Extract the model's JSON payload. Gemini honours responseMimeType, but we
 * still defend against code fences and leading prose.
 */
/**
 * Repair JSON that was cut off mid-stream.
 *
 * A response truncated by maxOutputTokens has no closing brackets at all, so
 * the balanced-substring fallback cannot help: there is nothing to balance
 * against. Rather than lose a whole itinerary because the last place was half
 * written, walk the text, find the last point where a complete element had
 * just ended, cut there, and close whatever is still open.
 *
 * Returns null when nothing salvageable is found.
 */
export function repairTruncatedJson(text) {
  const stack = [];
  let inString = false;
  let escaped = false;
  /** Index just past the last complete element at any depth. */
  let lastSafe = -1;
  /**
   * The open containers AT `lastSafe`, not at the end of the scan.
   *
   * This distinction is the whole trick: by the time the text runs out, the
   * stack also holds the half-written object that caused the truncation, and
   * closing that too produces "...{a},{b}}]}" - still invalid.
   */
  let safeStack = null;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === '{' || char === '[') {
      stack.push(char);
    } else if (char === '}' || char === ']') {
      stack.pop();
      // A container just closed, so everything up to here is well formed.
      if (stack.length > 0) {
        lastSafe = i + 1;
        safeStack = stack.slice();
      }
    }
  }

  if (lastSafe === -1 || !safeStack?.length) return null;

  // Close the containers that were still open at that point, innermost first.
  const closers = safeStack
    .reverse()
    .map((open) => (open === '[' ? ']' : '}'))
    .join('');

  const candidate = text.slice(0, lastSafe) + closers;

  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

export function extractJson(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new GeminiError('The model returned an empty response.');
  }

  let cleaned = text.trim();

  // Strip a ```json fence. Use the first fence's contents when it is closed,
  // and everything after the opening fence when the response was cut off
  // before the closing one.
  const closedFence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (closedFence) {
    cleaned = closedFence[1].trim();
  } else {
    const openFence = cleaned.match(/```(?:json)?\s*([\s\S]*)$/i);
    if (openFence) cleaned = openFence[1].trim();
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    /* fall through to the recovery paths */
  }

  // Leading prose, or trailing commentary: take the first balanced container.
  const start = cleaned.search(/[[{]/);
  if (start !== -1) {
    const open = cleaned[start];
    const close = open === '[' ? ']' : '}';
    const end = cleaned.lastIndexOf(close);
    if (end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        /* fall through */
      }
    }

    // Truncated mid-structure: salvage the complete entries.
    const repaired = repairTruncatedJson(cleaned.slice(start));
    if (repaired !== null) return repaired;
  }

  throw new GeminiError('The model did not return valid JSON.', 502, {
    snippet: cleaned.slice(0, 300),
  });
}

/** Accept either {places:[...]} or a bare array. */
export function toPlaceArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.places)) return payload.places;
  if (payload && Array.isArray(payload.items)) return payload.items;
  throw new GeminiError(
    'The model response did not contain a list of places.',
    502
  );
}

/**
 * One Gemini call that is expected to return JSON.
 *
 * Shared by every LLM-backed feature (place candidates, typical-services
 * suggestions) so retries, timeouts, error mapping and JSON extraction live in
 * exactly one place.
 *
 * @param {object} options
 * @param {string} options.prompt
 * @param {number} [options.temperature]
 * @param {number} [options.maxOutputTokens]
 * @returns {Promise<object>} the parsed JSON payload
 */
export async function generateJson({
  prompt,
  temperature = 0.7,
  maxOutputTokens = 8192,
  fetchImpl = fetch,
  retryDelaysMs = RETRY_DELAYS_MS,
}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiError(
      'GEMINI_API_KEY is not set. Copy server/.env.example to server/.env and add your key.',
      503
    );
  }

  const url = `${API_ROOT}/${encodeURIComponent(modelName())}:generateContent`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      topP: 0.95,
      maxOutputTokens,
      responseMimeType: 'application/json',
    },
  };

  /**
   * Retry loop.
   *
   * "This model is currently experiencing high demand" is the single most
   * common way planning fails in practice - it cost two of three attempts on
   * consecutive real runs. Those are transient, so they are worth retrying;
   * a bad key or a retired model never is, and retrying those just makes the
   * user wait three times as long for the same answer.
   */
  let raw = '';
  let response = null;
  let lastTransient = '';

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    if (attempt > 0) {
      // Exponential-ish with jitter, so a burst of callers does not retry in
      // lockstep and re-create the spike they are backing off from.
      await sleep(withJitter(retryDelaysMs[attempt - 1]));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      // A network error or a timeout: transient by nature.
      response = null;
      lastTransient =
        err.name === 'AbortError' ? 'the request timed out' : err.message;
      continue;
    } finally {
      clearTimeout(timer);
    }

    raw = await response.text();

    if (response.ok) break;

    if (RETRYABLE_STATUSES.has(response.status)) {
      lastTransient = `HTTP ${response.status}`;
      response = null;
      continue;
    }

    // Not retryable - fail now with the most useful message we can build.
    // `await`, not a bare throw: buildFailure is async and throwing the
    // promise itself would surface as an unhandled rejection, not a GeminiError.
    throw await buildFailure(response.status, raw, fetchImpl);
  }

  if (!response) {
    // Every attempt hit something transient.
    throw new GeminiError(
      `Gemini is busy right now (${lastTransient}) and did not answer after ` +
        `${retryDelaysMs.length + 1} attempts. Please try again in a moment.`,
      503,
      { attempts: retryDelaysMs.length + 1, lastError: lastTransient }
    );
  }

  let envelope;
  try {
    envelope = JSON.parse(raw);
  } catch {
    throw new GeminiError('Gemini returned a malformed envelope.', 502);
  }

  const candidate = envelope?.candidates?.[0];
  if (!candidate) {
    const blocked = envelope?.promptFeedback?.blockReason;
    throw new GeminiError(
      blocked
        ? `Gemini blocked the request (${blocked}).`
        : 'Gemini returned no candidates.',
      502
    );
  }

  const text = (candidate.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('')
    .trim();

  return extractJson(text);
}

/**
 * Ask Gemini for candidate places.
 * @returns {Promise<Array<object>>} raw, unsanitized place objects
 */
export async function suggestPlaces({
  destination,
  days,
  budget,
  pace,
  interests,
  count,
}) {
  const payload = await generateJson({
    prompt: buildPrompt({ destination, days, budget, pace, interests, count }),
  });

  return toPlaceArray(payload);
}

export default {
  suggestPlaces,
  generateJson,
  stopsPerDay,
  isGeminiConfigured,
};
