/**
 * The embeddable planner.
 *
 *   <script src="https://api.wayline.example/v1/widget.js"
 *           data-wayline-org="ada-travel"></script>
 *
 * THE SECURITY MODEL, STATED PLAINLY BECAUSE IT IS THE WHOLE DESIGN
 *
 * A widget runs in the customer's page, where anything it holds is
 * readable by anyone who opens devtools. So it holds NO API KEY. A secret
 * key in a `<script>` tag is a secret key in every visitor's browser, and
 * it would let anyone drain that tenant's quota - or read their
 * itineraries - from anywhere.
 *
 * Instead:
 *
 *   1. The embed is identified by the ORGANIZATION SLUG, which is public
 *      and not a credential.
 *   2. The planner runs in an IFRAME served from this origin, so the
 *      customer's page cannot read anything inside it and the iframe
 *      cannot read the customer's page.
 *   3. Requests from the iframe are authorised by ORIGIN against a
 *      per-tenant allow-list.
 *
 * WHAT THAT DOES AND DOES NOT BUY
 * Origin and Referer headers are set by browsers and cannot be forged by
 * page JavaScript - so this stops the embed being lifted onto another
 * website. It does NOT stop a determined party with curl, who can send
 * any Origin they like. That is the same trade every publishable-key
 * widget makes, and it is why the embed route is metered and rate-limited
 * per organization rather than trusted.
 *
 * An integrator who needs real authentication calls /v1 from their own
 * backend with a secret key. That is documented as the difference.
 */

import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

import { getStore } from '../stores/index.js';
import { buildPlan, mapPlanError, validatePlanRequest } from './trips.js';
import { record, costOf } from '../services/metering.js';
import { toPublicItinerary } from './v1.js';
import { config } from '../config/index.js';
import { createLogger } from '../services/logger.js';

const router = Router();
const log = createLogger({ module: 'widget' });

/**
 * Embeds are anonymous, so this is keyed by IP as well as organization.
 * Without the IP component one popular customer's traffic would be a
 * single bucket and one visitor could exhaust it for everybody.
 */
const embedLimiter = rateLimit({
  windowMs: config.RATE_LIMIT_WINDOW_MS,
  limit: Math.max(10, Math.ceil(config.RATE_LIMIT_MAX / 4)),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) =>
    `embed:${req.params?.slug || req.query?.org || 'none'}:${ipKeyGenerator(req.ip)}`,
});

/** Escape for safe interpolation into HTML text or an attribute. */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A hex colour, or the Wayline default. Never interpolated unchecked. */
function safeColor(value, fallback = '#2f6fd0') {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? value : fallback;
}

/** An https URL, or null. Prevents `javascript:` reaching an img src. */
function safeUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

async function findOrgBySlug(slug) {
  const store = getStore();
  if (typeof store.findOrgBySlug === 'function') {
    return store.findOrgBySlug(slug);
  }
  // The memory store has no index by slug; a scan is fine at this size.
  const all = typeof store.listOrgs === 'function' ? await store.listOrgs() : [];
  return all.find((o) => o.slug === slug) || null;
}

/* ------------------------------------------------------------------ *
 * The loader
 * ------------------------------------------------------------------ */

/**
 * GET /v1/widget.js
 *
 * Deliberately tiny and dependency-free. It finds its own <script> tag,
 * reads the org slug from it, and injects a sandboxed iframe. It never
 * touches the host page's styles or globals beyond the element it
 * creates.
 */
router.get('/widget.js', (req, res) => {
  const script = `(function () {
  'use strict';

  // document.currentScript is the tag we are being loaded by, which is how
  // the widget finds its own configuration without a global.
  var tag = document.currentScript;
  if (!tag) return;

  var org = tag.getAttribute('data-wayline-org');
  if (!org) {
    console.error('[wayline] add data-wayline-org="your-org-slug" to the script tag');
    return;
  }

  var origin = new URL(tag.src, window.location.href).origin;
  var height = parseInt(tag.getAttribute('data-height'), 10) || 640;
  var theme = tag.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';

  var frame = document.createElement('iframe');
  frame.src = origin + '/v1/widget/' + encodeURIComponent(org) + '?theme=' + theme;
  frame.title = 'Plan a trip with Wayline';
  frame.loading = 'lazy';
  frame.style.cssText =
    'width:100%;border:0;display:block;min-height:' + height + 'px;';

  /*
   * allow-scripts and allow-forms, and NOT allow-same-origin.
   *
   * Without allow-same-origin the frame is treated as a unique opaque
   * origin, so even though it is served from our domain it cannot reach
   * our cookies or storage. The planner inside needs neither.
   */
  frame.setAttribute(
    'sandbox',
    'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox'
  );
  frame.setAttribute('referrerpolicy', 'origin');

  tag.parentNode.insertBefore(frame, tag.nextSibling);

  // The frame tells us how tall it needs to be; we accept that message
  // ONLY from the frame we created.
  window.addEventListener('message', function (event) {
    if (event.origin !== origin) return;
    if (!event.data || event.data.type !== 'wayline:height') return;
    var next = parseInt(event.data.height, 10);
    if (next > 0 && next < 5000) frame.style.minHeight = next + 'px';
  });
})();`;

  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=600');
  // The loader is meant to be embedded anywhere; the IFRAME is where the
  // origin allow-list is enforced.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.send(script);
});

