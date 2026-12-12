/**
 * The search form, expressed as URL parameters.
 *
 * WHY THE URL AND NOT localStorage
 * A URL can be sent to someone. "Here is the trip I am thinking about"
 * is the most common thing a person wants to do with a half-filled
 * planner, and localStorage cannot do it. It also means refresh and the
 * back button behave the way everyone already expects, for free.
 *
 * WHAT IS AND IS NOT IN THE URL
 * Only the QUESTION - where, when, how many, what you like. Never the
 * answer: an itinerary is thousands of characters and would blow past
 * what browsers and chat apps will carry. Sharing a finished trip is a
 * share link backed by the server, which is Phase C.
 *
 * Keys are short because the whole thing has to survive being pasted
 * into a message. `to` and `from` rather than `destination` and
 * `origin`, and an absent value is simply an absent key rather than an
 * empty one.
 */

export const DEFAULTS = {
  destination: '',
  origin: '',
  startDate: '',
  endDate: '',
  travellers: 2,
  budget: 'medium',
  pace: 'balanced',
  /*
   * Must be words the planner accepts - see ALLOWED_INTERESTS in
   * server/routes/trips.js. A default that the server rejects turns the
   * very first search into a 400.
   */
  interests: ['History', 'Nature'],
};

const BUDGETS = ['low', 'medium', 'high'];
const PACES = ['relaxed', 'balanced', 'packed'];

/** `YYYY-MM-DD`, or ''. Anything else is discarded rather than guessed. */
function readDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : '';
}

function readInt(value, { min, max, fallback }) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/**
 * Read the form state out of a query string.
 *
 * Every field is validated and clamped. The URL is user-editable and
 * arrives from strangers over chat apps, so it is untrusted input in
 * exactly the way a request body is - a `days=99999` in a shared link
 * must not reach the planner.
 */
export function readSearchParams(search = window.location.search) {
  const params = new URLSearchParams(search);

  const interests = (params.get('i') || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 12);

  const budget = params.get('budget');
  const pace = params.get('pace');

  return {
    destination: (params.get('to') || '').slice(0, 120),
    origin: (params.get('from') || '').slice(0, 120),
    startDate: readDate(params.get('start')),
    endDate: readDate(params.get('end')),
    travellers: readInt(params.get('adults'), { min: 1, max: 12, fallback: DEFAULTS.travellers }),
    budget: BUDGETS.includes(budget) ? budget : DEFAULTS.budget,
    pace: PACES.includes(pace) ? pace : DEFAULTS.pace,
    interests: interests.length ? interests : DEFAULTS.interests,
    /** True when the link actually carried a search, not just defaults. */
    hasSearch: Boolean(params.get('to')),
  };
}

/**
 * The query string for a form state.
 *
 * Only values that differ from the default are written, so a pristine
 * form leaves a clean URL rather than a wall of parameters that all say
 * "unchanged".
 */
export function writeSearchParams(state) {
  const params = new URLSearchParams();

  if (state.destination?.trim()) params.set('to', state.destination.trim());
  if (state.origin?.trim()) params.set('from', state.origin.trim());
  if (state.startDate) params.set('start', state.startDate);
  if (state.endDate) params.set('end', state.endDate);
  if (state.travellers && state.travellers !== DEFAULTS.travellers) {
    params.set('adults', String(state.travellers));
  }
  if (state.budget && state.budget !== DEFAULTS.budget) {
    params.set('budget', state.budget);
  }
  if (state.pace && state.pace !== DEFAULTS.pace) {
    params.set('pace', state.pace);
  }

  const interests = state.interests || [];
  const sameAsDefault =
    interests.length === DEFAULTS.interests.length &&
    interests.every((value) => DEFAULTS.interests.includes(value));
  if (interests.length && !sameAsDefault) {
    params.set('i', interests.join(','));
  }

  return params.toString();
}

/**
 * Push the form state into the address bar.
 *
 * `replaceState`, not `pushState`. Typing a destination should not add
 * an entry to the back stack for every keystroke - the back button has
 * to still mean "the page before this one".
 */
export function syncSearchParams(state) {
  if (typeof window === 'undefined') return;

  const query = writeSearchParams(state);
  const next = query
    ? `${window.location.pathname}?${query}`
    : window.location.pathname;

  if (next !== window.location.pathname + window.location.search) {
    window.history.replaceState(null, '', next);
  }
}

export default { readSearchParams, writeSearchParams, syncSearchParams, DEFAULTS };
