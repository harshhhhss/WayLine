/**
 * The "deeplink" provider: a guaranteed way out to a real booking site.
 *
 * It quotes nothing and knows nothing. It returns one *handoff* entry per
 * booking site - no price, no times - so that even when every data provider
 * fails or returns nothing, the user still gets "Search on IRCTC" rather than
 * an empty screen. The registry keeps these out of the priced offer list and
 * exposes them separately as `links`.
 *
 * This is the only honest thing we can offer for a route we have no data for.
 */

import { buildDeepLinks } from './deeplinks.js';
import { SOURCE_ESTIMATE } from './types.js';

export const PROVIDER_NAME = 'deeplink';

/** Transport handoffs for the requested mode. */
export async function searchTransport(query = {}, env = process.env) {
  const { mode = 'train', from = '', to = '', date = '' } = query;

  return buildDeepLinks('transport', { from, to, date }, mode, env).map(
    (link) => ({
      id: `deeplink-${mode}-${link.provider}`,
      provider: PROVIDER_NAME,
      mode,
      operator: link.label,
      name: `Search on ${link.label}`,
      departTime: null,
      arriveTime: null,
      durationMin: null,
      priceINR: null,
      seatsLeft: null,
      class: 'Search',
      deepLink: link.url,
      source: SOURCE_ESTIMATE,
      handoff: true,
      prefilled: link.prefilled,
      affiliate: link.affiliate,
    })
  );
}

/** Hotel handoffs for the requested area. */
export async function searchHotels(query = {}, env = process.env) {
  const {
    city = '',
    checkIn = '',
    checkOut = '',
    guests = 2,
    rooms = 1,
    lat,
    lng,
  } = query;

  return buildDeepLinks(
    'hotel',
    { query: city, city, checkIn, checkOut, guests, rooms },
    null,
    env
  ).map((link) => ({
    id: `deeplink-hotel-${link.provider}`,
    provider: PROVIDER_NAME,
    name: `Search ${city || 'hotels'} on ${link.label}`,
    // Handoffs are not mappable pins; the registry routes them to `links`, but
    // normalizeHotelOffer still wants a valid coordinate, so carry the anchor.
    lat,
    lng,
    stars: null,
    pricePerNight: null,
    rating: null,
    amenities: [],
    deepLink: link.url,
    source: SOURCE_ESTIMATE,
    handoff: true,
    prefilled: link.prefilled,
    affiliate: link.affiliate,
    label: link.label,
  }));
}

export const transportProvider = {
  name: PROVIDER_NAME,
  vertical: 'transport',
  search: searchTransport,
};

export const hotelProvider = {
  name: PROVIDER_NAME,
  vertical: 'hotel',
  search: searchHotels,
};
