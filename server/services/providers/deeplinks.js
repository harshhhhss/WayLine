/**
 * Every outbound provider URL in the app, in one file.
 *
 * WHY ONE FILE: these are public search-page URL formats owned by other
 * companies. They change without notice. When "Book on Goibibo" starts landing
 * on the wrong page, the fix is a one-line edit here and nowhere else.
 *
 * WHAT THIS IS NOT: this is not an API and not a booking integration. We build
 * a URL that opens the provider's own search page with the dates and route
 * filled in where their public format allows it. The user books on their site,
 * under their terms, with their payment flow. We never scrape these pages and
 * never collect payment.
 *
 * Where a provider's search page cannot be pre-filled from a plain URL - IRCTC
 * is an Angular app that builds its journey state client-side, and flight
 * searches need IATA codes we do not have - we deliberately fall back to the
 * provider's landing page rather than invent a format that silently 404s.
 *
 * Every interpolated value is URL-encoded. No I/O - safe to unit test.
 */

import { isDateString } from './time.js';

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/* ------------------------------------------------------------------ *
 * Date formats the various providers expect
 * ------------------------------------------------------------------ */

/** "2026-12-20" -> "2026-12-20" (Booking.com, Agoda). */
export function fmtIso(date) {
  return isDateString(date) ? date.trim() : '';
}

/** "2026-12-20" -> "20261220" (Goibibo). */
export function fmtCompact(date) {
  return isDateString(date) ? date.trim().replace(/-/g, '') : '';
}

/** "2026-12-20" -> "20-Dec-2026" (redBus). */
export function fmtDayMonYear(date) {
  if (!isDateString(date)) return '';
  const [y, m, d] = date.trim().split('-').map(Number);
  return `${String(d).padStart(2, '0')}-${MONTHS[m - 1]}-${y}`;
}

