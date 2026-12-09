/**
 * Phase A landing screenshots: three viewports, both themes.
 *
 * Differs from the older shots.mjs in two ways that matter now the page has
 * photographs: it waits for the hero to actually DECODE (a capture of a
 * colour block tells us nothing about the photo), and it scrolls the page to
 * trigger every lazy image before the full-page shot, so the lower sections
 * are not captured as placeholders.
 */

import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const UI = process.env.WAYLINE_UI_URL || 'http://localhost:5173';
const OUT = process.env.WAYLINE_SHOT_DIR || path.join(import.meta.dirname, 'shots');
const THEME_KEY = 'wayline.theme';

const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '390x844', width: 390, height: 844, mobile: true },
];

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
      // Force the system preference to match the explicit theme, so the
      // prefers-color-scheme branch and the data-theme branch cannot
      // disagree inside one capture.
      colorScheme: theme,
      reducedMotion: 'reduce',
    });

    const page = await context.newPage();
    page.on('pageerror', (err) => problems.push(`${theme} ${vp.name}: ${err.message}`));

    await page.addInitScript(
      (args) => {
        try {
          window.localStorage.setItem(args.key, args.theme);
        } catch {
          /* private mode; the colorScheme emulation still applies */
        }
      },
      { key: THEME_KEY, theme }
    );

    await page.goto(UI, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);

    await page
      .waitForFunction(
        () => {
          const img = document.querySelector('section img');
          return img && img.complete && img.naturalWidth > 0;
        },
        { timeout: 25000 }
      )
      .catch(() => problems.push(`${theme} ${vp.name}: hero never decoded`));

    // The fold, before any scrolling has happened.
    const base = `landing-${theme}-${vp.name}`;
    await page.screenshot({ path: path.join(OUT, `${base}-fold.png`) });

    // Now walk the page so the lazy card images load, and come back up.
    await page.evaluate(async () => {
      const step = Math.round(window.innerHeight * 0.8);
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 150));
      }
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 400));
    });

    const lazyState = await page.evaluate(() =>
      [...document.querySelectorAll('img')].map((img) => img.naturalWidth > 0)
    );

    await page.screenshot({ path: path.join(OUT, `${base}-full.png`), fullPage: true });

    const metrics = await page.evaluate(() => {
      const submit = document.querySelector('button[type="submit"]');
      const rect = submit?.getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        pageHeight: document.documentElement.scrollHeight,
        submitWidth: rect ? Math.round(rect.width) : null,
        // Does the submit label fit, or is it being clipped?
        submitClipped: submit ? submit.scrollWidth > submit.clientWidth + 1 : null,
      };
    });

    if (metrics.scrollWidth > metrics.clientWidth + 2) {
      problems.push(
        `${theme} ${vp.name}: horizontal overflow ${metrics.scrollWidth} > ${metrics.clientWidth}`
      );
    }
    if (metrics.submitClipped) {
      problems.push(`${theme} ${vp.name}: the submit label is clipped`);
    }

    const decoded = lazyState.filter(Boolean).length;
    console.log(
      `${base.padEnd(26)} ${String(metrics.pageHeight).padStart(5)}px tall  ` +
        `images decoded ${decoded}/${lazyState.length}  ` +
        `no h-scroll=${metrics.scrollWidth <= metrics.clientWidth + 2}  ` +
        `submit ${metrics.submitWidth}px clipped=${metrics.submitClipped}`
    );

    await context.close();
  }
}

await browser.close();

console.log(`\nwrote ${VIEWPORTS.length * 2 * 2} files to ${OUT}`);
console.log('--- problems ---');
console.log(problems.length ? problems.join('\n') : '(none)');
