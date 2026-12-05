/**
 * iCalendar (.ics) export for the bookings checklist.
 *
 * Hand-rolled on purpose: RFC 5545 is small enough for the two event types we
 * emit, and a dependency for ~80 lines of string building is not worth the
 * supply-chain surface.
 *
 * The fiddly parts, all handled below:
 *   - CRLF line endings. Some calendar clients reject LF-only files outright.
 *   - Line folding at 75 octets, continued with a single leading space.
 *   - Escaping of backslash, semicolon, comma and newline in text values.
 *   - Floating local times (no Z, no TZID). A departure at 06:15 means 06:15
 *     where the traveller is standing, which is exactly what a floating time
 *     means in RFC 5545. Converting to UTC here would be a bug.
 *
 * Pure functions, no I/O - safe to unit test.
 */

import { isTimestamp } from './providers/time.js';

const CRLF = '\r\n';
const PRODID = '-//Wayline//Trip planner//EN';

/** RFC 5545 section 3.3.11 text escaping. */
export function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/**
 * Fold a content line to 75 octets, continuing with a leading space.
 * Folding counts octets, not characters, so a multi-byte character must never
 * be split across the boundary.
 */
export function foldLine(line) {
  const text = String(line ?? '');
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= 75) return text;

  const out = [];
  let current = '';
  let currentBytes = 0;
  // Continuation lines carry a leading space, so they hold one octet less.
  let limit = 75;

  for (const char of text) {
    const charBytes = encoder.encode(char).length;
    if (currentBytes + charBytes > limit) {
      out.push(current);
      current = char;
      currentBytes = charBytes;
      limit = 74;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }
  if (current) out.push(current);

  return out.join(`${CRLF} `);
}

/** "YYYY-MM-DDTHH:MM" -> "YYYYMMDDTHHMMSS" (floating local time). */
export function toIcsDateTime(timestamp) {
  if (!isTimestamp(timestamp)) return null;
  return `${timestamp.slice(0, 10).replace(/-/g, '')}T${timestamp
    .slice(11, 16)
    .replace(':', '')}00`;
}

/** "YYYY-MM-DD" -> "YYYYMMDD" (all-day value). */
export function toIcsDate(date) {
  if (typeof date !== 'string') return null;
  const match = date.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[1]}${match[2]}${match[3]}` : null;
}

/** A stamp for DTSTAMP, which must be UTC. */
function nowStamp(now = new Date()) {
  return `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
}

/**
 * Build one VEVENT.
 *
 * @param {object} event
 * @param {string} event.uid
 * @param {string} event.summary
 * @param {string} [event.description]
 * @param {string} [event.location]
 * @param {string} [event.start]     "YYYY-MM-DDTHH:MM" for a timed event
 * @param {string} [event.end]
 * @param {string} [event.date]      "YYYY-MM-DD" for an all-day event
 * @param {string} [event.url]
 * @returns {string[]} content lines, unfolded
 */
export function buildEvent(event, now = new Date()) {
  const lines = ['BEGIN:VEVENT', `UID:${escapeText(event.uid)}`, `DTSTAMP:${nowStamp(now)}`];

  const start = toIcsDateTime(event.start);
  const end = toIcsDateTime(event.end);

  if (start) {
    lines.push(`DTSTART:${start}`);
    // No end given: default to a one-hour block rather than emitting an
    // instantaneous event, which several clients render as a zero-width sliver.
    lines.push(`DTEND:${end ?? addHour(start)}`);
  } else {
    const date = toIcsDate(event.date);
    if (!date) return []; // No usable time at all: not a calendar event.
    lines.push(`DTSTART;VALUE=DATE:${date}`);
  }

  lines.push(`SUMMARY:${escapeText(event.summary)}`);
  if (event.description) {
    lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  }
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  // URL is a URI value, so it is not text-escaped - but it must not be able to
  // break out of its line either.
  if (event.url) lines.push(`URL:${String(event.url).replace(/[\r\n]/g, '')}`);
  lines.push('END:VEVENT');

  return lines;
}

/** "YYYYMMDDTHHMMSS" + 1h, without touching Date and its timezones. */
function addHour(stamp) {
  const hour = Number(stamp.slice(9, 11));
  const next = (hour + 1) % 24;
  // Rolling past midnight would need the date too; an event starting at 23:xx
  // simply ends at 23:59 rather than silently landing on the wrong day.
  if (hour === 23) return `${stamp.slice(0, 9)}235900`;
  return `${stamp.slice(0, 9)}${String(next).padStart(2, '0')}${stamp.slice(11)}`;
}

/**
 * Build a complete .ics calendar.
 *
 * @param {Array<object>} events  see buildEvent
 * @param {object} [options] {name}
 * @returns {string} the file contents, CRLF-terminated
 */
export function buildCalendar(events, { name = 'Trip bookings' } = {}, now = new Date()) {
  const body = (Array.isArray(events) ? events : []).flatMap((event) =>
    buildEvent(event, now)
  );

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${PRODID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(name)}`,
    ...body,
    'END:VCALENDAR',
  ];

  return `${lines.map(foldLine).join(CRLF)}${CRLF}`;
}

/* ------------------------------------------------------------------ *
 * Turning checklist items into events
 * ------------------------------------------------------------------ */

/**
 * Departures and check-ins from a booking checklist.
 *
 * @param {Array<object>} items  checklist items
 * @param {object} [context] {tripName}
 * @returns {Array<object>} events for buildCalendar
 */
export function bookingsToEvents(items, { tripName = 'Trip' } = {}) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item && item.status !== 'skipped')
    .map((item) => {
      const confirmation = item.confirmation
        ? `Confirmation: ${item.confirmation}`
        : 'No confirmation number recorded yet.';

      const description = [
        item.status === 'booked' ? 'Booked.' : 'NOT BOOKED YET.',
        confirmation,
        item.notes || '',
        item.priceINR ? `Approx ${item.priceINR} INR.` : '',
        'Times are estimates unless confirmed with the provider.',
      ]
        .filter(Boolean)
        .join('\n');

      if (item.kind === 'stay') {
        return {
          uid: `stay-${item.id}@wayline`,
          summary: `Check in: ${item.title}`,
          description,
          location: item.location || '',
          date: item.date,
          url: item.deepLink || '',
        };
      }

      return {
        uid: `transport-${item.id}@wayline`,
        summary: `${item.title} (${tripName})`,
        description,
        location: item.location || '',
        start: item.start,
        end: item.end,
        url: item.deepLink || '',
      };
    })
    .filter((event) => event.start || event.date);
}

/**
 * Itinerary stops as calendar events.
 *
 * Separate from bookingsToEvents because the wording differs: a sightseeing
 * stop is not "booked" or "to book", so reusing the checklist text would put
 * "NOT BOOKED YET" on every museum visit.
 *
 * @param {Array<object>} items  from client tripExport.tripToCalendarItems
 * @param {object} [context] {tripName}
 */
export function itineraryToEvents(items, { tripName = 'Trip' } = {}) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item && item.start && item.end)
    .map((item) => ({
      uid: `itinerary-${item.id}@wayline`,
      summary: item.title,
      description: [item.notes, `Part of: ${tripName}`]
        .filter(Boolean)
        .join('\n'),
      location: item.location || '',
      start: item.start,
      end: item.end,
    }));
}

export default {
  buildCalendar,
  buildEvent,
  bookingsToEvents,
  itineraryToEvents,
  escapeText,
};
