/**
 * Usage metering.
 *
 * WHAT IS RECORDED, AND WHAT IS DELIBERATELY NOT
 *
 * Recorded: which organization, which key, which operation, whether it
 * succeeded, how long it took, and how many upstream calls it cost us -
 * model calls and geocoder lookups, because those are what the operation
 * actually costs to serve and therefore what a price is built from.
 *
 * NOT recorded: the destination, the dates, the traveller count, or
 * anything else from the request body. A usage table is read by support,
 * by finance and by whoever exports it to a spreadsheet, and a table of
 * where a customer's customers are travelling is a privacy liability that
 * earns nothing. If someone needs that later it can be added
 * deliberately, with a retention policy; it must not arrive by accident
 * because it was convenient to log the whole body.
 *
 * WHY WRITES ARE FIRE-AND-FORGET
 * A metering write must never fail a request that has already succeeded.
 * The customer got their itinerary; losing a billing row is our problem
 * and a far smaller one than returning a 500 for work we actually did.
 */

import { getStore } from '../stores/index.js';
import { createLogger } from './logger.js';

const log = createLogger({ module: 'metering' });

export const OPERATIONS = [
  'itinerary.create',
  'itinerary.read',
  'itinerary.list',
];

/**
 * Record one billable operation.
 *
 * Never throws and never awaits the caller. Returns a promise only so
 * tests can wait for the write.
 */
export function record(
  { orgId, keyId, operation, ok = true, ms = 0, environment = 'live', cost = {} },
  store = getStore()
) {
  if (!orgId) return Promise.resolve();

  const event = {
    orgId,
    keyId: keyId || null,
    operation,
    ok: Boolean(ok),
    ms: Math.max(0, Math.round(ms)),
    environment,
    // What the call cost us upstream, which is what a price is built from.
    modelCalls: Math.max(0, Math.round(cost.modelCalls || 0)),
    geocodeCalls: Math.max(0, Math.round(cost.geocodeCalls || 0)),
    at: new Date(),
  };

  return Promise.resolve(store.recordUsage(event)).catch((error) => {
    // Losing a row is better than failing a request that already worked.
    log.warn('could not record usage', { error: error.message, operation });
  });
}

/**
 * A usage summary for one organization.
 *
 * `test`-environment calls are counted separately and never billed, which
 * is the whole reason the two key environments exist.
 */
export async function summarise(
  orgId,
  { since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } = {},
  store = getStore()
) {
  const events = await store.usageSince(orgId, since);

  const empty = () => ({
    total: 0,
    ok: 0,
    failed: 0,
    modelCalls: 0,
    geocodeCalls: 0,
    byOperation: {},
  });

  const summary = { live: empty(), test: empty(), since, latencyMs: {} };
  const durations = [];

  for (const event of events) {
    const bucket = summary[event.environment] || summary.live;

    bucket.total += 1;
    if (event.ok) bucket.ok += 1;
    else bucket.failed += 1;

    bucket.modelCalls += event.modelCalls || 0;
    bucket.geocodeCalls += event.geocodeCalls || 0;
    bucket.byOperation[event.operation] =
      (bucket.byOperation[event.operation] || 0) + 1;

    if (event.ok) durations.push(event.ms);
  }

  /*
   * p50 and p95 rather than a mean.
   *
   * Planning latency is long-tailed - a cache hit and a cold multi-city
   * plan differ by an order of magnitude - and a mean of those two
   * describes neither. p95 is the number a customer notices.
   */
  durations.sort((a, b) => a - b);
  const at = (q) =>
    durations.length
      ? durations[Math.min(durations.length - 1, Math.floor(q * durations.length))]
      : 0;

  summary.latencyMs = { p50: at(0.5), p95: at(0.95), samples: durations.length };

  return summary;
}

/**
 * Count the upstream work a planning call did.
 *
 * Derived from the plan's own metadata rather than instrumented at the
 * call sites: the geocoding tally is already computed and attached to
 * every plan, so reading it costs nothing and cannot drift from what
 * actually happened.
 */
export function costOf(plan) {
  const geo = plan?.meta?.geocoding;
  const cities = Array.isArray(plan?.cities) ? plan.cities.length : 1;

  return {
    // One suggestion call per city.
    modelCalls: Math.max(1, cities),
    geocodeCalls: geo?.total ?? 0,
  };
}

export default { record, summarise, costOf, OPERATIONS };
