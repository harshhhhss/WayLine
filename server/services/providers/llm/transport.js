/**
 * Typical trains and buses for a route, suggested by the LLM.
 *
 * WHY THE LLM AT ALL: there is no legal, open, keyless API for Indian
 * station-to-station timetables. The unofficial IRCTC wrappers all breach its
 * terms. So rather than scrape, we ask the model which services *typically*
 * run a route - the kind of thing a well-travelled friend would tell you - and
 * then we are extremely loud about what that is worth.
 *
 * THE RULES THIS MODULE ENFORCES, regardless of what the model returns:
 *   - every offer is source:'estimate', never 'live';
 *   - `seatsLeft` is forced to null. The model cannot know availability, and a
 *     number here would be a lie with real consequences;
 *   - fares are kept only as a rough typical range, never a quote;
 *   - every offer carries a verifyNote pointing at the operator's own site.
 *
 * If GEMINI_API_KEY is absent this provider returns nothing, and the registry
 * carries on with the other providers.
 */

import { generateJson, isGeminiConfigured } from '../../gemini.js';
import { buildDeepLink } from '../deeplinks.js';
import { SOURCE_ESTIMATE } from '../types.js';

export const PROVIDER_NAME = 'llm';

const MODE_LABEL = {
  train: 'trains',
  bus: 'intercity buses',
  flight: 'flights',
};

const LINK_KEY = { train: 'irctc', bus: 'redbus', flight: 'mmtflights' };

const VERIFY_TARGET = {
  train: 'IRCTC',
  bus: 'redBus or the operator',
  flight: 'the airline',
};

function buildPrompt({ mode, from, to, count }) {
  return `You are an experienced Indian travel agent.

List up to ${count} ${MODE_LABEL[mode]} that TYPICALLY operate between ${from} and ${to}.

These are well-known regular services, not live availability. Do not invent
anything you are unsure of - returning fewer entries is better than guessing.

Hard rules:
- Only services that genuinely run this route on a regular basis.
- "departClock" and "arriveClock" are the service's usual scheduled times in
  24h "HH:MM" form. If a service arrives the next day, still give its clock
  time; do not add a date.
- "typicalFareINR" is a rough typical one-way fare per person in Indian Rupees
  as a plain number. If you are not reasonably confident, use null.
- "durationMin" is the usual journey time in minutes.
- "class" is the usual travel class or vehicle type (e.g. "AC 3-Tier (3A)",
  "AC Sleeper", "Economy").
- Never state seat availability, live fares, or whether a service runs on a
  specific date. You cannot know those.

Reply with JSON only, matching exactly this shape:
{
  "services": [
    {
      "name": "string",
      "operator": "string",
      "departClock": "HH:MM",
      "arriveClock": "HH:MM",
      "durationMin": 0,
      "typicalFareINR": 0,
      "class": "string",
      "runsOn": "string describing usual days, e.g. daily"
    }
  ]
}`;
}

/** Accept {services:[...]}, {trains:[...]} or a bare array. */
function toServiceArray(payload) {
  if (Array.isArray(payload)) return payload;
  for (const key of ['services', 'trains', 'buses', 'flights', 'items']) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return [];
}

/**
 * @param {object} query {mode, from, to, date, passengers, count?}
 * @returns {Promise<Array<object>>} raw offers for the registry
 */
export async function search(query = {}) {
  const { mode = 'train', from = '', to = '', date = '', count = 6 } = query;

  if (!from || !to || !date) return [];
  if (!MODE_LABEL[mode]) return [];
  // No key: stay silent and let the other providers answer.
  if (!isGeminiConfigured()) return [];

  const payload = await generateJson({
    prompt: buildPrompt({ mode, from, to, count }),
    // Low temperature: we want the well-known services, not creativity.
    temperature: 0.2,
    maxOutputTokens: 2048,
  });

  const link = buildDeepLink(LINK_KEY[mode], { from, to, date });

  return toServiceArray(payload).map((service, index) => ({
    id: `llm-${mode}-${index}-${String(service?.name ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)}`,
    provider: PROVIDER_NAME,
    mode,
    operator: service?.operator ?? '',
    name: service?.name ?? '',
    // Bare clocks; the registry combines them with the query date and rolls
    // an overnight arrival onto the following day.
    departTime: service?.departClock ?? null,
    arriveTime: service?.arriveClock ?? null,
    durationMin: service?.durationMin ?? null,
    priceINR: service?.typicalFareINR ?? null,
    class: service?.class ?? '',
    deepLink: link?.url ?? '',

    // Hard-coded, not taken from the model. See the module header.
    source: SOURCE_ESTIMATE,
    seatsLeft: null,
    runsOn: typeof service?.runsOn === 'string' ? service.runsOn : '',
    priceBasis: 'typical fare, not a live quote',
    verifyNote: `Typical service - verify times, fare and availability on ${VERIFY_TARGET[mode]}.`,
  }));
}

export const provider = {
  name: PROVIDER_NAME,
  vertical: 'transport',
  search,
};

export default provider;
