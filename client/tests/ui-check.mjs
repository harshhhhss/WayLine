/**
 * UI verification for Wayline / AI-Trip-Planner.
 *
 * The trip is SEEDED into the Recent-trips localStorage store rather than
 * produced by Gemini, because GEMINI_API_KEY is empty. That exercises every
 * check asked for - remove a stop, Add to Day N, Copy as text, Print, Recent
 * trips after reload - since all of those run client-side or through
 * /api/trips/reschedule, none of which touch Gemini.
 */

// `@playwright/test` re-exports the browser launchers, so the harness
// needs no separate `playwright` dependency on top of the test runner.
import { readFile } from 'node:fs/promises';

import { chromium } from '@playwright/test';

// Overridable so CI can point at a preview build on another port.
const UI = process.env.WAYLINE_UI_URL || 'http://localhost:5173';
const STORAGE_KEY = 'wayline.recentTrips';
const LEGACY_STORAGE_KEY = 'wayline-recent-trips';

const results = [];
const record = (name, pass, evidence) => {
  results.push({ name, pass, evidence });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}\n      ${evidence}`);
};

/* ------------------------------------------------------------------ *
 * A realistic 3-day Kyoto trip, in the shape RecentTrips stores.
 * ------------------------------------------------------------------ */

const stop = (order, name, category, lat, lng, startTime, endTime, startMin, endMin, geoStatus, extra = {}) => ({
  type: 'stop',
  order,
  name,
  category,
  lat,
  lng,
  durationMin: endMin - startMin,
  priority: 4,
  estCost: 500,
  description: `${name} in Kyoto.`,
  travelFromPrevMin: order === 1 ? 0 : 10,
  startTime,
  endTime,
  startMin,
  endMin,
  servesLunch: false,
  geo: { status: geoStatus, provider: 'nominatim', movedKm: 0.05, matchedName: name },
  ...extra,
});

const day = (n, stops, endTime, endMin) => ({
  day: n,
  city: 'Kyoto',
  date: `2026-12-${19 + n}`,
  stops,
  endTime,
  endMin,
  totalTravelMin: 20,
  totalCost: stops.reduce((s, x) => s + (x.estCost ?? 0), 0),
  distanceKm: 6.2,
  lunch: null,
  cityIndex: 0,
});

const TRIP = {
  id: null,
  savedAt: new Date().toISOString(),
  destination: 'Kyoto',
  days: 3,
  budget: 'medium',
  pace: 'balanced',
  interests: ['Food', 'History'],
  travellers: 2,
  startDate: '2026-12-20',
  endDate: '2026-12-22',
  origin: '',
  budgetPerPerson: null,
  summary: { totalStops: 5, totalCost: 2500, totalDistanceKm: 18.6, totalTravelMin: 60 },
  cities: [
    {
      index: 0,
      name: 'Kyoto',
      days: 3,
      anchor: { lat: 35.0116, lng: 135.7681 },
      firstDay: 1,
      lastDay: 3,
      startDate: '2026-12-20',
      endDate: '2026-12-22',
    },
  ],
  travelLegs: [],
  cost: null,
  meta: {
    saved: false,
    geocoding: { total: 6, confirmed: 4, corrected: 1, unconfirmed: 1, unchecked: 0, verified: 5 },
  },
  itinerary: {
    days: [
      day(1, [
        stop(1, 'Kinkaku-ji', 'Temple', 35.0395, 135.7295, '09:00', '10:15', 540, 615, 'confirmed', { localName: '金閣寺' }),
        stop(2, 'Ryoan-ji', 'Temple', 35.0345, 135.7183, '10:25', '11:25', 625, 685, 'confirmed', { localName: 'Ryoan-ji' }),
      ], '11:25', 685),
      day(2, [
        stop(1, 'Fushimi Inari Taisha', 'Shrine', 34.9672, 135.7734, '09:00', '11:00', 540, 660, 'confirmed'),
        stop(2, 'Nijo Castle', 'History', 35.0142, 135.7481, '11:10', '12:40', 670, 760, 'corrected'),
      ], '12:40', 760),
      day(3, [
        stop(1, 'Kiyomizu-dera', 'Temple', 34.9949, 135.785, '09:00', '10:45', 540, 645, 'confirmed'),
      ], '10:45', 645),
    ],
    unscheduled: [
      {
        type: 'stop',
        name: 'Zzzqqq Imaginary Temple',
        localName: 'Zzzqqq Kapelle',
        category: 'Temple',
        lat: 35.01,
        lng: 135.77,
        durationMin: 60,
        priority: 2,
        estCost: 0,
        description: 'An invented place the geocoder could not find.',
        reason: 'No day had enough remaining time',
        geo: { status: 'unconfirmed', provider: 'geocoder', movedKm: null, matchedName: '' },
      },
    ],
  },
};

/* ------------------------------------------------------------------ */

const browser = await chromium.launch();
const context = await browser.newContext({
  permissions: ['clipboard-read', 'clipboard-write'],
});
const page = await context.newPage();

const consoleErrors = [];
const pageErrors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => pageErrors.push(err.message));
page.on('requestfailed', (req) => {
  // Map tiles failing is expected and handled.
  if (/tile\.openstreetmap|openstreetmap\.org/.test(req.url())) return;

  /*
   * ERR_ABORTED is the CLIENT cancelling, not the server failing. Navigating
   * away mid-load aborts whatever lazy images were still in flight, which is
   * normal browser behaviour and happens every time this harness reloads the
   * landing page. Real network failures report ERR_FAILED, ERR_TIMED_OUT,
   * ERR_NAME_NOT_RESOLVED and friends, so filtering only the aborts keeps the
   * signal without hiding anything.
   */
  const why = req.failure()?.errorText || '';
  if (why.includes('ERR_ABORTED')) return;

  consoleErrors.push(`requestfailed ${req.url()} :: ${why}`);
});

try {
  /* ---------------- 0. Legacy storage migrates in a real browser ----- */
  {
    const legacyContext = await browser.newContext();
    const legacyPage = await legacyContext.newPage();
    await legacyPage.addInitScript(
      ([legacyKey, trip]) => {
        try {
          window.localStorage.setItem(legacyKey, JSON.stringify([trip]));
        } catch {
          /* nothing we can do from here */
        }
      },
      [LEGACY_STORAGE_KEY, TRIP]
    );
    await legacyPage.goto(UI, { waitUntil: 'domcontentloaded' });
    await legacyPage.waitForTimeout(1200);

    const after = await legacyPage.evaluate(
      ([newKey, legacyKey]) => ({
        newLen: (window.localStorage.getItem(newKey) || '').length,
        legacyLeft: window.localStorage.getItem(legacyKey),
      }),
      [STORAGE_KEY, LEGACY_STORAGE_KEY]
    );
    const stillListed = await legacyPage
      .getByRole('heading', { name: 'Recent trips' })
      .isVisible()
      .catch(() => false);

    record(
      'a pre-Wayline Recent trips list survives the rename',
      after.newLen > 100 && after.legacyLeft === null && stillListed,
      `migrated ${after.newLen} chars onto ${STORAGE_KEY}; legacy key removed=` +
        `${after.legacyLeft === null}; still shown in the UI=${stillListed}`
    );
    await legacyContext.close();
  }

  // Seed BEFORE the page's own scripts run.
  //
  // Writing via page.evaluate after load is a race: the app's own
  // localStorage effect fires on mount and overwrote the seed, so the reload
  // then read an empty list. addInitScript runs on every navigation before any
  // page script, so React's first render already sees the trip.
  await page.addInitScript(
    ([key, trip]) => {
      try {
        window.localStorage.setItem(key, JSON.stringify([trip]));
      } catch {
        /* nothing we can do from here */
      }
    },
    [STORAGE_KEY, TRIP]
  );
  await page.goto(UI, { waitUntil: 'domcontentloaded' });

  /* ---------------- 1. Recent trips survives a reload ---------------- */
  const recentVisible = await page
    .getByRole('heading', { name: 'Recent trips' })
    .isVisible()
    .catch(() => false);
  const recentText = recentVisible
    ? await page.locator('.recent-open').first().innerText()
    : '';
  record(
    'Recent trips present after a page reload',
    recentVisible && /Kyoto/.test(recentText),
    recentVisible ? `visible, first entry: ${recentText.replace(/\n/g, ' | ')}` : 'heading not found'
  );

  // Open the seeded trip.
  await page.locator('.recent-open').first().click();
  /*
   * The canvas trip page shows ONE day at a time, with the other days as
   * tabs - a day is about fifteen hundred pixels of rows, so a board of
   * three means always scrolling past days you are not editing. The tabs
   * double as the drop targets for moving a stop between days.
   */
  await page.waitForSelector('[data-testid="day-panel"]', { timeout: 15000 });

/* ---------------- 7. localName shown beside the name -------------- */
  /*
   * Walk the day tabs and collect from each panel in turn. With one day
   * visible, asking the current panel alone would pass or fail on which
   * day the seeded trip happened to put Kinkaku-ji on.
   */
  const localNames = [];
  let kinkakuRow = '';
  let styling = null;

  const dayTabCount = await page.locator('[data-testid="day-tab"]').count();
  for (let i = 0; i < dayTabCount; i += 1) {
    await page.locator('[data-testid="day-tab"]').nth(i).click();
    await page.waitForTimeout(200);

    localNames.push(
      ...(await page
        .locator('[data-testid="day-panel"] [data-testid="local-name"]')
        .allInnerTexts())
    );

    /*
     * Read the row and its styling WHILE its day is on screen. Doing it
     * after the walk read whichever day happened to be last - and the
     * seeded trip's last day is empty, so everything came back blank.
     */
    if (!kinkakuRow) {
      kinkakuRow = await page
        .locator('[data-testid="stop-row"]', { hasText: 'Kinkaku-ji' })
        .first()
        .innerText()
        .catch(() => '');
    }

    if (!styling) {
      styling = await page
        // Scoped to a stop ROW. The first `local-name` on the page is
        // now in the set-aside list, and this check is about how the
        // local script sits beside a place name.
        .locator('[data-testid="stop-row"] [data-testid="local-name"]')
        .first()
        .evaluate((el) => {
          const own = window.getComputedStyle(el);
          const parent = window.getComputedStyle(el.parentElement);
          return {
            size: parseFloat(own.fontSize),
            parentSize: parseFloat(parent.fontSize),
            colour: own.color,
            parentColour: parent.color,
          };
        })
        .catch(() => null);
    }
  }

  // Back to Day 1, so every later check runs against a day with stops.
  await page.locator('[data-testid="day-tab"]').first().click();
  await page.waitForSelector('[data-testid="stop-row"]', { timeout: 10000 });

  // Shown when it differs, suppressed when it is the same as the English name.
  const showsDifferent = localNames.some((t) => t.includes('金閣寺'));
  const hidesIdentical = !localNames.some((t) => t.includes('Ryoan-ji'));

  // (read inside the day walk above, while each day was on screen)

  record(
    'localName is shown beside the place name as small muted text',
    showsDifferent &&
      hidesIdentical &&
      Boolean(styling) &&
      styling.size < styling.parentSize &&
      styling.colour !== styling.parentColour,
    `rendered: [${localNames.join(', ')}]; Kinkaku-ji row reads "${kinkakuRow
      .split('\n')
      .join(' ')}"; ` +
      (styling
        ? `font ${styling.size}px vs ${styling.parentSize}px, colour ${styling.colour} vs ${styling.parentColour}`
        : 'no styling read')
  );

  const unschedLocal = await page
    .locator('[data-testid="unscheduled-list"] [data-testid="local-name"]')
    .allInnerTexts()
    .catch(() => []);
  record(
    'localName is shown in the Unscheduled list too',
    unschedLocal.some((t) => t.includes('Zzzqqq Kapelle')),
    `rendered: [${unschedLocal.join(', ')}]`
  );

  /* ---------------- 2. Removing a stop re-times the day -------------- */
  const dayEndBefore = await page.locator('[data-testid="day-end"]').first().innerText();
  const stopsBefore = await page.locator('[data-testid="stop-name"]').allInnerTexts();

  await page.locator('[data-testid="stop-remove"]').first().click();
  // Wait for the reschedule round trip to settle.
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-testid="stop-name"]').length < n,
    stopsBefore.length,
    { timeout: 20000 }
  );

  const stopsAfter = await page.locator('[data-testid="stop-name"]').allInnerTexts();
  const dayEndAfter = await page.locator('[data-testid="day-end"]').first().innerText();
  const firstStart = await page.locator('[data-testid="stop-start"]').first().innerText();

  record(
    'Removing a stop re-times the day',
    stopsAfter.length === stopsBefore.length - 1 &&
      dayEndAfter !== dayEndBefore &&
      firstStart === '09:00',
    `stops ${stopsBefore.length}->${stopsAfter.length}; "${dayEndBefore.trim()}" -> ` +
      `"${dayEndAfter.trim()}"; first stop still starts ${firstStart}`
  );

  /* ---------------- 3. Add to Day N from Unscheduled ----------------- */
  await page.waitForSelector('[data-testid="unscheduled-list"]', { timeout: 15000 });
  const unschedBefore = await page.locator('[data-testid="unscheduled-list"] > li').count();
  const addButtons = await page.locator('[data-testid="add-to-day"]').allInnerTexts();

  await page.locator('[data-testid="add-to-day"]', { hasText: 'Day 1' }).first().click();
  await page.waitForFunction(
    (n) =>
      document.querySelectorAll('[data-testid="unscheduled-list"] > li').length < n,
    unschedBefore,
    { timeout: 20000 }
  );

  const unschedAfter = await page.locator('[data-testid="unscheduled-list"] > li').count();
  const stopsAfterAdd = await page.locator('[data-testid="stop-name"]').allInnerTexts();

  record(
    'Add to Day N works from the Unscheduled list',
    unschedAfter === unschedBefore - 1 &&
      stopsAfterAdd.length === stopsAfter.length + 1 &&
      stopsAfterAdd.includes('Zzzqqq Imaginary Temple'),
    `buttons offered: [${addButtons.join(', ')}]; unscheduled ${unschedBefore}->${unschedAfter}; ` +
      `day 1 stops ${stopsAfter.length}->${stopsAfterAdd.length} (${stopsAfterAdd.join(', ')})`
  );

  /* ========================================================= *
   * PHASE B: the trip page features
   * ========================================================= */

  /* ---- verification score and per-stop provenance ---- */
  const scoreText = await page
    .locator('[data-testid="verification-score"]')
    .innerText()
    .catch(() => '');

  const provBadge = page
    .locator('[data-testid="stop-row"] button[aria-label*="checked"]')
    .first();
  await provBadge.click();
  await page.waitForTimeout(350);

  const popover = await page
    .locator('[data-radix-popper-content-wrapper]')
    .last()
    .innerText()
    .catch(() => '');
  const osmLink = await page.locator('a[href*="openstreetmap.org/?mlat="]').count();
  await page.keyboard.press('Escape');

  record(
    'the verification score is backed by a per-stop provenance popover',
    /*
     * "14 of 15", not "14". The denominator moved into the score itself
     * when it moved to the rail: a bare numerator next to a bar is a
     * percentage you have to reconstruct, and the fraction is the form
     * that cannot flatter.
     */
    /^\d+\s+of\s+\d+$/.test(scoreText.trim()) &&
      /Checked against/i.test(popover) &&
      /Counts towards/i.test(popover) &&
      /Opening hours/i.test(popover) &&
      osmLink > 0,
    `score="${scoreText.trim()}"; names the gazetteer=${/Checked against/i.test(popover)}; ` +
      `says whether it counts=${/Counts towards/i.test(popover)}; ` +
      `discloses what is NOT checked=${/Opening hours/i.test(popover)}; links to OSM=${osmLink > 0}`
  );

  /* ---- lock, and its effect on dragging ---- */
  const lock = page.locator('[data-testid="lock-toggle"]').first();
  const lockedBefore = await lock.getAttribute('aria-pressed');
  await lock.click();
  await page.waitForTimeout(250);
  const lockedAfter = await lock.getAttribute('aria-pressed');
  const handleDisabled = await page
    .locator('[data-testid="stop-row"]')
    .first()
    .locator('[data-testid="drag-handle"]')
    .isDisabled();
  const regenLabel = await page.locator('[data-testid="regenerate"]').innerText();

  record(
    'locking a stop marks it kept and stops it being dragged',
    lockedBefore === 'false' &&
      lockedAfter === 'true' &&
      handleDisabled &&
      /1 kept/.test(regenLabel),
    `aria-pressed ${lockedBefore} -> ${lockedAfter}; drag handle disabled=${handleDisabled}; ` +
      `regenerate reads "${regenLabel.replace(/\s+/g, ' ').trim()}"`
  );
  await lock.click();
  await page.waitForTimeout(150);

  /* ---- drag and drop is keyboard operable ---- */
  const handle = page.locator('[data-testid="drag-handle"]').first();
  const handleTag = await handle.evaluate((el) => el.tagName);
  const handleLabel = await handle.getAttribute('aria-label');
  await handle.focus();
  const focusedTestId = await page.evaluate(
    () => document.activeElement?.getAttribute('data-testid')
  );

  record(
    'stops can be moved by keyboard, not only by mouse',
    handleTag === 'BUTTON' &&
      focusedTestId === 'drag-handle' &&
      /arrow keys/i.test(handleLabel || ''),
    `handle is a <${handleTag.toLowerCase()}>; focusable=${focusedTestId === 'drag-handle'}; ` +
      `label explains how: "${handleLabel}"`
  );

  /* ---- why this order ---- */
  const whyText = await page
    .locator('[data-testid="why-this-order"]')
    .innerText()
    .catch(() => '');

  record(
    'the plan explains its own ordering, with the basis stated',
    whyText.length > 0 &&
      (/saves/i.test(whyText) ||
        /already the shortest/i.test(whyText) ||
        /too few stops/i.test(whyText) ||
        // A trip saved before `suggestedIndex` was carried has no
        // baseline to compare against. That is a fourth honest answer,
        // and it must not be dressed up as one of the other three.
        /nothing to compare with/i.test(whyText)) &&
      /straight-line/i.test(whyText),
    `panel says: "${whyText.replace(/\s+/g, ' ').slice(0, 150)}"`
  );

  /* ---- best base ---- */
  const baseText = await page
    .locator('[data-testid="best-base"]')
    .innerText()
    .catch(() => '');

  record(
    'the stay recommendation names a real stop and states its basis',
    /stay near/i.test(baseText) &&
      /estimate/i.test(baseText) &&
      /not a hotel recommendation/i.test(baseText),
    `panel says: "${baseText.replace(/\s+/g, ' ').slice(0, 160)}"`
  );

  /* ---- rain plan ---- */
  const rainText = await page
    .locator('[data-testid="rain-plan"]')
    .innerText()
    .catch(() => '');
  const rainToggle = page.locator('[data-testid="rain-plan-toggle"]');
  let rainDiffRows = 0;
  if (await rainToggle.count()) {
    await rainToggle.click();
    await page.waitForTimeout(300);
    rainDiffRows = await page.locator('[data-testid="rain-plan-diff"] li').count();
  }

  record(
    'the rain plan shows a diff and never claims to be a forecast',
    /not a forecast/i.test(rainText) &&
      /does not check the weather/i.test(rainText) &&
      (rainDiffRows > 0 ||
        /under cover|nothing indoors|too few/i.test(rainText)),
    `says "not a forecast"=${/not a forecast/i.test(rainText)}; diff rows=${rainDiffRows}; ` +
      `"${rainText.replace(/\s+/g, ' ').slice(0, 110)}"`
  );

  /* ---- show to driver ---- */
  await page.getByRole('button', { name: /show to driver/i }).click();
  await page.waitForSelector('[data-testid="driver-card"]', { timeout: 8000 });

  const driverLocal = await page
    .locator('[data-testid="driver-local-name"]')
    .innerText();
  const driverSize = await page
    .locator('[data-testid="driver-local-name"]')
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const driverText = await page.locator('[data-testid="driver-card"]').innerText();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  record(
    'the driver card shows the local name large, with coordinates as a fallback',
    driverSize >= 28 &&
      driverLocal.length > 0 &&
      /\d+\.\d{4,}/.test(driverText) &&
      /offline/i.test(driverText),
    `local name "${driverLocal}" at ${driverSize}px; coordinates shown=${/\d+\.\d{4,}/.test(driverText)}; ` +
      `states it works offline=${/offline/i.test(driverText)}`
  );

  /**
   * Stops across the WHOLE trip, read from the day tabs.
   *
   * The canvas trip page shows one day at a time, so counting rows
   * counts one day. Each tab carries its own count on `data-stops`, so
   * the trip-wide figure is available without opening every day.
   *
   * The attribute, not the tab's TEXT. "Day 1" and "3 stops" are two
   * spans with no whitespace between them, so `textContent` reads
   * "Day 13 stops" and a `(\d+)\s+stops?` match returns 13. A live
   * three-day Lisbon trip of 14 stops counted as 74 that way, and the
   * conservation assertion below would then have compared nonsense to
   * a real number.
   */
  const tripStopCount = () =>
    page.$$eval('[data-testid="day-tab"]', (tabs) =>
      tabs.reduce((sum, tab) => sum + Number(tab.dataset.stops || 0), 0)
    );

  /* ---- tweak by text: preview, diff, keep, undo ---- */
  const stopsBeforeTweak = await tripStopCount();

  await page.locator('[data-testid="tweak-input"]').fill('remove Fushimi Inari Taisha');
  await page.locator('[data-testid="tweak-submit"]').click();
  await page.waitForSelector('[data-testid="tweak-diff"]', { timeout: 40000 });

  const diffText = await page.locator('[data-testid="tweak-diff"]').innerText();
  const stopsDuringPreview = await tripStopCount();

  await page.locator('[data-testid="tweak-keep"]').click();
  await page
    .waitForFunction(
      (n) =>
        [...document.querySelectorAll('[data-testid="day-tab"]')].reduce(
          (sum, tab) => sum + Number(tab.dataset.stops || 0),
          0
        ) < n,
      stopsBeforeTweak,
      { timeout: 25000 }
    )
    .catch(() => null);
  const stopsAfterKeep = await tripStopCount();

  record(
    'a text tweak previews as a diff and changes nothing until it is kept',
    /remove/i.test(diffText) &&
      stopsDuringPreview === stopsBeforeTweak &&
      stopsAfterKeep === stopsBeforeTweak - 1,
    `diff said "${diffText.replace(/\s+/g, ' ').slice(0, 90)}"; during preview the plan was ` +
      `unchanged (${stopsBeforeTweak} -> ${stopsDuringPreview}); after keeping: ${stopsAfterKeep}`
  );

  await page.locator('[data-testid="tweak-undo"]').click();
  await page
    .waitForFunction(
      (n) =>
        [...document.querySelectorAll('[data-testid="day-tab"]')].reduce(
          (sum, tab) => sum + Number(tab.dataset.stops || 0),
          0
        ) === n,
      stopsBeforeTweak,
      { timeout: 25000 }
    )
    .catch(() => null);
  const stopsAfterUndo = await tripStopCount();

  record(
    'undo restores the plan, with no network round trip of its own',
    stopsAfterUndo === stopsBeforeTweak,
    `stops ${stopsAfterKeep} -> ${stopsAfterUndo} after undo (was ${stopsBeforeTweak} before the tweak)`
  );

  /* ---- pace re-optimization: re-sorts, loses nothing, re-checks nothing ---- */
  const paceStopsBefore = await tripStopCount();
  const paceAsideBefore = await page
    .locator('[data-testid="unscheduled-list"] > li')
    .count();
  const scoreBeforePace = await page
    .locator('[data-testid="verification-score"]')
    .innerText();

  const slower = page.locator('[data-testid="pace-slower"]');
  const slowerEnabled = (await slower.count()) > 0 && (await slower.isEnabled());

  let paceStopsAfter = paceStopsBefore;
  let paceAsideAfter = paceAsideBefore;
  let scoreAfterPace = scoreBeforePace;

  if (slowerEnabled) {
    await slower.click();
    await page.waitForTimeout(2500);
    paceStopsAfter = await tripStopCount();
    paceAsideAfter = await page
      .locator('[data-testid="unscheduled-list"] > li')
      .count();
    scoreAfterPace = await page
      .locator('[data-testid="verification-score"]')
      .innerText();
  }

  record(
    'a slower pace sets stops aside without losing or re-checking any',
    slowerEnabled
      ? // Nothing is destroyed: whatever left the days arrived in the
        // set-aside list.
        paceStopsBefore - paceStopsAfter === paceAsideAfter - paceAsideBefore &&
        // And no badge moved, because no model or geocoder was called.
        scoreAfterPace.trim() === scoreBeforePace.trim()
      : // A trip already at the slowest pace legitimately offers nothing
        // to slow down, and the button says so rather than pretending.
        Boolean(await slower.getAttribute('title')),
    slowerEnabled
      ? `stops ${paceStopsBefore}->${paceStopsAfter}, set aside ` +
        `${paceAsideBefore}->${paceAsideAfter}; verification "${scoreBeforePace.trim()}" ` +
        `-> "${scoreAfterPace.trim()}"`
      : `already at the slowest pace; button explains why: ` +
        `"${await slower.getAttribute('title')}"`
  );

  /* ---- map and rows are two views of one thing ---- */
  const firstRow = page.locator('[data-testid="stop-row"]').first();
  const borderBefore = await firstRow.evaluate(
    (el) => window.getComputedStyle(el).borderTopColor
  );

  await firstRow.hover();
  await page.waitForTimeout(400);

  const borderAfter = await firstRow.evaluate(
    (el) => window.getComputedStyle(el).borderTopColor
  );
  const pinLit = await page.locator('.map-pin-wrapper.is-active').count();

  // And the other direction: hovering a pin lights its row.
  await page.locator('.map-pin').first().hover();
  await page.waitForTimeout(400);
  /*
   * Counted against the RESTING colour captured above, not against the
   * other rows. A day with one stop has no other rows to compare with,
   * and a comparison that needs two rows is not testing the feature.
   */
  const litRows = await page
    .locator('[data-testid="stop-row"]')
    .evaluateAll(
      (rows, resting) =>
        rows.filter(
          (el) => window.getComputedStyle(el).borderTopColor !== resting
        ).length,
      borderBefore
    );

  record(
    'hovering a row lights its map pin, and hovering a pin lights its row',
    borderAfter !== borderBefore && pinLit === 1 && litRows >= 1,
    `row border ${borderBefore} -> ${borderAfter}; pins lit by the row=${pinLit}; ` +
      `rows lit by the pin=${litRows}`
  );

  /* ---------------- 4. Copy as text -> clipboard --------------------- */
  await page.getByRole('button', { name: /Copy as text/i }).click();
  await page.waitForTimeout(400);
  let clip = '';
  try {
    clip = await page.evaluate(() => navigator.clipboard.readText());
  } catch (err) {
    clip = `__READ_FAILED__ ${err.message}`;
  }

  const clipOk =
    clip.includes('Kyoto') &&
    /DAY 1/.test(clip) &&
    /DAY 3/.test(clip) &&
    /Places verified/.test(clip);

  record(
    'Copy as text puts the itinerary on the clipboard',
    clipOk,
    clipOk
      ? `${clip.length} chars; first line "${clip.split('\n')[0]}"; contains DAY 1..DAY 3 and the verification tally`
      : `clipboard content unexpected: ${clip.slice(0, 160)}`
  );

  /* ---------------- 5. Print view shows every day -------------------- */
  // window.print() would block on a dialog in headless, so it is stubbed to
  // confirm the button calls it; the view itself is checked via print media.
  await page.evaluate(() => {
    window.__printCalled = 0;
    window.print = () => {
      window.__printCalled += 1;
    };
  });
  await page.getByRole('button', { name: /^🖨 Print$|Print/i }).first().click();
  const printCalled = await page.evaluate(() => window.__printCalled);

  await page.emulateMedia({ media: 'print' });
  const printVisible = await page.locator('.print-itinerary').isVisible();
  const printDays = await page.locator('.print-itinerary .print-day h3').allInnerTexts();
  const stepperHidden = !(await page.locator('.stepper').isVisible());
  const mapHidden = !(await page.locator('.day-map').first().isVisible().catch(() => false));
  await page.emulateMedia({ media: 'screen' });

  const dayHeadings = printDays.filter((t) => /^Day \d/.test(t));
  record(
    'Print opens the print view with all days',
    printCalled === 1 && printVisible && dayHeadings.length === 3 && stepperHidden,
    `window.print() called ${printCalled}x; print view visible=${printVisible}; ` +
      `day headings=[${dayHeadings.map((d) => d.split('·')[0].trim()).join(', ')}]; ` +
      `stepper hidden=${stepperHidden}, map hidden=${mapHidden}`
  );

  /* ---------------- 6. Recent trips after another reload ------------- */
  await page.reload({ waitUntil: 'domcontentloaded' });
  const stillThere = await page
    .getByRole('heading', { name: 'Recent trips' })
    .isVisible()
    .catch(() => false);
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
  record(
    'Recent trips persists across a second reload',
    stillThere && Boolean(raw) && raw.includes('Kyoto'),
    `heading visible=${stillThere}; localStorage holds ${raw ? raw.length : 0} chars`
  );
