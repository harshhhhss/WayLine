/**
 * The provider registry.
 *
 * Which adapters run is decided entirely by environment flags:
 *
 *   TRANSPORT_PROVIDERS=mock,deeplink
 *   HOTEL_PROVIDERS=osm,deeplink
 *
 * CONTRACT - the whole point of this file: one provider failing must never
 * affect another. Every adapter runs concurrently under its own timeout via
 * Promise.allSettled, and a rejection, a hang, a thrown string or a provider
 * that returns garbage is caught, recorded in the `providers` diagnostic array
 * and otherwise ignored. A caller always gets a usable result object, even if
 * every provider failed.
 *
 * Results are normalized here, never by the adapters, so a misbehaving
 * provider cannot push an unvalidated field into the response.
 */

import {
  normalizeHotelOffers,
  normalizeOffers,
  SOURCE_ESTIMATE,
  SOURCE_LIVE,
  SOURCE_MOCK,
} from './types.js';

import * as mockTransport from './mock/transport.js';
import * as mockHotels from './mock/hotels.js';
import { transportProvider, hotelProvider } from './deeplinkProvider.js';
import * as osmHotels from './osm/hotels.js';
import * as llmTransport from './llm/transport.js';

/** Default flags: works with zero configuration and zero keys. */
export const DEFAULT_TRANSPORT_PROVIDERS = 'mock,deeplink';
export const DEFAULT_HOTEL_PROVIDERS = 'osm,deeplink';

/** How long any single provider gets before we give up on it. */
export const DEFAULT_TIMEOUT_MS = 8000;

/* ------------------------------------------------------------------ *
 * Adapter tables
 * ------------------------------------------------------------------ */

export const TRANSPORT_ADAPTERS = {
  mock: mockTransport.provider,
  deeplink: transportProvider,
  llm: llmTransport.provider,
};

export const HOTEL_ADAPTERS = {
  mock: mockHotels.provider,
  deeplink: hotelProvider,
  osm: osmHotels.provider,
};

