/**
 * The service catalogue: what Wayline can talk to, and on whose terms.
 *
 * WHY THIS FILE IS THE CENTRE OF PRODUCTION READINESS
 *
 * Wayline was built on public, donated infrastructure - Nominatim, Photon,
 * OpenStreetMap's tile servers, Wikimedia. That is exactly right for
 * development and exactly wrong for a commercial deployment. Those services
 * are run on donations for the public good, and their usage policies say so
 * plainly: Nominatim caps callers at one request per second and forbids
 * "systematic" use; OSM's tile policy forbids commercial or heavy traffic
 * outright. Pointing a paying customer's traffic at them is not a performance
 * problem, it is a licence breach and a good way to get an IP banned.
 *
 * So every service is declared here with its tier, and the server refuses to
 * start quietly in production on a public one. A buyer can read this table
 * and know exactly what they must sign up for before go-live, which is a
 * question they WILL ask during due diligence.
 *
 * `tier` is the whole point:
 *   public      Donated or community infrastructure. Dev only. Never in prod.
 *   commercial  A paid service. Needs a key and a contract.
 *   byo         Self-hosted by the operator. No third party involved.
 *   none        No external call at all (mock/seed data).
 */

/** @typedef {'public'|'commercial'|'byo'|'none'} Tier */

export const TIER_PUBLIC = 'public';
export const TIER_COMMERCIAL = 'commercial';
export const TIER_BYO = 'byo';
export const TIER_NONE = 'none';

/**
 * Every adapter Wayline ships, by capability.
 *
 * `envKeys` lists the variables that must be set for the adapter to work at
 * all. `replaceBefore` is the sentence a buyer needs: what they have to do
 * before this can carry real traffic.
 */
export const SERVICE_CATALOGUE = {
  geocoding: {
    label: 'Geocoding and place verification',
    envVar: 'GEOCODER_PROVIDERS',
    adapters: {
      nominatim: {
        tier: TIER_PUBLIC,
        label: 'Nominatim (OpenStreetMap)',
        url: 'https://operations.osmfoundation.org/policies/nominatim/',
        licence: 'ODbL data, free endpoint under an acceptable-use policy',
        limits: 'Absolute maximum 1 request/second. No heavy or systematic use.',
        replaceBefore:
          'Replace with a commercial geocoder, or self-host Nominatim. The public endpoint may not carry production traffic.',
      },
      photon: {
        tier: TIER_PUBLIC,
        label: 'Photon (Komoot)',
        url: 'https://photon.komoot.io/',
        licence: 'ODbL data, free endpoint donated by Komoot',
        limits: 'No published quota. A single donated host; treat as best effort.',
        replaceBefore:
          'Replace with a commercial geocoder, or self-host Photon from an OSM extract.',
      },
      mapbox: {
        tier: TIER_COMMERCIAL,
        label: 'Mapbox Geocoding v6',
        url: 'https://docs.mapbox.com/api/search/geocoding-v6/',
        licence: 'Commercial. Pay-as-you-go with a monthly free allowance.',
        limits: 'Rate limits depend on plan. Permanent storage of results requires the permanent endpoint and a suitable plan.',
        envKeys: ['MAPBOX_TOKEN'],
        replaceBefore: null,
      },
    },
  },

  routing: {
    label: 'Road routing and travel times',
    envVar: 'ROUTING_PROVIDER',
    adapters: {
      none: {
        tier: TIER_NONE,
        label: 'Straight-line estimates only',
        licence: 'n/a',
        limits:
          'Travel times are great-circle distance over an assumed speed. This is what the optimizer has always used.',
        replaceBefore:
          'Optional. Enable a routing provider for road-accurate travel times.',
      },
      mapbox: {
        tier: TIER_COMMERCIAL,
        label: 'Mapbox Directions',
        url: 'https://docs.mapbox.com/api/navigation/directions/',
        licence: 'Commercial. Pay-as-you-go with a monthly free allowance.',
        limits: 'Plan-dependent. 25 coordinates per request on most plans.',
        envKeys: ['MAPBOX_TOKEN'],
        replaceBefore: null,
      },
      osrm: {
        tier: TIER_BYO,
        label: 'OSRM (self-hosted)',
        url: 'https://project-osrm.org/',
        licence: 'BSD-2-Clause software, ODbL data. No per-request cost.',
        limits:
          'Whatever your own hardware allows. The public demo server at router.project-osrm.org is NOT for production.',
        envKeys: ['OSRM_URL'],
        replaceBefore:
          'Point OSRM_URL at your own instance. The public demo server is not licensed for production use.',
      },
    },
  },

  tiles: {
    label: 'Map tiles',
    envVar: 'TILE_PROVIDER',
    adapters: {
      osm: {
        tier: TIER_PUBLIC,
        label: 'OpenStreetMap standard tiles',
        url: 'https://operations.osmfoundation.org/policies/tiles/',
        licence: 'ODbL data, tiles served on donated infrastructure',
        limits:
          'The tile usage policy forbids heavy and commercial use. This is the single most likely thing to get a deployment blocked.',
        replaceBefore:
          'Replace with a commercial tile provider. OSM tiles may not be used commercially.',
      },
      mapbox: {
        tier: TIER_COMMERCIAL,
        label: 'Mapbox Raster Tiles',
        url: 'https://docs.mapbox.com/api/maps/raster-tiles/',
        licence: 'Commercial. Priced per 1,000 tile requests.',
        limits: 'Plan-dependent. Attribution is contractually required.',
        envKeys: ['MAPBOX_TOKEN'],
        replaceBefore: null,
      },
    },
  },

  llm: {
    label: 'Place suggestions',
    envVar: 'LLM_PROVIDER',
    adapters: {
      gemini: {
        tier: TIER_COMMERCIAL,
        label: 'Google Gemini',
        url: 'https://ai.google.dev/pricing',
        licence: 'Commercial. Free tier available; paid tier for production rates.',
        limits:
          'The free tier is rate-limited and its data may be used for model improvement. Production deployments should be on a paid tier.',
        envKeys: ['GEMINI_API_KEY'],
        replaceBefore:
          'Move from the free tier to a paid tier before production, and confirm the data-use terms are acceptable to your customers.',
      },
      mock: {
        tier: TIER_NONE,
        label: 'Deterministic sample suggestions',
        licence: 'n/a',
        limits: 'Fixed sample data. For demos, tests and offline development.',
        replaceBefore: 'Demo only. Produces the same handful of places every time.',
      },
    },
  },

  photos: {
    label: 'Photography',
    envVar: 'PHOTO_PROVIDER',
    adapters: {
      wikimedia: {
        tier: TIER_PUBLIC,
        /*
         * The one public service that does NOT block a production launch.
         *
         * The distinction matters and is easy to get wrong: Nominatim and
         * OSM tiles are donated COMPUTE, and their usage policies forbid
         * commercial traffic regardless of what you do. Commons is donated
         * compute serving freely-LICENSED content - CC0, CC BY and CC BY-SA
         * all permit commercial reuse outright, and Wayline refuses any file
         * it cannot positively identify as one of those.
         *
         * So the obligation here is attribution rather than replacement, and
         * the product discharges it: the credit is rendered by the image
         * component itself, so a page cannot show a photograph without it.
         * What remains is ordinary API etiquette - a real User-Agent and
         * caching - which this deployment does.
         */
        productionSafe: true,
        label: 'Wikimedia Commons',
        url: 'https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia',
        licence:
          'Per-image: CC0, CC BY and CC BY-SA only. Wayline refuses anything it cannot positively identify as free.',
        limits:
          'No hard quota, but the API etiquette expects a real User-Agent and caching. Attribution is a licence condition, not a courtesy.',
        replaceBefore:
          'Usable commercially PROVIDED attribution is preserved. Wayline renders it from the image component, so it cannot be dropped by accident.',
      },
      none: {
        tier: TIER_NONE,
        label: 'No photography',
        licence: 'n/a',
        limits: 'Every image renders as a plain colour block.',
        replaceBefore: null,
      },
    },
  },
};

