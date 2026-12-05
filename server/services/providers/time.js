/**
 * Naive local-time helpers for transport offers.
 *
 * Every timestamp in this codebase is a *naive local* string in the form
 * "YYYY-MM-DDTHH:MM" - no timezone offset, no DST, no Date parsing of local
 * strings. A train that leaves Delhi at 06:15 leaves at 06:15 whatever the
 * server's TZ happens to be, and that is the only behaviour we want.
 *
 * Arithmetic goes through Date.UTC, which is timezone-free, so these functions
 * give the same answer on every machine. No I/O - safe to unit test.
 */

const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{1,2}):(\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_RE = /^(\d{1,2}):(\d{2})$/;

/** @returns {boolean} true for a well-formed "YYYY-MM-DD" date. */
export function isDateString(value) {
  if (typeof value !== 'string') return false;
  const m = value.trim().match(DATE_RE);
  if (!m) return false;
  const [, y, mo, d] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  // Reject 31 February and friends by round-tripping through Date.UTC.
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === mo - 1 &&
    probe.getUTCDate() === d
  );
}

/** @returns {boolean} true for a well-formed "YYYY-MM-DDTHH:MM" timestamp. */
export function isTimestamp(value) {
  if (typeof value !== 'string') return false;
  const m = value.trim().match(TS_RE);
  if (!m) return false;
  const [, , , , hh, mm] = m.map(Number);
  if (hh > 23 || mm > 59) return false;
  return isDateString(value.trim().slice(0, 10));
}

/** Minutes since the Unix epoch for a naive timestamp, or null. */
export function toEpochMin(ts) {
  if (!isTimestamp(ts)) return null;
  const [, y, mo, d, hh, mm] = ts.trim().match(TS_RE).map(Number);
  return Date.UTC(y, mo - 1, d, hh, mm) / 60_000;
}

/** Naive timestamp for a minutes-since-epoch value. */
export function fromEpochMin(minutes) {
  if (!Number.isFinite(minutes)) return null;
  const date = new Date(Math.round(minutes) * 60_000);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-` +
    `${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:` +
    `${pad(date.getUTCMinutes())}`
  );
}

/** Add (or subtract) whole minutes, returning a naive timestamp. */
export function addMinutes(ts, minutes) {
  const base = toEpochMin(ts);
  if (base === null || !Number.isFinite(minutes)) return null;
  return fromEpochMin(base + minutes);
}

/** Whole minutes from `a` to `b`, or null if either is unparseable. */
export function minutesBetween(a, b) {
  const from = toEpochMin(a);
  const to = toEpochMin(b);
  if (from === null || to === null) return null;
  return to - from;
}

/**
 * Combine a "YYYY-MM-DD" date and an "HH:MM" clock into a naive timestamp.
 * Minutes past 24:00 roll into the following day, which is how an overnight
 * train's arrival is expressed.
 */
export function combineDateTime(date, clock) {
  if (!isDateString(date)) return null;
  if (typeof clock !== 'string') return null;
  const m = clock.trim().match(CLOCK_RE);
  if (!m) return null;
  const hours = Number(m[1]);
  const mins = Number(m[2]);
  if (mins > 59 || hours < 0) return null;
  return addMinutes(`${date.trim()}T00:00`, hours * 60 + mins);
}

/** "YYYY-MM-DDTHH:MM" -> "HH:MM". Returns '' when unparseable. */
export function clockOf(ts) {
  return isTimestamp(ts) ? ts.trim().slice(11, 16).padStart(5, '0') : '';
}

/** "YYYY-MM-DDTHH:MM" -> "YYYY-MM-DD". Returns '' when unparseable. */
export function dateOf(ts) {
  return isTimestamp(ts) ? ts.trim().slice(0, 10) : '';
}

/** Add whole days to a "YYYY-MM-DD" date. */
export function addDays(date, days) {
  if (!isDateString(date) || !Number.isFinite(days)) return null;
  const ts = addMinutes(`${date.trim()}T00:00`, Math.round(days) * 1440);
  return ts ? ts.slice(0, 10) : null;
}

/** Whole days from date `a` to date `b`, or null. */
export function daysBetween(a, b) {
  if (!isDateString(a) || !isDateString(b)) return null;
  return minutesBetween(`${a.trim()}T00:00`, `${b.trim()}T00:00`) / 1440;
}

/** Today in "YYYY-MM-DD", in the server's local calendar. */
export function todayISO(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
