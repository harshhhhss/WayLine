/**
 * Regenerate docs/data-sources.md from the service catalogue.
 *
 * WHY GENERATE IT
 * This table is the one a buyer's legal team reads, and a hand-written
 * copy of information that also lives in code is a copy that is wrong
 * within two sprints. config/services.js is the single source of truth;
 * this renders it.
 *
 *   node scripts/build-compliance-doc.mjs
 *
 * CI could check this is current with `--check`, which exits non-zero if
 * the file on disk differs from what would be generated.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { catalogueRows } from '../config/services.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '..', '..', 'docs', 'data-sources.md');

const TIER_LABEL = {
  public: '🟡 Public / donated',
  commercial: '🟢 Commercial',
  byo: '🔵 Self-hosted',
  none: '⚪ No external call',
};

const escape = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

function render() {
  const rows = catalogueRows();

  const byCapability = new Map();
  for (const row of rows) {
    if (!byCapability.has(row.capability)) byCapability.set(row.capability, []);
    byCapability.get(row.capability).push(row);
  }

  const lines = [];

  lines.push('# Data sources and commercial status');
  lines.push('');
  lines.push(
    '> **Generated file.** Produced from `server/config/services.js` by',
    '> `server/scripts/build-compliance-doc.mjs`. Edit the catalogue, not this file.'
  );
  lines.push('');
  lines.push(
    'Wayline was built on public, donated infrastructure, which is the right',
    'choice for development and the wrong one for a commercial deployment.',
    'This table says exactly what must change before go-live.'
  );
  lines.push('');
  lines.push('A live deployment reports its own configuration at `GET /api/compliance`.');
  lines.push('');

  lines.push('## What the tiers mean');
  lines.push('');
  lines.push('| Tier | Meaning |');
  lines.push('| --- | --- |');
  lines.push(`| ${TIER_LABEL.public} | Run on donations for the public good. Usage policies do not permit commercial or heavy traffic. **Must be replaced before production**, unless marked otherwise. |`);
  lines.push(`| ${TIER_LABEL.commercial} | A paid service. Needs an account, a key and a contract. |`);
  lines.push(`| ${TIER_LABEL.byo} | Free software you host yourself. No third party, no per-request cost, your own operational burden. |`);
  lines.push(`| ${TIER_LABEL.none} | No external call at all. Sample or derived data. |`);
  lines.push('');

  lines.push('## The guard');
  lines.push('');
  lines.push(
    'With `NODE_ENV=production`, the server **refuses to start** when it is',
    'configured against a public service, when `CORS_ORIGINS` is empty, or when',
    'a selected provider is missing its key. That last one matters most: a',
    'mistyped token would otherwise fall through to the next provider in the',
    'list, leaving a deployment that looks healthy and is quietly in breach.'
  );
  lines.push('');
  lines.push(
    'The override is `ALLOW_PUBLIC_SERVICES_IN_PRODUCTION=true`. It exists for',
    'staging boxes and buyer evaluations, it is logged loudly, and it should',
    'never be set on a deployment carrying customer traffic.'
  );
  lines.push('');

  for (const [capability, group] of byCapability) {
    const label = group[0].capabilityLabel;
    lines.push(`## ${label}`);
    lines.push('');
    lines.push(`Selected with \`${group[0].envVar}\`.`);
    lines.push('');
    lines.push('| Adapter | Tier | Licence / terms | Limits | Keys | A buyer must |');
    lines.push('| --- | --- | --- | --- | --- | --- |');

    for (const row of group) {
      const keys = (row.envKeys || []).map((k) => `\`${k}\``).join(', ') || '—';
      const action = row.productionSafe
        ? `**Nothing — usable as is.** ${escape(row.replaceBefore || '')}`
        : escape(row.replaceBefore || 'Nothing.');

      lines.push(
        `| \`${row.adapter}\` | ${TIER_LABEL[row.tier]} | ${escape(row.licence)} ` +
          `| ${escape(row.limits)} | ${keys} | ${action} |`
      );
    }
    lines.push('');
  }

  lines.push('## Attribution obligations');
  lines.push('');
  lines.push(
    'Two are unconditional and are discharged in the product rather than in',
    'documentation:'
  );
  lines.push('');
  lines.push(
    '- **OpenStreetMap (ODbL).** Place data is credited in the footer of every',
    '  page. This applies even after swapping to a commercial geocoder, because',
    '  Photon, Nominatim and most commercial geocoders are all built on OSM data.'
  );
  lines.push(
    '- **Wikimedia Commons (CC BY / CC BY-SA).** Each photograph names its author',
    '  and licence, rendered by the image component itself so a page cannot show',
    '  a photograph without the credit.'
  );
  lines.push('');
  lines.push(
    'Mapbox additionally requires its own attribution on any map it serves; the',
    'tile proxy returns the correct string at `GET /api/tiles/config`.'
  );
  lines.push('');

  lines.push('## Known privacy note');
  lines.push('');
  lines.push(
    'Loading an image directly from `thumb.wikimedia.org` normally lets Wikimedia',
    'set cookies on the visitor — observed: `WMF-Uniq`, a per-browser identifier',
    'with a two-year expiry, plus a `GeoIP` cookie carrying city-level location.',
    'Wayline requests photographs with `crossorigin="anonymous"` and',
    '`referrerpolicy="no-referrer"`, so no cookie is sent or stored and the',
    "tenant's URL is not disclosed. Verify this still holds if the image",
    'component changes.'
  );
  lines.push('');

  return `${lines.join('\n')}\n`;
}

const content = render();

if (process.argv.includes('--check')) {
  let existing = '';
  try {
    existing = await readFile(OUT, 'utf8');
  } catch {
    /* not generated yet */
  }

  if (existing !== content) {
    console.error(
      'docs/data-sources.md is out of date. Run: node scripts/build-compliance-doc.mjs'
    );
    process.exit(1);
  }
  console.log('docs/data-sources.md is current.');
} else {
  await writeFile(OUT, content, 'utf8');
  console.log(`Wrote ${path.relative(process.cwd(), OUT)}`);
}
