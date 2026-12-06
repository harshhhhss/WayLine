/**
 * Photographs, from Wikimedia Commons and nowhere else.
 *
 * WHY THIS FILE EXISTS AT ALL
 * A travel product needs photographs, and the obvious ways to get them are
 * all unacceptable here: scraping a booking site, hotlinking somebody's
 * server, or pulling from an image API whose terms we have not read. Commons
 * is the one source that is free, official, has an API, and ships the author
 * and licence as data rather than as small print.
 *
 * WHY A LICENCE ALLOW-LIST
 * Being on Wikipedia does not make an image reusable. Some files are uploaded
 * under fair-use or non-commercial terms, and a few carry no licence data at
 * all. Those are useless to us, because we cannot honour terms we cannot
 * read. So this module refuses anything it does not positively recognise as
 * free - see REUSABLE below. The failure mode is "no photograph", which the
 * UI already handles with a colour block, and that is a much better outcome
 * than quietly publishing a file we have no right to.
 *
 * WHY TWO REQUESTS
 * Wikipedia knows which image represents an article; Commons knows who took
 * it and under what terms. Neither knows the other. So: ask Wikipedia for the
 * article's lead image, then ask Commons about that file. There is no single
 * endpoint that returns both.
 */

import { userAgent } from './identity.js';

const WIKIPEDIA_API = 'https://en.wikipedia.org/w/api.php';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';

/**
 * Widths we will ask Commons to render.
 *
 * This list is not cosmetic, and getting it wrong is expensive. Commons does
 * not render an arbitrary width: it snaps UP to the next standard bucket and
 * serves that file, while still reporting back the width you asked for. So
 * the reported size tells you nothing about what the browser downloads.
 *
 * Probed against one Kyoto photograph - asked width, then the file actually
 * served:
 *
 *    240 ->  250px   22 KB
 *    320 ->  330px   35 KB
 *    400 ->  500px   73 KB
 *    560 ->  960px  251 KB
 *    800 ->  960px  251 KB
 *   1024 -> 1280px  437 KB
 *   2000 -> 3840px 3511 KB
 *
 * Note how 400 and 560 differ by 3.4x in bytes for a 40% width difference,
 * and how an innocent-looking request for 2000px ships three and a half
 * megabytes. These five values ARE the buckets, so asking for exactly one of
 * them is the only way to get the file you expect.
 */
export const WIDTHS = [250, 330, 500, 960, 1280];
const DEFAULT_WIDTH = 1280;

/** The largest bucket not exceeding `want`. */
export function snapWidth(want) {
  const n = Number(want);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_WIDTH;
  let chosen = WIDTHS[0];
  for (const w of WIDTHS) {
    if (w <= n) chosen = w;
  }
  return chosen;
}

/**
 * Licences we will publish under.
 *
 * Matched against Commons' `LicenseShortName`, lowercased. The list is
 * deliberately an allow-list of prefixes rather than a block-list of the bad
 * ones: a new non-free licence tag appearing on Commons should make us skip
 * the image, not publish it because we had not heard of it yet.
 */
const REUSABLE = [
  'cc0',
  'cc by',
  'cc by-sa',
  'public domain',
  'pd-',
  'gfdl',
  'attribution',
];

/**
 * Licences that look free but are not, for our purposes.
 *
 * Non-commercial and no-derivatives terms are genuinely free licences; they
 * just are not compatible with a product. Checked before REUSABLE because
 * "cc by-nc-sa" would otherwise match the "cc by" prefix.
 */
const NOT_FOR_US = ['-nc', '-nd', 'noncommercial', 'fair use', 'non-free'];

/**
 * In-memory cache.
 *
 * Commons data for a landmark changes about once a decade, so a long TTL is
 * safe and keeps us well inside Wikimedia's expectations for a small client.
 * Process-local and lost on restart, which is fine - there is nothing here
 * worth persisting.
 */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const cache = new Map();

/** Cap the cache so a long-running server cannot grow without bound. */
const CACHE_MAX = 500;

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expires) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) {
    // Oldest insertion first: Map preserves insertion order.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
}

/** Exposed for tests, which must not inherit state from each other. */
export function clearPhotoCache() {
  cache.clear();
}

/**
 * Commons returns author and credit as HTML - usually a link to the
 * uploader's user page, sometimes a whole nested blob of markup. We display
 * it as text, so the tags come out and the entities go back to characters.
 *
 * This is not a general-purpose sanitiser and does not need to be: the result
 * is rendered as a text node, never as HTML.
 */