/**
 * Look up one adapter's entry, or null.
 *
 * @param {string} capability e.g. 'geocoding'
 * @param {string} adapter    e.g. 'nominatim'
 */
export function describeAdapter(capability, adapter) {
  const entry = SERVICE_CATALOGUE[capability]?.adapters?.[adapter];
  if (!entry) return null;
  return { capability, adapter, ...entry };
}

/**
 * Which configured adapters are public infrastructure.
 *
 * @param {Record<string, string[]>} selected capability -> adapter names
 * @returns {Array<object>} the offending adapter entries, with context
 */
export function publicServicesIn(selected) {
  const offenders = [];

  for (const [capability, adapters] of Object.entries(selected)) {
    for (const adapter of adapters) {
      const entry = describeAdapter(capability, adapter);
      // `productionSafe` exempts a public service whose LICENCE permits
      // commercial use; see the note on the Wikimedia entry.
      if (entry?.tier === TIER_PUBLIC && !entry.productionSafe) {
        offenders.push(entry);
      }
    }
  }

  return offenders;
}

/**
 * Adapters that are selected but cannot work, because a key is missing.
 *
 * Catching this at startup matters more than it looks: without it, a
 * mis-typed MAPBOX_TOKEN silently falls through to the next provider in the
 * list, which in the default configuration is a public one. The deployment
 * looks healthy and is quietly in breach.
 */
export function misconfiguredIn(selected, env = process.env) {
  const problems = [];

  for (const [capability, adapters] of Object.entries(selected)) {
    for (const adapter of adapters) {
      const entry = describeAdapter(capability, adapter);
      if (!entry) {
        problems.push({
          capability,
          adapter,
          missing: [],
          reason: `unknown adapter "${adapter}"`,
        });
        continue;
      }

      const missing = (entry.envKeys || []).filter((key) => {
        const value = env[key];
        return typeof value !== 'string' || !value.trim();
      });

      if (missing.length) {
        problems.push({
          capability,
          adapter,
          missing,
          reason: `${entry.label} needs ${missing.join(', ')}`,
        });
      }
    }
  }

  return problems;
}

/** A flat list for documentation and the compliance table in docs/. */
export function catalogueRows() {
  const rows = [];

  for (const [capability, group] of Object.entries(SERVICE_CATALOGUE)) {
    for (const [adapter, entry] of Object.entries(group.adapters)) {
      rows.push({
        capability,
        capabilityLabel: group.label,
        envVar: group.envVar,
        adapter,
        ...entry,
      });
    }
  }

  return rows;
}

export default SERVICE_CATALOGUE;
