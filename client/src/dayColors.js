/**
 * One distinct colour per day, reused by the tabs, the timeline accent and the
 * map markers so a day reads the same everywhere - plus the shared formatters.
 *
 * Money is INR throughout the app. There is exactly one currency, so there is
 * no conversion anywhere and no chance of adding rupees to dollars.
 */
export const DAY_COLORS = [
  '#2563eb', // blue
  '#db2777', // pink
  '#059669', // emerald
  '#d97706', // amber
  '#7c3aed', // violet
  '#0891b2', // cyan
  '#dc2626', // red
  '#4d7c0f', // olive
  '#c026d3', // fuchsia
  '#475569', // slate
];

export function dayColor(dayNumber) {
  return DAY_COLORS[(dayNumber - 1) % DAY_COLORS.length];
}

export function formatMinutes(total) {
  const minutes = Math.max(0, Math.round(total || 0));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  if (!m) return `${h} h`;
  return `${h} h ${m} min`;
}

/** Indian digit grouping: 1,25,000 rather than 125,000. */
const RUPEES = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

export function formatMoney(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '—';
  return RUPEES.format(Math.round(n));
}

/** For a price we genuinely do not know. Never render this as zero. */
export function formatMoneyOrUnknown(amount) {
  return Number.isFinite(Number(amount)) ? formatMoney(amount) : 'Price unknown';
}

/**
 * The local-language name worth showing beside the English one.
 *
 * Returns '' when there is nothing useful to add: no local name, or one that
 * only differs from the English name by case or surrounding space. Showing
 * "Nishiki Market (Nishiki Market)" would be noise.
 *
 * Pure, so it is unit-tested in server/test/local-name-ui.test.js.
 */
export function localNameToShow(place) {
  const local = String(place?.localName ?? '').trim();
  if (!local) return '';

  const english = String(place?.name ?? '').trim();
  if (local.toLowerCase() === english.toLowerCase()) return '';

  return local;
}

/* ------------------------------------------------------------------ *
 * Dates and times
 *
 * Timestamps from the API are naive local strings ("YYYY-MM-DDTHH:MM"), with
 * no timezone. They are sliced, never passed to `new Date()`, because parsing
 * them as local time and reformatting is exactly how an 06:15 train becomes an
 * 11:45 train for a user in another timezone.
 * ------------------------------------------------------------------ */

/** "2026-12-20T06:15" -> "06:15" */
export function formatClock(timestamp) {
  if (typeof timestamp !== 'string' || timestamp.length < 16) return '';
  return timestamp.slice(11, 16);
}

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-12-20" -> "Sun 20 Dec". Weekday is computed via UTC, so it cannot drift. */
export function formatDate(date, { weekday = true } = {}) {
  if (typeof date !== 'string') return '';
  const match = date.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const [, y, m, d] = match.map(Number);
  const label = `${d} ${MONTHS[m - 1]}`;
  if (!weekday) return label;
  const day = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${day} ${label}`;
}

/** True when two timestamps fall on different calendar days. */
export function isNextDay(from, to) {
  if (typeof from !== 'string' || typeof to !== 'string') return false;
  return from.slice(0, 10) !== to.slice(0, 10);
}

/** Today as "YYYY-MM-DD", in the browser's own calendar. */
export function todayISO() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Add whole days to a "YYYY-MM-DD" string without touching local time. */
export function addDays(date, days) {
  if (typeof date !== 'string') return '';
  const match = date.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const [, y, m, d] = match.map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  const pad = (n) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate()
  )}`;
}
