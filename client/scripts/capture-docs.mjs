#!/usr/bin/env node
/**
 * The screenshots the README leans on.
 *
 * TWO SOURCES, BOTH LABELLED
 *
 * 1. REAL-LLM MODE (the main screenshots). Seeded from
 *    docs/fixtures/kyoto-real-run.json, which is the verbatim response
 *    of a real `POST /api/trips/plan` - live Gemini, live Nominatim,
 *    15 of 15 stops confirmed. It is a recording of the product
 *    working, not a hand-written mock-up, and the README says so.
 *
 *    It is seeded rather than re-planned because the OpenStreetMap
 *    Nominatim policy allows about one request a second and a full plan
 *    makes fifteen. Re-planning on every documentation build would be
 *    abusing a service that is donated, and this machine has already
 *    been rate-limited once today for exactly that. The response is
 *    kept instead.
 *
 * 2. DEMO MODE (one screenshot). Driven live against
 *    LLM_PROVIDER=mock, to show the banner the public demo carries.
 *
 * The landing page needs no plan at all and is captured live.
 *
 * SIZE
 * A raw 1440px screenshot runs past 300 KB. Each is re-encoded through
 * a canvas at a capped width, which keeps it a PNG and keeps the clone
 * small.
 *
 * Usage (both servers must be running):
 *   node scripts/capture-docs.mjs
 */

import { chromium } from 'playwright';

import { encodeGif } from './gif.mjs';
import { mkdir, writeFile, readFile, stat, rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Two levels up: this lives in client/scripts/ because that is where
 * playwright is installed, and Node resolves a bare import from the
 * module file location rather than from the working directory.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI = process.env.WAYLINE_UI_URL || 'http://localhost:5173';
const OUT = path.join(ROOT, 'docs', 'screenshots');
const VIDEO_DIR = path.join(OUT, 'video');
const FIXTURE = path.join(ROOT, 'docs', 'fixtures', 'kyoto-real-run.json');

const STORAGE_KEY = 'wayline.recentTrips';
const MAX_WIDTH = 1200;
const GIF_WIDTH = 560;
const SIZE_BUDGET = 300 * 1024;

await mkdir(OUT, { recursive: true });

const plan = JSON.parse(await readFile(FIXTURE, 'utf8'));
const seeded = { ...plan, id: plan.id ?? null, savedAt: new Date().toISOString() };

const written = [];
const errors = [];

/**
 * Re-encode a PNG through a canvas at a capped width.
 *
 * The browser is already here and already has a PNG encoder, so this
 * needs no image library.
 */
async function shrink(page, buffer, width) {
  return Buffer.from(
    await page.evaluate(
      async ({ dataUrl, width: w }) => {
        const img = new Image();
        img.src = dataUrl;
        await img.decode();

        const scale = Math.min(1, w / img.naturalWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);

        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        return canvas.toDataURL('image/png').split(',')[1];
      },
      { dataUrl: `data:image/png;base64,${buffer.toString('base64')}`, width }
    ),
    'base64'
  );
}

/** Shrink until it fits the budget, write, and report. */
async function save(page, name, buffer) {
  let width = MAX_WIDTH;
  let out = await shrink(page, buffer, width);

  /*
   * Step down until it fits, so the budget is met by the file rather
   * than by lowering the budget. The floor is 300 rather than 500
   * because of the sidebar: it is only about 380px wide natively, so
   * every cap above that scaled by 1 and changed nothing.
   */
  while (out.length > SIZE_BUDGET && width > 300) {
    width = Math.round(width * 0.8);
    out = await shrink(page, buffer, width);
  }

  await writeFile(path.join(OUT, `${name}.png`), out);
  written.push({ name, kb: Math.round(out.length / 1024), width });
}

/**
 * One animation frame as raw RGBA, scaled to GIF_WIDTH.
 *
 * The screenshot goes into a canvas in the page, which scales it and
 * hands back the pixels. Base64 rather than a plain array because a
 * 560x350 frame is 784,000 numbers, and serialising that as JSON
 * across the CDP connection takes longer than taking the screenshot.
 */
async function rgbaFrame(page, delayMs) {
  const shot = await page.screenshot();
  const { b64, width, height } = await page.evaluate(
    async ({ dataUrl, target }) => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();

      const scale = Math.min(1, target / img.naturalWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let binary = '';
      const CHUNK = 0x8000;
      for (let i = 0; i < pixels.length; i += CHUNK) {
        binary += String.fromCharCode.apply(
          null,
          pixels.subarray(i, i + CHUNK)
        );
      }
      return { b64: btoa(binary), width: canvas.width, height: canvas.height };
    },
    { dataUrl: `data:image/png;base64,${shot.toString('base64')}`, target: GIF_WIDTH }
  );

  return { data: Buffer.from(b64, 'base64'), delayMs, width, height };
}

const browser = await chromium.launch();

/** A context with the real plan already in Recent trips. */
async function seededContext(viewport, extra = {}) {
  const ctx = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    ...extra,
  });
  await ctx.addInitScript(
    ({ key, trip }) => {
      try {
        window.localStorage.setItem(key, JSON.stringify([trip]));
      } catch {
        /* private mode */
      }
    },
    { key: STORAGE_KEY, trip: seeded }
  );
  return ctx;
}

