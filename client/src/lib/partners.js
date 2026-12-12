/**
 * Outbound links to partner booking sites.
 *
 * WHAT THIS IS, AND WHAT IT DELIBERATELY IS NOT
 *
 * It is a table of public SEARCH URL templates. Wayline fills in the city
 * and the dates the traveller has already entered and opens the partner's
 * own site in a new tab. That is a hand-off, exactly like a link in a
 * blog post.
 *
 * It is NOT scraping, and nothing here fetches, parses or stores anything
 * from those sites. Wayline has no licensed fare data, so it shows NO
 * PRICES for any of these - a number on this page would be invented, and
 * inventing numbers is the one thing this product exists to argue
 * against. If a licensed API is contracted later, prices come from that
 * API and from nowhere else.
 *
 * Every link gets `rel="noopener noreferrer"` and a visible "Opens
 * partner site" note. Both are enforced by the components that render
 * them rather than left to each call site.
 *
 * Operators and templates change. When one breaks, fix it here - this is
 * the only place any of them appear.
 */

/** The intent tabs on the search widget, in the canvas's order. */
export const PARTNER_TABS = [
  { id: 'trip', label: 'Trip planner' },
  { id: 'hotels', label: 'Hotels' },
  { id: 'trains', label: 'Trains' },
  { id: 'buses', label: 'Buses' },
  { id: 'cabs', label: 'Cabs' },
];

/** `YYYY-MM-DD` → the shape a given partner wants. */
function formatDate(iso, shape) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return '';

  switch (shape) {
    case 'dmy-slash':
      return `${d}/${m}/${y}`;
    case 'ymd':
      return `${y}${m}${d}`;
    case 'dmy':
      return `${d}-${m}-${y}`;
    default:
      return iso;
  }
}

const enc = encodeURIComponent;

/**
 * Where each tab sends you.
 *
 * Each builder gets the trip context and returns a full URL. They return
 * the operator's generic search page when a field is missing rather than
 * a broken query string - a link that lands somewhere useful beats one
 * that lands on an error.
 */
const PARTNERS = {
  hotels: {
    operator: 'Booking.com',
    build: ({ destination, startDate, endDate, travellers }) => {
      if (!destination) return 'https://www.booking.com/';
      const params = new URLSearchParams({ ss: destination });
      if (startDate) params.set('checkin', startDate);
      if (endDate) params.set('checkout', endDate);
      if (travellers) params.set('group_adults', String(travellers));
      return `https://www.booking.com/searchresults.html?${params}`;
    },
  },

  trains: {
    operator: 'Trainline',
    /*
     * Trainline rather than IRCTC. IRCTC has no documented public search
     * URL and its terms are restrictive; Trainline exposes a plain
     * search page and covers the routes most travellers using this will
     * actually take.
     */
    build: ({ origin, destination, startDate }) => {
      if (!destination) return 'https://www.thetrainline.com/';
      const params = new URLSearchParams();
      if (origin) params.set('origin', origin);
      params.set('destination', destination);
      if (startDate) params.set('outwardDate', `${startDate}T08:00:00`);
      return `https://www.thetrainline.com/book/results?${params}`;
    },
  },

  buses: {
    operator: 'redBus',
    build: ({ origin, destination, startDate }) => {
      if (!origin || !destination) return 'https://www.redbus.in/';
      return (
        'https://www.redbus.in/search' +
        `?fromCityName=${enc(origin)}&toCityName=${enc(destination)}` +
        (startDate ? `&onward=${enc(formatDate(startDate, 'dmy-slash'))}` : '')
      );
    },
  },

  cabs: {
    operator: 'Google Maps',
    /*
     * Deliberately a maps directions link, not a ride-hailing deep link.
     * Uber and Ola deep links need a product id and a signed partner
     * reference to do anything useful, and a bare one just opens an app
     * store page. Directions always work, on every device.
     */
    build: ({ origin, destination }) => {
      if (!destination) return 'https://www.google.com/maps';
      const params = new URLSearchParams({
        api: '1',
        destination,
      });
      if (origin) params.set('origin', origin);
      params.set('travelmode', 'driving');
      return `https://www.google.com/maps/dir/?${params}`;
    },
  },
};

/** The operator behind a tab, for the "Opens <operator>" label. */
export function partnerOperator(tabId) {
  return PARTNERS[tabId]?.operator || null;
}

/**
 * A partner URL for one tab, built from the trip context.
 *
 * Returns null for the `trip` tab, which stays inside Wayline.
 */
export function partnerUrl(tabId, context = {}) {
  const partner = PARTNERS[tabId];
  if (!partner) return null;

  const safe = {
    destination: String(context.destination || '').trim(),
    origin: String(context.origin || '').trim(),
    startDate: context.startDate || '',
    endDate: context.endDate || '',
    travellers: Number(context.travellers) || 1,
  };

  try {
    return partner.build(safe);
  } catch {
    // A template that throws must not take the page down with it.
    return null;
  }
}

/** Every partner link for a trip, for the trip page's hand-off panel. */
export function partnerLinks(context = {}) {
  return PARTNER_TABS.filter((tab) => tab.id !== 'trip').map((tab) => ({
    id: tab.id,
    label: tab.label,
    operator: partnerOperator(tab.id),
    href: partnerUrl(tab.id, context),
  }));
}

export default { partnerUrl, partnerLinks, partnerOperator, PARTNER_TABS };