/* ------------------------------------------------------------------ *
 * The frame
 * ------------------------------------------------------------------ */

/**
 * GET /v1/widget/:slug
 *
 * The embedded planner, branded for the organization.
 *
 * Returns HTML, which is the one place in this server that does - so it
 * is also the one place where escaping matters. Every interpolated value
 * goes through escapeHtml, safeColor or safeUrl, because all of them are
 * tenant-supplied.
 */
router.get('/widget/:slug', embedLimiter, async (req, res) => {
  const slug = String(req.params.slug || '').slice(0, 64);
  const org = await findOrgBySlug(slug);

  if (!org) {
    return res
      .status(404)
      .type('html')
      .send('<!doctype html><p>This planner is not available.</p>');
  }

  /*
   * The origin allow-list.
   *
   * An empty list means "any origin", which is right while a customer is
   * setting the embed up and wrong once it is live - so it is reported in
   * the dashboard rather than left silent.
   */
  const allowed = Array.isArray(org.branding?.allowedOrigins)
    ? org.branding.allowedOrigins
    : [];
  const referer = req.get('referer') || '';
  let refererOrigin = '';
  try {
    refererOrigin = referer ? new URL(referer).origin : '';
  } catch {
    refererOrigin = '';
  }

  if (allowed.length && refererOrigin && !allowed.includes(refererOrigin)) {
    log.warn('embed refused for an origin not on the allow-list', {
      slug,
      origin: refererOrigin,
    });
    return res
      .status(403)
      .type('html')
      .send('<!doctype html><p>This planner is not enabled for this site.</p>');
  }

  const brand = org.branding || {};
  const color = safeColor(brand.primaryColor);
  const name = escapeHtml(brand.name || org.name);
  const logo = safeUrl(brand.logoUrl);
  const dark = req.query.theme === 'dark';

  /*
   * A frame-ancestors CSP rather than X-Frame-Options.
   *
   * The whole point is to BE framed, so denying it is wrong - but it
   * should only be framable by the sites the customer listed. With an
   * empty allow-list this stays permissive and the dashboard says so.
   */
  const ancestors = allowed.length ? allowed.join(' ') : '*';
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      "script-src 'unsafe-inline'",
      "img-src https: data:",
      `connect-src 'self'`,
      `frame-ancestors ${ancestors}`,
    ].join('; ')
  );
  res.setHeader('Cache-Control', 'no-store');

  return res.type('html').send(`<!doctype html>
<html lang="en" data-theme="${dark ? 'dark' : 'light'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Plan a trip</title>
<style>
  :root {
    --brand: ${color};
    --bg: ${dark ? '#0a0f16' : '#ffffff'};
    --fg: ${dark ? '#e8eef6' : '#171d26'};
    --muted: ${dark ? '#9dacbe' : '#6f7d8f'};
    --line: ${dark ? '#263141' : '#e0e5ec'};
    --surface: ${dark ? '#121922' : '#ffffff'};
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 16px;
    font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: var(--bg); color: var(--fg);
  }
  .head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
  .head img { height: 28px; width: auto; }
  .head h1 { font-size: 16px; margin: 0; font-weight: 600; }
  label { display: block; font-size: 11px; font-weight: 600;
          text-transform: uppercase; letter-spacing: .04em;
          color: var(--muted); margin-bottom: 4px; }
  .row { display: grid; gap: 10px; margin-bottom: 10px; }
  @media (min-width: 520px) { .row { grid-template-columns: 2fr 1fr 1fr; } }
  input, select {
    width: 100%; height: 40px; padding: 0 10px; font: inherit;
    border: 1px solid var(--line); border-radius: 8px;
    background: var(--surface); color: var(--fg);
  }
  button {
    height: 40px; padding: 0 18px; border: 0; border-radius: 8px;
    background: var(--brand); color: #fff; font: inherit; font-weight: 500;
    cursor: pointer;
  }
  button:disabled { opacity: .5; cursor: not-allowed; }
  .note { font-size: 11px; color: var(--muted); margin-top: 10px; }
  .out { margin-top: 14px; }
  .day { border: 1px solid var(--line); border-radius: 10px;
         padding: 10px 12px; margin-bottom: 8px; background: var(--surface); }
  .day h2 { font-size: 13px; margin: 0 0 6px; }
  .stop { display: flex; gap: 8px; font-size: 13px; padding: 3px 0; }
  .time { color: var(--muted); font-variant-numeric: tabular-nums;
          min-width: 42px; }
  .ok { color: #11845c; font-size: 11px; }
  .no { color: #b8740a; font-size: 11px; }
  .score { font-size: 13px; margin-bottom: 10px; }
  .err { color: #c0392f; font-size: 13px; }
</style>
</head>
<body>
  <div class="head">
    ${logo ? `<img src="${escapeHtml(logo)}" alt="">` : ''}
    <h1>${name}</h1>
  </div>

  <form id="f">
    <div class="row">
      <div>
        <label for="d">Where to</label>
        <input id="d" name="destination" placeholder="Kyoto" maxlength="80" required>
      </div>
      <div>
        <label for="n">Days</label>
        <input id="n" name="days" type="number" min="1" max="7" value="3">
      </div>
      <div>
        <label for="p">Pace</label>
        <select id="p" name="pace">
          <option value="relaxed">Relaxed</option>
          <option value="balanced" selected>Balanced</option>
          <option value="packed">Packed</option>
        </select>
      </div>
    </div>
    <button type="submit" id="go">Plan my trip</button>
  </form>

  <p class="note">
    Every place is checked against OpenStreetMap. Times and costs are
    estimates, never quotes. Powered by Wayline.
  </p>

  <div class="out" id="out" role="status" aria-live="polite"></div>

<script>
(function () {
  var form = document.getElementById('f');
  var out = document.getElementById('out');
  var go = document.getElementById('go');
  var ORG = ${JSON.stringify(org.slug)};

  function resize() {
    parent.postMessage(
      { type: 'wayline:height', height: document.body.scrollHeight + 32 },
      '*'
    );
  }
  new ResizeObserver(resize).observe(document.body);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
    });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    go.disabled = true;
    out.innerHTML = '<p class="note">Planning and checking each place…</p>';

    fetch('/v1/widget/' + encodeURIComponent(ORG) + '/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destination: form.destination.value,
        days: Number(form.days.value) || 3,
        pace: form.pace.value
      })
    })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.b && res.b.error || 'Could not plan that trip.');
        var t = res.b;
        var html = '<p class="score"><strong>' + t.verificationScore.verified +
          ' of ' + t.verificationScore.total + '</strong> places verified</p>';

        t.itinerary.forEach(function (day) {
          html += '<div class="day"><h2>Day ' + day.day + '</h2>';
          day.stops.forEach(function (s) {
            html += '<div class="stop"><span class="time">' + esc(s.startTime) +
              '</span><span>' + esc(s.name) +
              (s.localName ? ' <span class="time">' + esc(s.localName) + '</span>' : '') +
              ' <span class="' + (s.verification.verified ? 'ok' : 'no') + '">' +
              (s.verification.verified ? 'verified' : 'unverified') +
              '</span></span></div>';
          });
          html += '</div>';
        });

        out.innerHTML = html;
      })
      .catch(function (err) {
        out.innerHTML = '<p class="err">' + esc(err.message) + '</p>';
      })
      .finally(function () { go.disabled = false; resize(); });
  });

  resize();
})();
</script>
</body>
</html>`);
});