/** Open the seeded trip and wait for the map, photos and insights. */
async function openSeededTrip(page) {
  await page.goto(UI, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('.recent-open').first().click();
  await page.waitForSelector('[data-testid="day-panel"]', { timeout: 30000 });
  await page.waitForTimeout(4000);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
}

/* --------------------- 1. Landing, captured live --------------------- */
{
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`landing: ${e.message}`));

  await page.goto(UI, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.scrollTo(0, 0));

  await save(page, '01-landing', await page.screenshot());
  await ctx.close();
}

/* ------------- 2. The trip, from the real verified run --------------- */
{
  const ctx = await seededContext({ width: 1440, height: 900 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`trip: ${e.message}`));

  await openSeededTrip(page);
  await save(page, '02-trip-1440', await page.screenshot());

  // The rail: map, colour legend, verification score. An element
  // screenshot rather than a viewport clip, because the legend sits
  // below the fold at 900px.
  const rail = page.locator('aside[aria-label="Map and explanations"]');
  await rail.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await save(page, '05-verification-rail', await rail.screenshot());
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);

  // A provenance receipt, open.
  const badge = page
    .locator('[data-testid="stop-row"] button[aria-label*="checked"]')
    .first();
  if (await badge.count()) {
    await badge.click();
    await page.waitForTimeout(600);
    await save(page, '06-provenance', await page.screenshot());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }

  await page.getByRole('button', { name: /show to driver/i }).click();
  await page.waitForSelector('[data-testid="driver-card"]', { timeout: 8000 });
  await page.waitForTimeout(600);
  await save(page, '04-show-to-driver', await page.screenshot());

  await ctx.close();
}

/* ----------------------- 3. The trip at 390px ------------------------ */
{
  const ctx = await seededContext(
    { width: 390, height: 844 },
    { isMobile: true, hasTouch: true }
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`mobile: ${e.message}`));

  await openSeededTrip(page);
  await save(page, '03-trip-390', await page.screenshot());
  await ctx.close();
}

/* ---------- 4. Demo mode, driven live against the mock LLM ----------- */
{
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 760 },
    reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`demo: ${e.message}`));

  await page.goto(UI, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);

  await page.locator('#plan input[role="combobox"]').first().click();
  await page.keyboard.type('Istanbul', { delay: 45 });
  await page.waitForTimeout(1200);
  await page.keyboard.press('Escape');

  await page.getByTestId('plan-trip').click();

  const planned = await page
    .waitForSelector('[data-testid="day-panel"]', { timeout: 120000 })
    .then(() => true)
    .catch(() => false);

  if (planned) {
    await page.waitForTimeout(3500);
    await page.evaluate(() => window.scrollTo(0, 0));
    await save(page, '08-demo-mode', await page.screenshot());
  } else {
    errors.push('demo: the mock plan did not render in time');
  }

  await ctx.close();
}

/* ----------------- 5. The flow, as an animated GIF ------------------ *
 *
 * A real GIF, encoded by scripts/gif.mjs rather than by ffmpeg, because
 * no GIF tool is installed on every machine that might build these docs
 * and a README animation is not worth a new dependency. The webm that
 * Playwright records alongside it is kept out of git: GitHub will not
 * play a repository file inline anyway.
 *
 * Frames are captured at moments that actually differ. An earlier
 * version sampled on a timer and produced six near-identical panels,
 * which told the reader nothing.
 * -------------------------------------------------------------------- */

const frames = [];

