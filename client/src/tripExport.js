/**
 * Turning a planned trip into text.
 *
 * Used by "Copy as text" and by the print view. Kept free of React and of any
 * browser API so it can be unit-tested in Node - see
 * server/test/trip-export.test.js.
 *
 * Everything here is formatting only: no fetching, no clipboard, no DOM.
 */

import { formatDate, formatMinutes, formatMoney } from './dayColors.js';

/** Statuses the gazetteer can report, and how to say them in plain text. */
const GEO_LABEL = {
  confirmed: 'verified',
  corrected: 'verified, location corrected',
  unconfirmed: 'NOT VERIFIED',
  unchecked: 'not checked',
};

function geoNote(stop) {
  const status = stop?.geo?.status;
  if (!status) return '';
  const label = GEO_LABEL[status];
  return label ? ` [${label}]` : '';
}

/**
 * The whole trip as plain text.
 *
 * Plain text rather than markdown: this is pasted into messages, notes apps
 * and emails, where asterisks and pipes are noise.
 */
export function tripToText(trip) {
  if (!trip) return '';

  const lines = [];
  const rule = '='.repeat(60);

  lines.push(trip.destination ?? 'Trip');
  lines.push(rule);

  const header = [
    `${trip.days} day${trip.days === 1 ? '' : 's'}`,
    trip.pace ? `${trip.pace} pace` : '',
    trip.budget ? `${trip.budget} budget` : '',
    trip.travellers
      ? `${trip.travellers} traveller${trip.travellers === 1 ? '' : 's'}`
      : '',
  ].filter(Boolean);
  lines.push(header.join(' | '));

  if (trip.startDate) {
    lines.push(`Dates: ${formatDate(trip.startDate)} to ${formatDate(trip.endDate)}`);
  }
  if (trip.interests?.length) {
    lines.push(`Interests: ${trip.interests.join(', ')}`);
  }

  const geo = trip.meta?.geocoding;
  if (geo?.total) {
    lines.push(
      `Places verified: ${geo.verified}/${geo.total} ` +
        `(${geo.confirmed} confirmed, ${geo.corrected} corrected, ` +
        `${geo.unconfirmed} unconfirmed, ${geo.unchecked} not checked)`
    );
  }

  lines.push('');

  for (const day of trip.itinerary?.days ?? []) {
    const dayHeader = [
      `DAY ${day.day}`,
      day.city ? day.city : '',
      day.date ? formatDate(day.date) : '',
    ]
      .filter(Boolean)
      .join(' - ');

    lines.push(dayHeader);
    lines.push('-'.repeat(dayHeader.length));

    const stops = day.stops ?? [];
    if (!stops.length) {
      lines.push('  (nothing scheduled)');
      lines.push('');
      continue;
    }

    for (const item of stops) {
      if (item.type === 'lunch') {
        lines.push(`  ${item.startTime}-${item.endTime}  Lunch break`);
        continue;
      }

      if (item.travelFromPrevMin > 0) {
        lines.push(`           (${formatMinutes(item.travelFromPrevMin)} travel)`);
      }

      lines.push(
        `  ${item.startTime}-${item.endTime}  ${item.name}${geoNote(item)}`
      );

      const detail = [
        item.category,
        formatMinutes(item.durationMin),
        Number.isFinite(item.estCost) ? formatMoney(item.estCost) : '',
        item.servesLunch ? 'includes lunch' : '',
      ]
        .filter(Boolean)
        .join(' | ');
      if (detail) lines.push(`           ${detail}`);
    }

    lines.push(
      `  Ends ${day.endTime} | ${day.distanceKm} km | ` +
        `${formatMinutes(day.totalTravelMin)} travelling | ${formatMoney(day.totalCost)}`
    );
    lines.push('');
  }

  const unscheduled = trip.itinerary?.unscheduled ?? [];
  if (unscheduled.length) {
    lines.push('DID NOT FIT');
    lines.push('-'.repeat(11));
    for (const place of unscheduled) {
      lines.push(`  ${place.name}${geoNote(place)} (${formatMinutes(place.durationMin)})`);
      if (place.reason) lines.push(`           ${place.reason}`);
    }
    lines.push('');
  }

  lines.push(rule);
  lines.push(
    'Times and costs are estimates. Verify opening hours before you travel.'
  );

  return lines.join('\n');
}

/**
 * Itinerary stops as calendar items for the .ics endpoint.
 *
 * Returns [] when the trip has no start date, because an event without a date
 * is not a calendar entry - which is why the UI requires one.
 */
export function tripToCalendarItems(trip) {
  if (!trip?.startDate) return [];

  const items = [];

  for (const day of trip.itinerary?.days ?? []) {
    // A day with no date cannot be placed on a calendar.
    if (!day.date) continue;

    for (const item of day.stops ?? []) {
      if (item.type !== 'stop') continue;
      if (!item.startTime || !item.endTime) continue;

      const notes = [
        item.description,
        item.category ? `Category: ${item.category}` : '',
        Number.isFinite(item.estCost)
          ? `Estimated cost: ${formatMoney(item.estCost)}`
          : '',
        item.geo?.status === 'unconfirmed'
          ? 'This place could not be verified against OpenStreetMap - check it exists before you go.'
          : '',
        item.geo?.status === 'corrected'
          ? `Location corrected by ${item.geo.movedKm} km during planning.`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      items.push({
        id: `day${day.day}-${item.order}`,
        kind: 'activity',
        status: 'booked',
        title: item.name,
        // Naive local timestamps: "YYYY-MM-DDTHH:MM".
        start: `${day.date}T${item.startTime}`,
        end: `${day.date}T${item.endTime}`,
        location: [item.name, day.city].filter(Boolean).join(', '),
        notes,
      });
    }
  }

  return items;
}

/** A filename-safe slug for a downloaded file. */
export function tripSlug(trip) {
  const name = String(trip?.destination ?? 'trip')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return name || 'trip';
}

export default { tripToText, tripToCalendarItems, tripSlug };