/**
 * POST /v1/widget/:slug/plan
 *
 * The embed's only write. Metered against the organization exactly like an
 * API call, because it costs exactly the same upstream - and because an
 * embed that was free to serve would be the obvious way to avoid paying
 * for the API.
 *
 * The request body is the widget's small form, not the full planning
 * schema: an anonymous embed must not be able to request a ten-city,
 * ten-day plan and bill it to the customer. The caps here are the
 * product decision, not a validation detail.
 */
router.post('/widget/:slug/plan', embedLimiter, async (req, res, next) => {
  const started = Date.now();
  const slug = String(req.params.slug || '').slice(0, 64);
  const org = await findOrgBySlug(slug);

  if (!org) {
    return res.status(404).json({ error: 'This planner is not available.' });
  }

  const destination = String(req.body?.destination || '').trim().slice(0, 80);
  if (destination.length < 2) {
    return res.status(400).json({ error: 'Enter somewhere to go.' });
  }

  // Hard caps, deliberately tighter than the API's.
  const days = Math.min(7, Math.max(1, Number.parseInt(req.body?.days, 10) || 3));
  const pace = ['relaxed', 'balanced', 'packed'].includes(req.body?.pace)
    ? req.body.pace
    : 'balanced';

  const { errors, value } = validatePlanRequest({
    cities: [{ name: destination, days }],
    pace,
    budget: 'medium',
    travellers: 2,
    interests: [],
  });

  if (errors.length) {
    return res.status(400).json({ error: 'Invalid request.', details: errors });
  }

  try {
    const plan = await buildPlan(value);
    const saved = await getStore().saveTrip({ orgId: org.id, trip: plan });

    record({
      orgId: org.id,
      keyId: null,
      operation: 'itinerary.create',
      ok: true,
      ms: Date.now() - started,
      environment: 'live',
      cost: costOf(plan),
    });

    return res.status(201).json(toPublicItinerary(plan, { id: saved.id }));
  } catch (error) {
    record({
      orgId: org.id,
      keyId: null,
      operation: 'itinerary.create',
      ok: false,
      ms: Date.now() - started,
      environment: 'live',
    });

    const mapped = mapPlanError(error);
    if (mapped) {
      return res.status(mapped.status).json({ error: mapped.error });
    }
    return next(error);
  }
});

export default router;
