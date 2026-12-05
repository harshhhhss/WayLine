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
 * their traffic - not the original author. So `WAYLINE_CONTACT` carries it, and
 * when it is unset we fall back to the project URL, which is still a route to a
 * human. The server warns once at startup when it is missing.
 */

export const PRODUCT = 'Wayline';
export const VERSION = '1.0';
export const PROJECT_URL = 'https://github.com/harshsingh/wayline';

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

/** True when a real contact is configured, for the startup warning. */
export function hasContact(env = process.env) {
  return Boolean(
    typeof env.WAYLINE_CONTACT === 'string' && env.WAYLINE_CONTACT.trim()
  );
}

export default { userAgent, hasContact, PRODUCT, VERSION };