{
  await rm(VIDEO_DIR, { recursive: true, force: true });
  const ctx = await seededContext(
    { width: 1280, height: 760 },
    { recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 760 } } }
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`flow: ${e.message}`));

  /** Capture one frame, holding it on screen for `hold` milliseconds. */
  const frame = async (hold) => frames.push(await rgbaFrame(page, hold));

  await page.goto(UI, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1600);
  await frame(1600); // the landing page, long enough to read the headline

  /* ---- type a destination ---- */
  await page.locator('#plan input[role="combobox"]').first().click();
  for (const chunk of ['Ky', 'ot', 'o']) {
    await page.keyboard.type(chunk, { delay: 90 });
    await page.waitForTimeout(260);
    await frame(260);
  }
  await page.waitForTimeout(900);
  await frame(900);
  await page.keyboard.press('Escape');

  /* ---- the plan ---- */
  await page.locator('.recent-open').first().click();
  await page.waitForSelector('[data-testid="day-panel"]', { timeout: 30000 });
  await page.waitForTimeout(4500);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await frame(2200); // verified, timed, routed

  /* ---- the list and the map are two views of one thing ---- */
  for (const index of [1, 2, 3]) {
    await page.locator('[data-testid="stop-row"]').nth(index).hover();
    await page.waitForTimeout(520);
    await frame(520);
  }

  /* ---- open the receipt behind a badge ---- */
  const badge = page
    .locator('[data-testid="stop-row"] button[aria-label*="checked"]')
    .first();
  if (await badge.count()) {
    await badge.click();
    await page.waitForTimeout(700);
    await frame(2400); // held: this is the point of the product
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await frame(400);
  }

  /*
   * ---- move a stop to another day ----
   *
   * Dragging controls MEMBERSHIP. The order inside a day belongs to the
   * optimizer, which is what the "why this order" panel explains, so the
   * drag that lands is the one onto another day's tab.
   */
  const handle = page.locator('[data-testid="drag-handle"]').first();
  const tab2 = page.locator('[data-testid="day-tab"]').nth(1);
  const from = await handle.boundingBox();
  const to = await tab2.boundingBox();

  if (from && to) {
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();

    const steps = 6;
    for (let i = 1; i <= steps; i += 1) {
      await page.mouse.move(
        from.x + ((to.x + to.width / 2 - from.x) * i) / steps,
        from.y + ((to.y + to.height / 2 - from.y) * i) / steps
      );
      await page.waitForTimeout(140);
      await frame(200);
    }

    await page.mouse.up();
    await page.waitForTimeout(700);
    await frame(700); // the round trip to the optimizer
    await page.waitForTimeout(3200);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    await frame(2600); // re-timed, and the tab counts have changed
  }

  await ctx.close(); // flushes the video file
}

/* ---- encode ---- */
if (frames.length) {
  const { width, height } = frames[0];
  const usable = frames.filter((f) => f.width === width && f.height === height);
  const gif = encodeGif(usable, width, height);
  await writeFile(path.join(OUT, '00-plan-a-trip.gif'), gif);
  written.push({
    name: '00-plan-a-trip.gif',
    kb: Math.round(gif.length / 1024),
    width,
  });

  const seconds = usable.reduce((n, f) => n + f.delayMs, 0) / 1000;
  console.log(
    `\nGIF: ${usable.length} frames, ${width}x${height}, ${seconds.toFixed(1)}s loop` +
      (usable.length === frames.length
        ? ''
        : `  (dropped ${frames.length - usable.length} frames of a different size)`)
  );
}

await browser.close();

/* ------------------------------ report ----------------------------- */

console.log('\nwrote to docs/screenshots:');
for (const w of written) {
  /*
   * The 300 KB budget is for STILL images. A 19-frame animation is
   * judged against its own limit - it replaces a video, and 1 MB is
   * what GitHub serves without complaint.
   */
  const budget = w.name.endsWith('.gif') ? 1024 * 1024 : SIZE_BUDGET;
  const over = w.kb * 1024 > budget ? '   OVER BUDGET' : '';
  console.log(
    `  ${w.name.padEnd(24)} ${String(w.kb).padStart(4)} KB  @${w.width}px${over}`
  );
}

try {
  for (const f of await readdir(VIDEO_DIR)) {
    const s = await stat(path.join(VIDEO_DIR, f));
    console.log(`  video/${f}  ${Math.round(s.size / 1024)} KB  (git-ignored)`);
  }
} catch {
  console.log('  (no video written)');
}

console.log('page errors:', errors.length ? errors.join(' | ') : 'none');