export function plainText(html) {
  if (typeof html !== 'string') return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;|&#x27;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Is this licence one we may publish under?
 *
 * @param {string} shortName Commons' LicenseShortName, e.g. "CC BY-SA 4.0"
 * @returns {boolean}
 */
export function isReusable(shortName) {
  const name = typeof shortName === 'string' ? shortName.toLowerCase().trim() : '';
  if (!name) return false;
  if (NOT_FOR_US.some((bad) => name.includes(bad))) return false;
  return REUSABLE.some((ok) => name.startsWith(ok));
}

/** An author string that is worth showing, or the honest fallback. */
function authorFrom(meta) {
  const artist = plainText(meta?.Artist?.value);
  if (artist) return artist.slice(0, 160);

  const credit = plainText(meta?.Credit?.value);
  if (credit) return credit.slice(0, 160);

  // Commons does have files with no author recorded. Saying so is better than
  // inventing "Unknown photographer" and better than showing nothing, because
  // the licence still requires us to pass on what attribution exists.
  return 'Author not recorded on Commons';
}

/**
 * A thumbnail URL, with Commons' campaign parameters removed.
 *
 * The API appends `?utm_source=...&utm_campaign=imageinfo` to every thumbnail
 * it hands back. Carrying those into the page would mean reporting our users'
 * image loads into somebody's analytics, and it fragments every cache the URL
 * passes through for no benefit. The path alone addresses the file.
 *
 * Returns null for anything that is not an https URL, so a plain-http asset
 * can never be embedded in an https page.
 */
export function cleanUrl(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('https://')) return null;
  try {
    const url = new URL(raw);
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: {
      'User-Agent': userAgent(),
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Wikimedia responded ${response.status}`);
  }
  return response.json();
}

/**
 * The file name of an article's lead image, e.g. "File:Kinkaku-ji.jpg".
 *
 * `redirects=1` matters: "Kyoto, Japan" and "Kyoto" should find the same
 * article rather than the first one 404ing.
 */
async function leadImageTitle(place, fetchImpl) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    origin: '*',
    redirects: '1',
    prop: 'pageimages',
    piprop: 'name',
    titles: place,
  });

  const data = await getJson(`${WIKIPEDIA_API}?${params}`, fetchImpl);
  const page = data?.query?.pages?.[0];
  if (!page || page.missing) return null;

  const name = page.pageimage;
  return typeof name === 'string' && name ? `File:${name}` : null;
}

/**
 * Everything Commons knows about one file, or null if we may not use it.
 */
async function fileDetails(fileTitle, fetchImpl, width) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    origin: '*',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|size|mime',
    iiurlwidth: String(width),
    titles: fileTitle,
  });

  const data = await getJson(`${COMMONS_API}?${params}`, fetchImpl);
  const info = data?.query?.pages?.[0]?.imageinfo?.[0];
  if (!info) return null;

  // Commons hosts audio, video and PDFs under the same API.
  if (typeof info.mime === 'string' && !info.mime.startsWith('image/')) {
    return null;
  }

  const meta = info.extmetadata || {};
  const licence = plainText(meta.LicenseShortName?.value);

  if (!isReusable(licence)) return null;

  /*
   * `thumburl` is a rendered copy at the width we asked for; `url` is the
   * original, which for some Commons files is a 40 MB TIFF. Prefer the
   * thumbnail and only fall back to the original when no render exists.
   */
  const url = cleanUrl(info.thumburl || info.url);
  if (!url) return null;

  return {
    url,
    width: info.thumbwidth || info.width || null,
    height: info.thumbheight || info.height || null,
    author: authorFrom(meta),
    licence,
    licenceUrl: plainText(meta.LicenseUrl?.value) || null,
    descriptionUrl: info.descriptionurl || null,
    source: 'Wikimedia Commons',
    file: fileTitle,
  };
}

/**
 * A usable, attributed photograph for a place - or null.
 *
 * Null is a normal answer, not an error: the article may not exist, may have
 * no lead image, or the image may be non-free. Callers render a colour block.
 *
 * @param {string} place        e.g. "Kyoto" or "Hallstatt"
 * @param {object} [options]
 * @param {Function} [options.fetchImpl] Injectable for tests.
 * @returns {Promise<object|null>}
 */
export async function findPlacePhoto(place, { fetchImpl = fetch, width } = {}) {
  const query = typeof place === 'string' ? place.trim() : '';
  if (query.length < 2) return null;

  const px = snapWidth(width);
  const key = `${px}:${query.toLowerCase()}`;
  const cached = cacheGet(key);
  if (cached !== undefined) return cached;

  let result = null;
  try {
    const fileTitle = await leadImageTitle(query, fetchImpl);
    if (fileTitle) {
      result = await fileDetails(fileTitle, fetchImpl, px);
    }
  } catch (error) {
    /*
     * A photograph is decoration. If Wikimedia is slow, rate-limiting us or
     * unreachable, the page must still render - so this swallows the failure
     * and returns null rather than propagating. The miss is NOT cached, so a
     * transient outage does not blank the images for a day.
     */
    console.warn(`[photos] ${query}: ${error.message}`);
    return null;
  }

  cacheSet(key, result);
  return result;
}

/**
 * A specific Commons file, by title, with its attribution.
 *
 * Used by the curated manifest the landing page ships with: there, we have
 * already chosen the exact photograph and only need its current URL and
 * credit.
 *
 * @param {string} fileTitle e.g. "File:Kinkakuji.jpg" (the prefix is added
 *   when missing)
 * @param {object} [options]
 * @returns {Promise<object|null>}
 */
export async function findCommonsFile(fileTitle, { fetchImpl = fetch, width } = {}) {
  const raw = typeof fileTitle === 'string' ? fileTitle.trim() : '';
  if (!raw) return null;

  const px = snapWidth(width);
  const title = /^file:/i.test(raw) ? raw : `File:${raw}`;
  const key = `file:${px}:${title.toLowerCase()}`;

  const cached = cacheGet(key);
  if (cached !== undefined) return cached;

  let result = null;
  try {
    result = await fileDetails(title, fetchImpl, px);
  } catch (error) {
    console.warn(`[photos] ${title}: ${error.message}`);
    return null;
  }

  cacheSet(key, result);
  return result;
}

export default {
  findPlacePhoto,
  findCommonsFile,
  isReusable,
  plainText,
  snapWidth,
};