/** "2026-12-20" -> "20/12/2026" (MakeMyTrip flights). */
export function fmtSlashed(date) {
  if (!isDateString(date)) return '';
  const [y, m, d] = date.trim().split('-').map(Number);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

/* ------------------------------------------------------------------ *
 * Template interpolation
 * ------------------------------------------------------------------ */

/**
 * Replace every {token} in `template` with the URL-encoded value from
 * `params`. Returns null when any token has no usable value, so the caller can
 * fall back to the provider's landing page instead of emitting a broken URL.
 */
export function interpolate(template, params = {}) {
  if (typeof template !== 'string' || !template) return null;

  let missing = false;
  const url = template.replace(/\{(\w+)\}/g, (_match, key) => {
    const value = params[key];
    if (value === undefined || value === null || value === '') {
      missing = true;
      return '';
    }
    return encodeURIComponent(String(value));
  });

  return missing ? null : url;
}

/** Append `key=value` to a URL, encoding the value and respecting any query. */
export function appendParam(url, key, value) {
  if (typeof url !== 'string' || !url) return url;
  if (value === undefined || value === null || value === '') return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}${encodeURIComponent(key)}=${encodeURIComponent(
    String(value)
  )}`;
}

/* ------------------------------------------------------------------ *
 * The templates
 * ------------------------------------------------------------------ */

/**
 * `vertical`  which search this link belongs to.
 * `template`  the pre-filled search URL; null when the provider has no usable
 *             public format and we must use `home`.
 * `home`      the always-valid fallback landing page.
 * `affiliate` { env, param } - when that env var is set its value is appended
 *             as that query parameter, and the UI shows a commission notice.
 */
export const PROVIDER_LINKS = {
  /* ---------------------------- hotels ---------------------------- */
  booking: {
    label: 'Booking.com',
    vertical: 'hotel',
    home: 'https://www.booking.com/',
    template:
      'https://www.booking.com/searchresults.html?ss={q}&checkin={checkIn}&checkout={checkOut}&group_adults={guests}&no_rooms={rooms}',
    affiliate: { env: 'AFFILIATE_BOOKING_AID', param: 'aid' },
    params: (ctx) => ({
      q: ctx.query || ctx.city,
      checkIn: fmtIso(ctx.checkIn),
      checkOut: fmtIso(ctx.checkOut),
      guests: ctx.guests,
      rooms: ctx.rooms,
    }),
  },

  makemytrip: {
    label: 'MakeMyTrip',
    vertical: 'hotel',
    home: 'https://www.makemytrip.com/hotels/',
    // MMT's listing page keys off an internal locusId; searchText is the only
    // public handle, so this may land on a search page rather than results.
    template:
      'https://www.makemytrip.com/hotels/hotel-listing/?checkin={checkIn}&checkout={checkOut}&searchText={q}&roomStayQualifier={rooms}e0e&country=IN',
    affiliate: { env: 'AFFILIATE_MMT_ID', param: 'affiliateCode' },
    params: (ctx) => ({
      q: ctx.query || ctx.city,
      checkIn: fmtCompact(ctx.checkIn),
      checkOut: fmtCompact(ctx.checkOut),
      rooms: ctx.rooms,
    }),
  },

  goibibo: {
    label: 'Goibibo',
    vertical: 'hotel',
    home: 'https://www.goibibo.com/hotels/',
    template:
      'https://www.goibibo.com/hotels/find-hotels/?searchText={q}&checkin={checkIn}&checkout={checkOut}&roomString={rooms}-{guests}-0_',
    affiliate: { env: 'AFFILIATE_GOIBIBO_ID', param: 'affiliateCode' },
    params: (ctx) => ({
      q: ctx.query || ctx.city,
      checkIn: fmtCompact(ctx.checkIn),
      checkOut: fmtCompact(ctx.checkOut),
      rooms: ctx.rooms,
      guests: ctx.guests,
    }),
  },

  agoda: {
    label: 'Agoda',
    vertical: 'hotel',
    home: 'https://www.agoda.com/',
    // VERIFIED 2026-12-01: Agoda's /search needs an internal numeric city id.
    // Every text form we tried - ?q=, ?city=&q=, /Place/Search?query= - either
    // 302s straight to the landing page or 404s, so a text pre-fill is not
    // possible. Landing page until we have a partner feed with city ids.
    template: null,
    affiliate: { env: 'AFFILIATE_AGODA_CID', param: 'cid' },
    params: () => ({}),
  },

  /* ---------------------------- trains ---------------------------- */
  irctc: {
    label: 'IRCTC',
    vertical: 'transport',
    modes: ['train'],
    home: 'https://www.irctc.co.in/nget/train-search',
    // IRCTC's booking engine holds the journey in client-side Angular state;
    // there is no public query-string format that pre-fills it. Landing page
    // it is - better an honest link than a URL that drops the user nowhere.
    template: null,
    affiliate: null,
    params: () => ({}),
  },

  /* ----------------------------- buses ---------------------------- */
  redbus: {
    label: 'redBus',
    vertical: 'transport',
    modes: ['bus'],
    home: 'https://www.redbus.in/',
    template:
      'https://www.redbus.in/search?fromCityName={from}&toCityName={to}&onward={date}',
    affiliate: { env: 'AFFILIATE_REDBUS_ID', param: 'utm_source' },
    params: (ctx) => ({
      from: ctx.from,
      to: ctx.to,
      date: fmtDayMonYear(ctx.date),
    }),
  },

  /* ---------------------------- flights --------------------------- */
  mmtflights: {
    label: 'MakeMyTrip Flights',
    vertical: 'transport',
    modes: ['flight'],
    home: 'https://www.makemytrip.com/flights/',
    // A pre-filled MMT flight search needs IATA airport codes. We only have
    // city names, so we do not guess - the landing page is the honest answer.
    template: null,
    affiliate: { env: 'AFFILIATE_MMT_ID', param: 'affiliateCode' },
    params: () => ({}),
  },
};

/** Provider keys that serve a vertical, optionally filtered by travel mode. */
export function linksFor(vertical, mode = null) {
  return Object.entries(PROVIDER_LINKS)
    .filter(([, cfg]) => cfg.vertical === vertical)
    .filter(([, cfg]) => !mode || !cfg.modes || cfg.modes.includes(mode))
    .map(([key]) => key);
}

/** The configured affiliate id for a provider key, or ''. */
export function affiliateId(key, env = process.env) {
  const cfg = PROVIDER_LINKS[key];
  if (!cfg?.affiliate?.env) return '';
  const value = env[cfg.affiliate.env];
  return typeof value === 'string' ? value.trim() : '';
}

/** True when any provider has an affiliate id set - drives the UI notice. */
export function hasAffiliate(env = process.env) {
  return Object.keys(PROVIDER_LINKS).some((key) => affiliateId(key, env));
}

/**
 * Build one "Book on ..." link.
 *
 * @param {string} key   a PROVIDER_LINKS key
 * @param {object} ctx   { query|city, checkIn, checkOut, guests, rooms,
 *                         from, to, date }
 * @returns {{provider: string, label: string, url: string,
 *            prefilled: boolean, affiliate: boolean}|null}
 */
export function buildDeepLink(key, ctx = {}, env = process.env) {
  const cfg = PROVIDER_LINKS[key];
  if (!cfg) return null;

  const params = typeof cfg.params === 'function' ? cfg.params(ctx) : {};
  const prefilled = cfg.template ? interpolate(cfg.template, params) : null;

  let url = prefilled || cfg.home;

  const aid = affiliateId(key, env);
  if (aid && cfg.affiliate?.param) {
    url = appendParam(url, cfg.affiliate.param, aid);
  }

  return {
    provider: key,
    label: cfg.label,
    url,
    prefilled: Boolean(prefilled),
    affiliate: Boolean(aid),
  };
}

/** Build every link for a vertical/mode in one call. */
export function buildDeepLinks(vertical, ctx = {}, mode = null, env = process.env) {
  return linksFor(vertical, mode)
    .map((key) => buildDeepLink(key, ctx, env))
    .filter(Boolean);
}

export default { PROVIDER_LINKS, buildDeepLink, buildDeepLinks, linksFor };
