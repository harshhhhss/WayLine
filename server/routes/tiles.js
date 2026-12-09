/**
 * Map tiles, proxied.
 *
 * WHY A PROXY RATHER THAN A TILE URL HANDED TO THE BROWSER
 *
 * The obvious implementation is to send the client a URL template and let
 * Leaflet fetch tiles directly. For OpenStreetMap that is fine - there is no
 * credential. For Mapbox it is not: the template would have to carry
 * `access_token=...`, which puts a billable credential in the page source of
 * every visitor. Mapbox's own answer to this is URL-restricted public
 * tokens, and that is a real mitigation, but it is a mitigation rather than
 * a fix - the token is still extractable, still billable, and still ours.
 *
 * The brief says no keys in client code. So the browser asks this server for
 * a tile, and this server asks Mapbox, holding the token. The cost is one
 * extra hop; the benefit is that the credential never leaves the host.
 *
 * CACHING IS NOT OPTIONAL HERE. Tiles are billed per request and a single
 * map pan can fire dozens. The in-process cache below is small and dumb on
 * purpose - a real deployment should put a CDN in front of this route, which
 * the Cache-Control header is set up to allow.
 */

import { Router } from 'express';

import { config } from '../config/index.js';
import { createLogger } from '../services/logger.js';
import { userAgent } from '../services/identity.js';

const router = Router();
const log = createLogger({ module: 'tiles' });

/* ------------------------------------------------------------------ *
 * Providers
 * ------------------------------------------------------------------ */

const PROVIDERS = {
  osm: {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19,
    url: ({ z, x, y }) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    needsToken: false,
  },

  /**
   * ====================== UNVERIFIED ======================
   * Written from the Raster Tiles API docs; never called with a real token.
   * ========================================================
   */
  mapbox: {
    attribution: '© Mapbox © OpenStreetMap',
    maxZoom: 22,
    url: ({ z, x, y, retina }, env) => {
      const style = env.MAPBOX_TILE_STYLE || 'mapbox/streets-v12';
      const scale = retina ? '@2x' : '';
      return (
        `https://api.mapbox.com/styles/v1/${style}/tiles/256/${z}/${x}/${y}${scale}` +
        `?access_token=${encodeURIComponent(env.MAPBOX_TOKEN || '')}`
      );
    },
    needsToken: true,
  },
};

/* ------------------------------------------------------------------ *
 * A small in-process cache
 * ------------------------------------------------------------------ */

const CACHE_MAX_ENTRIES = 500;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const cache = new Map();

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    cache.delete(key);
    return null;
  }
  return hit;
}

function cacheSet(key, contentType, body) {
  // Only worth caching small raster tiles; a vector tile can be large.
  if (body.length > 512 * 1024) return;

  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { contentType, body, expires: Date.now() + CACHE_TTL_MS });
}

export function clearTileCache() {
  cache.clear();
}

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

/**
 * GET /api/tiles/config
 *
 * What the client needs to configure its map, and nothing else. In
 * particular NOT a token: the `url` points back at this server.
 */
router.get('/config', (req, res) => {
  const name = PROVIDERS[config.TILE_PROVIDER] ? config.TILE_PROVIDER : 'osm';
  const provider = PROVIDERS[name];

  res.json({
    provider: name,
    // Leaflet substitutes {z}/{x}/{y} itself.
    url: '/api/tiles/{z}/{x}/{y}.png',
    attribution: provider.attribution,
    maxZoom: provider.maxZoom,
  });
});

/**
 * GET /api/tiles/:z/:x/:y.png
 *
 * Every parameter is parsed as an integer and range-checked before it is
 * interpolated into an upstream URL. That is not pedantry: without it this
 * route is a path-traversal and SSRF hole, because the parameters land
 * inside a URL we then fetch.
 */
router.get('/:z/:x/:y.png', async (req, res) => {
  const z = Number.parseInt(req.params.z, 10);
  const x = Number.parseInt(req.params.x, 10);
  const y = Number.parseInt(req.params.y, 10);

  const name = PROVIDERS[config.TILE_PROVIDER] ? config.TILE_PROVIDER : 'osm';
  const provider = PROVIDERS[name];

  // Zoom bounds, then the tile index bounds implied by that zoom.
  if (!Number.isFinite(z) || z < 0 || z > provider.maxZoom) {
    return res.status(400).json({ error: 'Bad zoom level.' });
  }
  const max = 2 ** z;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= max || y >= max) {
    return res.status(400).json({ error: 'Tile out of range for that zoom.' });
  }

  if (provider.needsToken && !config.MAPBOX_TOKEN) {
    log.error('tile provider needs a token that is not configured', {
      provider: name,
    });
    return res.status(503).json({ error: 'Map tiles are not configured.' });
  }

  const key = `${name}/${z}/${x}/${y}`;
  const hit = cacheGet(key);
  if (hit) {
    res.setHeader('Content-Type', hit.contentType);
    res.setHeader('Cache-Control', 'public, max-age=21600');
    res.setHeader('X-Tile-Cache', 'hit');
    return res.end(hit.body);
  }

  try {
    const upstream = await fetch(provider.url({ z, x, y }, process.env), {
      headers: { 'User-Agent': userAgent() },
      signal: AbortSignal.timeout(8000),
    });

    if (!upstream.ok) {
      // Deliberately not forwarding the upstream body: for Mapbox it can
      // echo the request URL, and the request URL contains the token.
      log.warn('tile upstream rejected the request', {
        provider: name,
        status: upstream.status,
        z,
        x,
        y,
      });
      return res.status(502).json({ error: 'Tile unavailable.' });
    }

    const contentType = upstream.headers.get('content-type') || 'image/png';
    const body = Buffer.from(await upstream.arrayBuffer());

    cacheSet(key, contentType, body);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=21600');
    res.setHeader('X-Tile-Cache', 'miss');
    return res.end(body);
  } catch (error) {
    log.warn('tile fetch failed', { provider: name, error: error.message });
    return res.status(502).json({ error: 'Tile unavailable.' });
  }
});

export default router;