/* ---------------- 9. Wayline branding ------------------------------ */
  // The brand lives in the nav wordmark; the hero h1 is the tagline itself.
  const pageTitle = await page.title();
  const h1 = await page.locator('h1').first().innerText();
  const wordmark = await page
    .locator('.wayline-name')
    .first()
    .innerText()
    .catch(() => '');
  // The tagline is the hero headline and appears exactly once: repeating it
  // in the nav read as a mistake, so the nav carries the wordmark alone.
  const navTaglines = await page.locator('header .wayline-tagline-inline').count();
  const logoCount = await page.locator('svg.wayline-logo').count();
  const bodyText = await page.locator('body').innerText();
  const emojiLogo = /🧭/.test(bodyText);
  const taglineOccurrences = (
    bodyText.match(/Plan the route\.\s*Check the facts\./g) ?? []
  ).length;

  record(
    'the product presents itself as Wayline, with no old name or emoji logo',
    /Wayline/.test(pageTitle) &&
      wordmark.trim() === 'Wayline' &&
      navTaglines === 0 &&
      /Plan the route\./.test(h1) &&
      // TWO occurrences now, by design: the hero headline and the
      // footer's brand line, both in the approved canvas. What must
      // still never happen is the nav repeating it, which `navTaglines`
      // above checks.
      taglineOccurrences >= 1 &&
      taglineOccurrences <= 2 &&
      logoCount > 0 &&
      !emojiLogo &&
      !/AI Trip Planner/i.test(bodyText),
    `title "${pageTitle}"; wordmark "${wordmark}"; nav taglines=${navTaglines}; ` +
      `hero h1 "${h1.replace(/\s+/g, ' ').trim()}"; tagline appears ${taglineOccurrences}x; ` +
      `svg logo marks=${logoCount}; emoji logo=${emojiLogo}; ` +
      `old name on screen=${/AI Trip Planner/i.test(bodyText)}`
  );

  /* ---------------- 12. Polish pass regressions --------------------- */
  /*
   * The date picker now opens from its cell in the search row rather
   * than sitting open on the page - the canvas's row is a summary you
   * edit. Open it first, then the assertion below is unchanged: exactly
   * one range picker, and no native date inputs.
   */
  await page.getByRole('button', { name: /start date/i }).first().click();
  await page.waitForTimeout(250);
  const dateTrigger = await page.locator('.drp-trigger').count();
  const nativeDates = await page.locator('#plan input[type="date"]').count();
  /*
   * The traveller stepper is behind its cell too, for the same reason as
   * the date picker: the canvas's search row is a summary you edit, not
   * a form with every control mounted at once. Open it, then count.
   */
  await page.getByRole('button', { name: /travellers and budget/i }).first().click();
  await page.waitForTimeout(250);
  const stepper = await page.locator('.nstep').count();
  // The sample itinerary card that used to carry these moved: the redesign
  // replaced it with the "Why you can trust the plan" section, where the
  // same two facts live - an "Example" label so nothing reads as live data,
  // and the verification states shown as distinct badges. Same assertion,
  // new home.
  /*
   * The "Example" chip and the three outcome badges moved into the
   * canvas's "What the labels on each stop mean" table, which states
   * the same two facts: these are samples rather than live data, and
   * there are distinct verification states. Same assertion, new home.
   */
  const sampleTag = await page
    .locator('[data-testid="sample-trip"]')
    .first()
    .innerText()
    .catch(() => '');
  const sampleBadges = await page.locator('#labels dt span').count();
  const ctaDisabled = await page
    .locator('button[type="submit"]')
    .first()
    .isDisabled();
  const blockedHint = await page
    .locator('#plan-blocked')
    .innerText()
    .catch(() => '');

  record(
    'the landing polish holds: one date field, a stepper, a sample card, a blocked CTA',
    dateTrigger === 1 &&
      nativeDates === 0 &&
      stepper === 1 &&
      /confirmed/i.test(sampleTag) &&
      sampleBadges >= 4 &&
      ctaDisabled &&
      /Enter a destination/i.test(blockedHint),
    `range triggers=${dateTrigger}; native date inputs=${nativeDates}; ` +
      `number steppers=${stepper}; sample tag="${sampleTag}"; sample badges=${sampleBadges}; ` +
      `CTA disabled=${ctaDisabled}; hint="${blockedHint}"`
  );

  /* ---------------- 10. Landing: search card and examples ------------ */
  const heroCard = await page.locator('#plan').isVisible().catch(() => false);
  const destInput = await page.locator('input[role="combobox"]').isVisible().catch(() => false);
  /*
   * The canvas has no "How Wayline works" trio. Its equivalent is the
   * four-point trust strip, which makes the same promises - checked on
   * the map, shorter routes, costs labelled as estimates, photos
   * credited. The assertion still asks "does the page explain what it
   * does", against the section that now does it.
   */
  const steps = await page
    .locator('[data-testid="trust-point"]')
    .allInnerTexts()
    .catch(() => []);
  const examples = await page
    .locator('[data-testid="sample-trip"]')
    .allInnerTexts()
    .catch(() => []);
  const chips = await page.locator('[data-testid="interest-chip"]').count();

  record(
    'the landing page offers the search card, the three steps and examples',
    heroCard &&
      destInput &&
      steps.length === 4 &&
      examples.length >= 2 &&
      chips === 6,
    `search card=${heroCard}; destination combobox=${destInput}; ` +
      `steps=[${steps.join(', ')}]; examples=[${examples.join(', ')}]; interest chips=${chips}`
  );

  /* ------------- 11. Autocomplete: live, else recorded -------------- */
  /*
   * This check drives a LIVE third party, and that made it unfixably
   * flaky: Nominatim allows roughly one request a second per source and
   * refuses the rest, and a CI runner shares its egress address with
   * every other job on the host. It failed on every CI run for a reason
   * no change to this repository could affect.
   *
   * So: try live, and if nothing comes back, serve the request from a
   * recorded response and run the SAME assertions. Nothing is skipped
   * and nothing is weakened - what is being tested here is our
   * combobox, not Nominatim's uptime. The evidence line names the
   * source, so a fixture run can never read as a live one.
   */
  const RECORDED_SUGGEST = JSON.parse(
    await readFile(new URL('./fixtures/places-suggest.json', import.meta.url), 'utf8')
  );

  const dest = page.locator('input[role="combobox"]').first();
  await dest.click();
  /*
   * "kyot", not "kyo".
   *
   * There are real places NAMED "Kyo", so with some geocoders the typed
   * text and the committed suggestion are the same four letters - and the
   * assertion "committing a suggestion replaces what you typed" then fails
   * on a perfectly working autocomplete. One more letter makes the probe
   * discriminating without changing what it is testing.
   */
  await dest.fill('kyot');
  await page
    .waitForSelector('.dest-option', { timeout: 20000 })
    .catch(() => null);

  let options = await page.locator('.dest-option .dest-option-name').allInnerTexts();
  let typed = 'kyot';

  let source = 'live geocoder';

  if (!options.length) {
    /*
     * The live geocoder said nothing. Serve the recorded response and
     * carry on with the same assertions, rather than reporting a
     * failure that no change here could fix.
     *
     * Note the reload: the component has already rendered an empty
     * list for this query and will not re-request it, so the route has
     * to be in place before the page loads.
     */
    source = 'recorded fixture (live geocoder did not answer)';

    await page.route('**/api/places/suggest*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(RECORDED_SUGGEST),
      })
    );

    await page.goto(UI, { waitUntil: 'load' });
    const retryInput = page.locator('input[role="combobox"]').first();
    await retryInput.click();
    await retryInput.fill('lisbo');
    await page
      .waitForSelector('.dest-option', { timeout: 10000 })
      .catch(() => null);

    options = await page.locator('.dest-option .dest-option-name').allInnerTexts();
    typed = 'lisbo';
  }

  if (!options.length) {
    /*
     * Both paths empty means the component itself is not rendering a
     * list it was given, which IS our bug. Reported without throwing:
     * pressing Enter here would submit the form and navigate away,
     * taking every later check down with it.
     */
    record(
      'destination autocomplete returns real places and commits by keyboard',
      false,
      'no suggestions rendered from the live geocoder OR the recorded ' +
        'fixture - the combobox is not rendering options it was handed.'
    );
  } else {
    // Re-resolve: a fallback reloaded the page, so the handle taken
    // before it points at a detached element.
    const field = page.locator('input[role="combobox"]').first();
    await field.focus();

    // Keyboard: ArrowDown then Enter must commit the highlighted option.
    await field.press('ArrowDown');
    const activeDesc = await field.getAttribute('aria-activedescendant');
    await field.press('Enter');
    const committed = await field.inputValue();

    record(
      'destination autocomplete returns real places and commits by keyboard',
      Boolean(activeDesc) &&
        committed.length > 0 &&
        committed.toLowerCase() !== typed,
      `source=${source}; options=[${options.slice(0, 4).join(', ')}]; ` +
        `aria-activedescendant=${activeDesc}; committed value="${committed}"`
    );
  }

  /* ---------------- 13. Hero photograph actually decodes ------------ */
  // Reload to get back to a clean landing page: the autocomplete check above
  // left a destination committed in the field.
  await page.goto(UI, { waitUntil: 'load' });

  const heroImg = page.locator('section img').first();
  await heroImg.waitFor({ state: 'attached', timeout: 15000 }).catch(() => null);

  /*
   * Wait for the bytes, not just the element.
   *
   * `naturalWidth > 0` was being read the instant the <img> appeared, so
   * under load the check failed on an image that was merely still
   * downloading. Verified by loading the same page on its own: the hero
   * decodes to 1280px every time. This waits for the decode, which is what
   * the assertion was always about.
   */
  await page
    .waitForFunction(
      () => {
        const img = document.querySelector('section img');
        return img && img.complete && img.naturalWidth > 0;
      },
      { timeout: 20000 }
    )
    .catch(() => null);

  const heroState = await heroImg
    .evaluate((el) => ({
      src: el.currentSrc || el.src,
      complete: el.complete,
      // naturalWidth is 0 for an image that failed, whatever the src says.
      natural: el.naturalWidth,
      loading: el.loading,
      priority: el.getAttribute('fetchpriority'),
    }))
    .catch(() => null);

  record(
    'the hero photograph loads from Wikimedia and is not lazy',
    Boolean(heroState) &&
      heroState.natural > 0 &&
      /wikimedia\.org/.test(heroState.src) &&
      heroState.loading === 'eager' &&
      heroState.priority === 'high',
    heroState
      ? `decoded ${heroState.natural}px wide from ${heroState.src.slice(0, 72)}...; ` +
        `loading=${heroState.loading}, fetchpriority=${heroState.priority}`
      : 'no hero image element found'
  );

  /* ---------------- 14. Every photograph is credited ---------------- */
  const imgCount = await page.locator('img[src*="wikimedia"]').count();
  const credits = await page
    .locator('a[href*="commons.wikimedia.org/wiki/File:"]')
    .count();
  const licences = await page
    .locator('a[href*="creativecommons.org"]')
    .count();
  const lazyCards = await page.locator('img[src*="wikimedia"][loading="lazy"]').count();

  record(
    'every Wikimedia photograph carries an author and a licence, and the cards lazy-load',
    imgCount > 0 && credits >= imgCount && licences >= imgCount && lazyCards === imgCount - 1,
    `wikimedia images=${imgCount}; author links=${credits}; licence links=${licences}; ` +
      `lazy-loaded=${lazyCards} (the hero is deliberately eager)`
  );

  /* ---------------- 15. A dead image falls back to a colour block --- */
  {
    const blocked = await context.newPage();
    // Fail every Wikimedia image request, which is the real-world case of
    // Wikimedia being unreachable or rate-limiting us.
    await blocked.route('**://*.wikimedia.org/**', (route) => route.abort());
    await blocked.goto(UI, { waitUntil: 'load' });
    await blocked.waitForTimeout(800);

    const brokenImages = await blocked
      .locator('img[src*="wikimedia"]')
      .count();
    // The page must still be usable: headline, search bar and submit present.
    const headline = await blocked.locator('h1').first().innerText();
    const barVisible = await blocked.locator('#plan').isVisible();
    const comboVisible = await blocked
      .locator('input[role="combobox"]')
      .isVisible();
    const layoutShifted = await blocked.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );

    record(
      'with every photograph blocked the page still renders on colour blocks',
      brokenImages === 0 &&
        /Plan the route/.test(headline) &&
        barVisible &&
        comboVisible &&
        !layoutShifted,
      `broken <img> left on the page=${brokenImages}; headline intact=` +
        `${/Plan the route/.test(headline)}; search bar visible=${barVisible}; ` +
        `destination field visible=${comboVisible}; horizontal overflow=${layoutShifted}`
    );
    await blocked.close();
  }

  /* ------------- 16. The partner tabs are outbound links ------------ */
  /*
   * REPLACES the old "tabs switch intent" check.
   *
   * In the canvas, Hotels / Trains / Buses / Cabs are hand-offs to a
   * partner's own site, not panels of this form - Wayline has no
   * licensed fare data, so it links out rather than inventing prices.
   * The assertion is therefore about the thing that actually matters
   * now: they are real anchors, they open in a new tab, they carry
   * rel="noopener", and they say they leave the site.
   */
  const partnerTabs = await page.locator('[data-testid="partner-tab"]').all();
  const tabInfo = [];
  for (const tab of partnerTabs) {
    tabInfo.push(
      await tab.evaluate((el) => ({
        tag: el.tagName,
        href: el.getAttribute('href') || '',
        target: el.getAttribute('target'),
        rel: el.getAttribute('rel') || '',
        text: el.textContent.trim(),
      }))
    );
  }

  const noteShown = await page
    .getByText(/open the partner|partner.s own site/i)
    .first()
    .isVisible()
    .catch(() => false);

  record(
    'the partner tabs are real outbound links, safely opened and labelled',
    tabInfo.length === 4 &&
      tabInfo.every((t) => t.tag === 'A') &&
      tabInfo.every((t) => /^https:\/\//.test(t.href)) &&
      tabInfo.every((t) => t.target === '_blank') &&
      tabInfo.every((t) => t.rel.includes('noopener')) &&
      noteShown,
    `tabs=[${tabInfo.map((t) => t.text).join(', ')}]; all anchors=` +
      `${tabInfo.every((t) => t.tag === 'A')}; all https=` +
      `${tabInfo.every((t) => /^https:\/\//.test(t.href))}; ` +
      `all noopener=${tabInfo.every((t) => t.rel.includes('noopener'))}; ` +
      `"opens partner site" shown=${noteShown}`
  );

  /* ---------------- 16b. (retired) in-page intent tabs -------------- */
  const RETIRED_INTENT_TABS = true;
  if (!RETIRED_INTENT_TABS) {
  const tabNames = await page.locator('[role="tab"]').allInnerTexts();
  const firstSubmit = await page.locator('button[type="submit"]').first().innerText();
  await page.getByRole('tab', { name: /Stay/i }).click();
  await page.waitForTimeout(250);
  const staySubmit = await page.locator('button[type="submit"]').first().innerText();
  const stayTabSelected = await page
    .getByRole('tab', { name: /Stay/i })
    .getAttribute('aria-selected');
  // Switching tabs must not spawn a second date picker or a second field set.
  const triggersAfterSwitch = await page.locator('.drp-trigger').count();
  const combosAfterSwitch = await page.locator('input[role="combobox"]').count();

  record(
    'the search tabs change the intent without duplicating the form',
    tabNames.length === 3 &&
      stayTabSelected === 'true' &&
      staySubmit !== firstSubmit &&
      triggersAfterSwitch === 1 &&
      combosAfterSwitch === 1,
    `tabs=[${tabNames.map((t) => t.trim()).join(', ')}]; submit "${firstSubmit.trim()}" -> ` +
      `"${staySubmit.trim()}"; date pickers=${triggersAfterSwitch}; combobox=${combosAfterSwitch}`
  );

  }

} catch (err) {
  record('harness completed without throwing', false, `${err.name}: ${err.message}`);
} finally {
  console.log('\n--- console errors ---');
  console.log(consoleErrors.length ? consoleErrors.join('\n') : '(none)');
  console.log('--- uncaught page errors ---');
  console.log(pageErrors.length ? pageErrors.join('\n') : '(none)');

  console.log('\n--- summary ---');
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(`${results.length - failed}/${results.length} checks passed`);

  await browser.close();
  process.exit(failed ? 1 : 0);
}