/** Parse a comma-separated flag into a clean, de-duplicated list. */
export function parseProviderList(value, fallback) {
  const raw = typeof value === 'string' && value.trim() ? value : fallback;
  return [
    ...new Set(
      String(raw)
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
}

/**
 * Resolve names to adapters, reporting names that do not exist rather than
 * throwing - a typo in an env var should degrade, not take the server down.
 */
export function resolveAdapters(names, table) {
  const resolved = [];
  const unknown = [];
  for (const name of names) {
    if (table[name]) resolved.push(table[name]);
    else unknown.push(name);
  }
  return { resolved, unknown };
}

/* ------------------------------------------------------------------ *
 * Isolated execution
 * ------------------------------------------------------------------ */

class ProviderTimeout extends Error {
  constructor(ms) {
    super(`timed out after ${ms}ms`);
    this.name = 'ProviderTimeout';
  }
}

/**
 * Run one provider under a timeout. Never throws: resolves to a result record
 * describing success or the specific failure.
 */
async function runProvider(provider, query, { timeoutMs, env }) {
  const started = Date.now();
  let timer;

  try {
    const result = await Promise.race([
      // A provider may be sync-throwing; Promise.resolve().then defers it into
      // the promise chain so it is caught here rather than escaping the race.
      Promise.resolve().then(() => provider.search(query, env)),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new ProviderTimeout(timeoutMs)), timeoutMs);
      }),
    ]);

    return {
      name: provider.name,
      status: 'ok',
      ms: Date.now() - started,
      raw: Array.isArray(result) ? result : [],
      error: null,
    };
  } catch (err) {
    return {
      name: provider.name,
      status: err instanceof ProviderTimeout ? 'timeout' : 'error',
      ms: Date.now() - started,
      raw: [],
      // A provider may reject with a non-Error; coerce before reading .message.
      error: err?.message ? String(err.message) : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Run every adapter concurrently, isolating each one. */
async function runAll(adapters, query, options) {
  const settled = await Promise.allSettled(
    adapters.map((adapter) => runProvider(adapter, query, options))
  );

  // runProvider never rejects, but if it somehow did we still must not throw.
  return settled.map((entry, i) =>
    entry.status === 'fulfilled'
      ? entry.value
      : {
          name: adapters[i]?.name ?? 'unknown',
          status: 'error',
          ms: 0,
          raw: [],
          error: String(entry.reason?.message ?? entry.reason),
        }
  );
}

/** Which source badges are present, for the UI's empty/degraded states. */
function summarizeSources(items) {
  const set = new Set(items.map((item) => item.source));
  return {
    hasLive: set.has(SOURCE_LIVE),
    hasEstimate: set.has(SOURCE_ESTIMATE),
    hasMock: set.has(SOURCE_MOCK),
  };
}

/** Diagnostics without the bulky raw payloads. */
function diagnostics(runs, counts, unknown) {
  const list = runs.map((run) => ({
    name: run.name,
    status: run.status,
    ms: run.ms,
    count: counts.get(run) ?? 0,
    error: run.error,
  }));

  for (const name of unknown) {
    list.push({
      name,
      status: 'unknown',
      ms: 0,
      count: 0,
      error: 'No adapter with that name is registered.',
    });
  }

  return list;
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

/**
 * Search every configured transport provider.
 *
 * @param {object} query {mode, from, to, date, passengers, distanceKm?}
 * @returns {Promise<{offers: Offer[], links: Offer[], providers: object[],
 *                    sources: object}>}
 */
export async function searchTransport(
  query = {},
  { env = process.env, adapters = TRANSPORT_ADAPTERS } = {}
) {
  const names = parseProviderList(
    env.TRANSPORT_PROVIDERS,
    DEFAULT_TRANSPORT_PROVIDERS
  );
  const { resolved, unknown } = resolveAdapters(names, adapters);
  const timeoutMs = Number(env.PROVIDER_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;

  const runs = await runAll(resolved, query, { timeoutMs, env });

  const counts = new Map();
  const all = [];
  for (const run of runs) {
    const normalized = normalizeOffers(run.raw, {
      provider: run.name,
      mode: query.mode,
      queryDate: query.date,
    });
    counts.set(run, normalized.length);
    all.push(...normalized);
  }

  const offers = all.filter((offer) => !offer.handoff);
  const links = all.filter((offer) => offer.handoff);

  return {
    offers: dedupeById(offers),
    links: dedupeById(links),
    providers: diagnostics(runs, counts, unknown),
    sources: summarizeSources(offers),
  };
}

/**
 * Search every configured hotel provider.
 *
 * @param {object} query {lat, lng, checkIn, checkOut, guests, rooms, budget, city?}
 * @returns {Promise<{hotels: HotelOffer[], links: HotelOffer[],
 *                    providers: object[], sources: object}>}
 */
export async function searchHotels(
  query = {},
  { env = process.env, adapters = HOTEL_ADAPTERS } = {}
) {
  const names = parseProviderList(env.HOTEL_PROVIDERS, DEFAULT_HOTEL_PROVIDERS);
  const { resolved, unknown } = resolveAdapters(names, adapters);
  const timeoutMs = Number(env.PROVIDER_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;

  const runs = await runAll(resolved, query, { timeoutMs, env });

  const counts = new Map();
  const all = [];
  for (const run of runs) {
    const normalized = normalizeHotelOffers(run.raw, { provider: run.name });
    counts.set(run, normalized.length);
    all.push(...normalized);
  }

  const hotels = all.filter((hotel) => !hotel.handoff);
  const links = all.filter((hotel) => hotel.handoff);

  return {
    hotels: dedupeById(hotels),
    links: dedupeById(links),
    providers: diagnostics(runs, counts, unknown),
    sources: summarizeSources(hotels),
  };
}

/** First occurrence wins, so provider order in the env flag is the priority. */
function dedupeById(items) {
  const seen = new Set();
  const kept = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    kept.push(item);
  }
  return kept;
}

/** What the /api/health endpoint reports. */
export function describeProviders(env = process.env) {
  const transport = parseProviderList(
    env.TRANSPORT_PROVIDERS,
    DEFAULT_TRANSPORT_PROVIDERS
  );
  const hotel = parseProviderList(env.HOTEL_PROVIDERS, DEFAULT_HOTEL_PROVIDERS);
  return {
    transport,
    hotel,
    unknownTransport: resolveAdapters(transport, TRANSPORT_ADAPTERS).unknown,
    unknownHotel: resolveAdapters(hotel, HOTEL_ADAPTERS).unknown,
    timeoutMs: Number(env.PROVIDER_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  };
}

export default { searchTransport, searchHotels, describeProviders };
