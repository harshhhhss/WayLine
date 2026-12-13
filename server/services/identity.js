/**
 * How Wayline identifies itself to the free services it depends on.
 *
 * Nominatim's and Overpass's usage policies both require a caller to identify
 * itself with a genuine contact, so that they can reach a human before they
 * block an IP. One definition, used by every outbound request.
 *
 * WHY THE CONTACT COMES FROM THE ENVIRONMENT
 * A personal email address hard-coded into a public repository is a spam
 * magnet, and whoever deploys a fork is the right person to be contacted about
 * their traffic - not the original author. So `WAYLINE_CONTACT` carries it.
 *
 * WHY IT IS FATAL IN PRODUCTION
 * In development an unset contact is a warning: the traffic is a handful of
 * requests from one laptop and the project URL is still a route to a human.
 * A deployed instance is different. It makes sustained automated requests to
 * donated infrastructure, and the policies that permit that ask for a contact
 * in exchange. Starting anyway would be taking the donation while declining
 * the one condition attached to it, so `requireContact()` refuses instead.
 */

export const PRODUCT = 'Wayline';
export const VERSION = '1.0';
export const PROJECT_URL = 'https://github.com/harshhhhss/WayLine';

/**
 * The User-Agent for every outbound request.
 *
 * @param {object} [env]
 * @returns {string} e.g. "Wayline/1.0 (contact: you@example.com)"
 */
export function userAgent(env = process.env) {
  const contact =
    typeof env.WAYLINE_CONTACT === 'string' ? env.WAYLINE_CONTACT.trim() : '';

  return contact
    ? `${PRODUCT}/${VERSION} (contact: ${contact})`
    : `${PRODUCT}/${VERSION} (+${PROJECT_URL})`;
}

/** True when a real contact is configured, for the startup check. */
export function hasContact(env = process.env) {
  return Boolean(
    typeof env.WAYLINE_CONTACT === 'string' && env.WAYLINE_CONTACT.trim()
  );
}

/**
 * The startup verdict on the contact.
 *
 * Returns a `{ fatal, message }` pair rather than throwing or logging, so the
 * caller decides what to do with it and so this stays testable without
 * capturing output.
 *
 * @param {object} [env]
 * @returns {{fatal: boolean, message: string} | null} null when all is well
 */
export function requireContact(env = process.env) {
  if (hasContact(env)) return null;

  const fatal = env.NODE_ENV === 'production';

  return {
    fatal,
    message:
      `WAYLINE_CONTACT is not set, so outbound requests identify as ` +
      `"${userAgent(env)}". Nominatim, Overpass and Wikimedia ask for a ` +
      `contact address so they can reach a human before blocking traffic.` +
      (fatal
        ? ` A deployed instance makes sustained automated requests to donated ` +
          `infrastructure, and a contact is the condition those services ` +
          `attach to that. Set WAYLINE_CONTACT to an address you read.`
        : ` Set WAYLINE_CONTACT before deploying.`),
  };
}

export default {
  userAgent,
  hasContact,
  requireContact,
  PRODUCT,
  VERSION,
  PROJECT_URL,
};
