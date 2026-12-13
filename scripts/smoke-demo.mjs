#!/usr/bin/env node
/**
 * Is the deployed demo actually working?
 *
 * Run this against a URL the moment a deploy finishes, and before
 * putting that URL in a README where strangers will click it.
 *
 * WHY IT CHECKS SHAPE AND NOT JUST STATUS
 * A 200 from /api/health proves the process is alive. It does not prove
 * the thing the product claims: that a plan comes back with real stops,
 * at real clock times, each carrying a verification status. Every
 * interesting failure here - a geocoder blocked by an upstream policy,
 * an empty itinerary from a destination the sample library does not
 * know, a misconfigured frontend rewrite sending /api to the static
 * host - returns a perfectly healthy 200 and a useless payload.
 *
 * Usage:
 *   node scripts/smoke-demo.mjs https://wayline.vercel.app
 *   npm run smoke -- https://wayline.vercel.app
 *
 * Exits non-zero if any check fails, so CI or a deploy hook can gate on
 * it. No key, no secret, no argument other than the URL.
 */

const base = (process.argv[2] || '').replace(/\/+$/, '');

if (!base || !/^https?:\/\//.test(base)) {
  console.error('Usage: node scripts/smoke-demo.mjs <url>');
  console.error('   eg: node scripts/smoke-demo.mjs https://wayline.vercel.app');
  process.exit(2);
}

const TIMEOUT_MS = 90_000;

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (detail) console.log(`      ${detail}`);
};

/** fetch with a deadline, because a hung deploy should fail, not hang. */
async function get(path, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${base}${path}`, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

console.log(`\nWayline — smoke test\n${base}\n`);

/* ------------------------------ health ------------------------------ */

let health = null;

try {
  const response = await get('/api/health');
  const text = await response.text();

  try {
    health = JSON.parse(text);
  } catch {
    /*
     * The commonest deploy mistake by a mile: the frontend host serves
     * index.html for /api/* because the rewrite to the API is missing
     * or points at the wrong hostname. It looks like a 200 with HTML.
     */
    check(
      'GET /api/health returns JSON',
      false,
      text.trimStart().startsWith('<')
        ? 'got HTML, not JSON — the frontend is serving /api itself. Check the rewrite in vercel.json.'
        : `got ${text.slice(0, 80)}`
    );
  }

  if (health) {
    check(
      'GET /api/health',
      response.ok && health.status === 'ok',
      `status=${health.status} env=${health.environment} llm=${health.llm?.provider} ` +
        `mongo=${health.mongo}`
    );

    check(
      'the demo declares itself',
      health.llm?.provider !== 'mock' || health.environment !== 'production'
        ? true
        : Array.isArray(health.warnings) &&
            health.warnings.some((w) => /demo|mock/i.test(String(w))),
      health.llm?.provider === 'mock'
        ? 'running on sample places, and the health payload says so'
        : `running a real model (${health.llm?.provider}) — not a keyless demo`
    );

    const breakers = health.providers?.geocoderBreakers ?? {};
    const open = Object.entries(breakers)
      .filter(([, v]) => v.state === 'open')
      .map(([k]) => k);

    check(
      'geocoder circuit breakers are closed',
      open.length < Object.keys(breakers).length,
      open.length
        ? `open: ${open.join(', ')} — these providers are being skipped, so stops will come back "not checked"`
        : `all ${Object.keys(breakers).length} closed`
    );
  }
} catch (error) {
  check('GET /api/health', false, error.message);
}

/* ------------------------------- plan ------------------------------- */

let plan = null;

try {
  const response = await get('/api/trips/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      destination: 'Kyoto, Japan',
      days: 2,
      travellers: 2,
      budget: 'medium',
      pace: 'balanced',
      interests: ['History', 'Food'],
    }),
  });

  const text = await response.text();
  try {
    plan = JSON.parse(text);
  } catch {
    plan = null;
  }

  check(
    'POST /api/trips/plan',
    response.ok && Boolean(plan?.itinerary),
    response.ok
      ? `destination="${plan?.destination}" demoMode=${plan?.meta?.demoMode}`
      : `${response.status} ${text.slice(0, 160)}`
  );
} catch (error) {
  check('POST /api/trips/plan', false, error.message);
}

/* --------------------------- the shape ------------------------------ */

if (plan?.itinerary) {
  const days = Array.isArray(plan.itinerary.days) ? plan.itinerary.days : [];
  const stops = days.flatMap((day) =>
    (day.stops ?? []).filter((s) => s.type === 'stop')
  );

  check(
    'the plan has days with stops',
    days.length >= 1 && stops.length >= 2,
    `${days.length} days, ${stops.length} stops`
  );

  const timed = stops.filter((s) => /^\d{2}:\d{2}$/.test(s.startTime ?? ''));
  check(
    'every stop has a clock time',
    stops.length > 0 && timed.length === stops.length,
    `${timed.length}/${stops.length} timed, first at ${stops[0]?.startTime ?? '—'}`
  );

  const located = stops.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)
  );
  check(
    'every stop has coordinates',
    stops.length > 0 && located.length === stops.length,
    `${located.length}/${stops.length}`
  );

  const KNOWN = ['confirmed', 'corrected', 'unconfirmed', 'unchecked'];
  const labelled = stops.filter((s) => KNOWN.includes(s.geo?.status));
  check(
    'every stop carries a verification status',
    stops.length > 0 && labelled.length === stops.length,
    `${labelled.length}/${stops.length} — ` +
      KNOWN.map(
        (k) => `${k}:${stops.filter((s) => s.geo?.status === k).length}`
      ).join(' ')
  );

  const geo = plan.meta?.geocoding;
  check(
    'the verification score adds up',
    Boolean(geo) &&
      geo.total === stops.length &&
      geo.verified === (geo.confirmed ?? 0) + (geo.corrected ?? 0),
    geo
      ? `${geo.verified}/${geo.total} verified (${geo.confirmed} confirmed, ${geo.corrected} corrected)`
      : 'meta.geocoding is missing'
  );

  /*
   * A live demo where nothing verifies is working in the narrow sense
   * and broken in the one that matters - the whole claim is that the
   * places are checked. Worth its own line rather than hiding inside
   * the score check above.
   */
  check(
    'verification actually ran',
    Boolean(geo) && geo.verified > 0,
    geo?.verified
      ? `${geo.verified} of ${geo.total} stops confirmed against OpenStreetMap`
      : 'nothing verified — the geocoder is unreachable, rate-limited or blocked'
  );
}

/* ------------------------------ the app ----------------------------- */

try {
  const response = await get('/');
  const html = await response.text();
  check(
    'the frontend serves the app',
    response.ok && /<div id="root"/.test(html),
    `${response.status}, ${Math.round(html.length / 1024)} KB of HTML`
  );
} catch (error) {
  check('the frontend serves the app', false, error.message);
}

/* ------------------------------ verdict ----------------------------- */

const failed = results.filter((r) => !r.ok);
console.log(
  `\n${failed.length ? 'FAILED' : 'OK'}  ` +
    `${results.length - failed.length}/${results.length} checks passed\n`
);

process.exit(failed.length ? 1 : 0);
