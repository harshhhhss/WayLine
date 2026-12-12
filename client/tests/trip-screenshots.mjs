/**
 * Screenshots of a PLANNED trip page, three viewports, both themes.
 *
 * The trip is a real one: planned through the API and written to this
 * file by `npm run test:trip-shots`, or taken from WAYLINE_TRIP_FILE. It is
 * seeded into localStorage with addInitScript rather than planned through
 * the UI, for two reasons - a planning run takes ~20 seconds and makes
 * ~10 geocoder calls, and seeding makes the capture deterministic so two
 * runs are comparable.
 *
 * The seed goes in BEFORE any page script runs. Writing it afterwards is a
 * race against React's own localStorage effect, which overwrites it.
 */

import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const UI = process.env.WAYLINE_UI_URL || 'http://localhost:5173';
const OUT = process.env.WAYLINE_SHOT_DIR || path.join(import.meta.dirname, 'shots-trip');
const TRIP_FILE = process.env.WAYLINE_TRIP_FILE;
const STORAGE_KEY = 'wayline.recentTrips';
const THEME_KEY = 'wayline.theme';

/*
 * 1440 is the width the design canvas was drawn at, so it is the only
 * width where "does this match the canvas" is a meaningful question.
 * 390 is an iPhone, which is where the layout has to survive rather
 * than merely look right. 1366 stays because it is still the commonest
 * laptop width and it is where a 380px rail plus a day of rows first
 * runs out of room.
 */
const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '390x844', width: 390, height: 844, mobile: true },
];

if (!TRIP_FILE) {
  console.error(
    'Set WAYLINE_TRIP_FILE to a planned-trip JSON file (the body of POST /api/trips/plan).'
  );
  process.exit(1);
}

const plan = JSON.parse(await readFile(TRIP_FILE, 'utf8'));

/** The shape RecentTrips stores. */
const record = {
  ...plan,
  id: plan.id ?? null,
  savedAt: new Date().toISOString(),
};

await mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const problems = [];

for (const theme of ['light', 'dark']) {
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
      isMobile: Boolean(vp.mobile),
      hasTouch: Boolean(vp.mobile),
      colorScheme: theme,
      reducedMotion: 'reduce',
    });

    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.addInitScript(
      (args) => {
        try {
          window.localStorage.setItem(args.storageKey, JSON.stringify([args.trip]));
          window.localStorage.setItem(args.themeKey, args.theme);
        } catch {
          /* private mode */
        }
      },
      { storageKey: STORAGE_KEY, themeKey: THEME_KEY, theme, trip: record }
    );

    await page.goto(UI, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    // Open the seeded trip.
    await page.locator('.recent-open').first().click();
    await page.waitForSelector('[data-testid="summary-bar"]', { timeout: 20000 });
    // One day panel at a time now, with the other days as tabs.
    await page.waitForSelector('[data-testid="day-panel"]', { timeout: 20000 });

    // Let the map tiles, the stop photographs and the insights land.
    await page.waitForTimeout(3500);

    /*
     * Pin to the top before the fold shot.
     *
     * Opening a trip moves focus into <main>, and the browser scrolls to
     * the focused element - so the "above the fold" capture was actually
     * of the transport step several screens down. Scrolling back is not
     * cosmetic here: the fold is the thing being reviewed.
     */
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);

    const base = `trip-${theme}-${vp.name}`;
    await page.screenshot({ path: path.join(OUT, `${base}-fold.png`) });
    await page.evaluate(async () => {
      const step = Math.round(window.innerHeight * 0.8);
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 150));
      }
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 400));
    });
    await page.screenshot({ path: path.join(OUT, `${base}-full.png`), fullPage: true });

    /* ---- the two things that only exist on a trip page ---- */

    // The driver card, which is the demo moment.
    await page.getByRole('button', { name: /show to driver/i }).click();
    await page.waitForSelector('[data-testid="driver-card"]', { timeout: 5000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${base}-driver.png`) });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // A provenance popover, which is the product's whole claim.
    const badge = page.locator('[data-testid="stop-row"] button[aria-label*="checked"]').first();
    if (await badge.count()) {
      await badge.scrollIntoViewIfNeeded();
      await badge.click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(OUT, `${base}-provenance.png`) });
      await page.keyboard.press('Escape');
    }

    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      height: document.documentElement.scrollHeight,
      stops: document.querySelectorAll('[data-testid="stop-row"]').length,
      score: document.querySelector('[data-testid="verification-score"]')?.textContent,
    }));

    if (metrics.scrollWidth > metrics.clientWidth + 2) {
      problems.push(`${theme} ${vp.name}: horizontal overflow`);
    }
    if (errors.length) {
      problems.push(`${theme} ${vp.name}: ${errors.slice(0, 2).join(' | ')}`);
    }

    console.log(
      `${base.padEnd(24)} ${String(metrics.height).padStart(5)}px  ` +
        `${metrics.stops} rows on the open day  score=${metrics.score}  ` +
        `no h-scroll=${metrics.scrollWidth <= metrics.clientWidth + 2}  ` +
        `errors=${errors.length}`
    );

    await context.close();
  }
}

await browser.close();

console.log(`\nwrote screenshots to ${OUT}`);
console.log('--- problems ---');
console.log(problems.length ? problems.join('\n') : '(none)');
