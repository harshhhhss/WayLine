/**
 * The Wikimedia photo service.
 *
 * Two behaviours here are load-bearing and worth stating up front, because
 * both are easy to regress into something that looks fine on screen.
 *
 * THE LICENCE GATE. Being on Wikipedia does not make an image reusable. The
 * gate is an allow-list, so an unrecognised licence must fail CLOSED - a new
 * non-free tag appearing on Commons should cost us a photograph, not get us
 * publishing a file we have no right to. "cc by-nc-sa" is the trap: it starts
 * with the permitted "cc by" prefix and must still be rejected.
 *
 * THE WIDTH BUCKETS. Commons snaps a thumbnail request UP to a standard size
 * and serves that file, while still reporting the width you asked for - so
 * asking for 2000px ships a 3.5 MB file that claims to be 2000px wide.
 * snapWidth exists to keep every request on a real bucket, and a regression
 * here is invisible in the UI and very visible in the network tab.
 *
 * Every test injects fetch. None of them touch the network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  findPlacePhoto,
  findCommonsFile,
  isReusable,
  plainText,
  snapWidth,
  clearPhotoCache,
  cleanUrl,
  WIDTHS,
} from '../services/photos.js';

/* ------------------------------------------------------------------ *
 * Stubs
 * ------------------------------------------------------------------ */

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  };
}

/** The Wikipedia leg: an article with a lead image. */
function wikipediaPage(pageimage) {
  return jsonResponse({
    query: {
      pages: [pageimage ? { title: 'Kyoto', pageimage } : { title: 'Kyoto', missing: true }],
    },
  });
}

/** The Commons leg. */
function commonsFile({
  licence = 'CC BY-SA 4.0',
  artist = '<a href="/wiki/User:Someone">Someone</a>',
  mime = 'image/jpeg',
  thumburl = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ae/X.jpg/500px-X.jpg',
  thumbwidth = 500,
  thumbheight = 330,
  extra = {},
} = {}) {
  return jsonResponse({
    query: {
      pages: [
        {
          title: 'File:X.jpg',
          imageinfo: [
            {
              mime,
              thumburl,
              thumbwidth,
              thumbheight,
              url: 'https://upload.wikimedia.org/wikipedia/commons/a/ae/X.jpg',
              descriptionurl: 'https://commons.wikimedia.org/wiki/File:X.jpg',
              extmetadata: {
                LicenseShortName: { value: licence },
                Artist: { value: artist },
                LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
                ...extra,
              },
            },
          ],
        },
      ],
    },
  });
}

/**
 * Routes by host, and records every URL requested so a test can assert on
 * what we actually asked Commons for.
 */
function stub({ wiki, commons }) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes('commons.wikimedia.org')) return commons;
    return wiki;
  };
  return { fetchImpl, calls };
}

test.beforeEach(() => {
  // The cache is process-local, so tests would otherwise see each other's
  // results and pass for the wrong reason.
  clearPhotoCache();
});

/* ------------------------------------------------------------------ *
 * The licence gate
 * ------------------------------------------------------------------ */

test('isReusable accepts the free licences', () => {
  for (const licence of [
    'CC0',
    'CC BY 2.0',
    'CC BY 4.0',
    'CC BY-SA 3.0',
    'CC BY-SA 4.0',
    'Public domain',
    'PD-US',
    'GFDL',
    'Attribution',
    'cc by-sa 4.0',
  ]) {
    assert.equal(isReusable(licence), true, `${licence} should be reusable`);
  }
});

test('isReusable rejects non-commercial and no-derivatives', () => {
  // The first two are the trap: both begin with the permitted "cc by".
  for (const licence of [
    'CC BY-NC 2.0',
    'CC BY-NC-SA 4.0',
    'CC BY-ND 4.0',
    'Fair use',
    'Non-free',
    'All rights reserved',
    'Noncommercial',
  ]) {
    assert.equal(isReusable(licence), false, `${licence} must be rejected`);
  }
});

test('isReusable fails closed on missing or unknown licence data', () => {
  for (const licence of ['', '   ', undefined, null, 42, {}, 'Some New Licence 2031']) {
    assert.equal(isReusable(licence), false);
  }
});

test('a non-free image yields no photo rather than an unattributed one', async () => {
  const { fetchImpl } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile({ licence: 'CC BY-NC-SA 4.0' }),
  });

  assert.equal(await findPlacePhoto('Kyoto', { fetchImpl }), null);
});

/* ------------------------------------------------------------------ *
 * Width buckets
 * ------------------------------------------------------------------ */

test('snapWidth only ever returns a real Commons bucket', () => {
  for (const want of [1, 200, 250, 299, 400, 500, 700, 960, 1279, 1280, 5000]) {
    assert.ok(
      WIDTHS.includes(snapWidth(want)),
      `snapWidth(${want}) = ${snapWidth(want)} is not a bucket`
    );
  }
});

test('snapWidth rounds down, so we never over-fetch', () => {
  assert.equal(snapWidth(700), 500);
  assert.equal(snapWidth(1279), 960);
  assert.equal(snapWidth(1280), 1280);
  // Above the top bucket we stay at the top bucket rather than asking for a
  // 3.5 MB original.
  assert.equal(snapWidth(4000), 1280);
});

test('snapWidth falls back to the default for nonsense', () => {
  for (const bad of [undefined, null, NaN, 0, -100, 'wide', {}]) {
    assert.equal(snapWidth(bad), 1280);
  }
});

test('the requested width reaches Commons as a bucket', async () => {
  const { fetchImpl, calls } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile(),
  });

  await findPlacePhoto('Kyoto', { fetchImpl, width: 700 });

  const commonsCall = calls.find((url) => url.includes('commons'));
  assert.match(commonsCall, /iiurlwidth=500/);
});

/* ------------------------------------------------------------------ *
 * Attribution
 * ------------------------------------------------------------------ */

test('plainText strips the HTML Commons returns for an author', () => {
  assert.equal(
    plainText('<a href="/wiki/User:Bob" title="x">Bob&nbsp;Smith</a>'),
    'Bob Smith'
  );
  assert.equal(plainText('<span>A</span> &amp; <span>B</span>'), 'A & B');
  assert.equal(plainText("Jean&#039;s photo"), "Jean's photo");
  assert.equal(plainText('<script>alert(1)</script>Real'), 'Real');
  assert.equal(plainText(undefined), '');
});

test('a photo carries url, author and licence together', async () => {
  const { fetchImpl } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile({ artist: '<a href="#">Martin Falbisoner</a>' }),
  });

  const photo = await findPlacePhoto('Kyoto', { fetchImpl, width: 500 });

  assert.equal(photo.author, 'Martin Falbisoner');
  assert.equal(photo.licence, 'CC BY-SA 4.0');
  assert.equal(photo.source, 'Wikimedia Commons');
  assert.match(photo.url, /^https:\/\//);
  assert.equal(photo.descriptionUrl, 'https://commons.wikimedia.org/wiki/File:X.jpg');
});

test('an author-less file says so rather than claiming nobody took it', async () => {
  const { fetchImpl } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile({ artist: '' }),
  });

  const photo = await findPlacePhoto('Kyoto', { fetchImpl });
  // The licence still obliges us to pass on whatever attribution exists, so
  // the field must never come back empty and be silently dropped by the UI.
  assert.ok(photo.author.length > 0);
});

test('Credit is used when Artist is absent', async () => {
  const { fetchImpl } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile({
      artist: '',
      extra: { Credit: { value: '<b>Own work</b>' } },
    }),
  });

  const photo = await findPlacePhoto('Kyoto', { fetchImpl });
  assert.equal(photo.author, 'Own work');
});

/* ------------------------------------------------------------------ *
 * Absent and broken cases - all of which must be null, never a throw
 * ------------------------------------------------------------------ */

test('a missing article is null, not an error', async () => {
  const { fetchImpl } = stub({ wiki: wikipediaPage(null), commons: commonsFile() });
  assert.equal(await findPlacePhoto('Zzzznowhere', { fetchImpl }), null);
});

test('an article with no lead image is null', async () => {
  const { fetchImpl } = stub({
    wiki: jsonResponse({ query: { pages: [{ title: 'Kyoto' }] } }),
    commons: commonsFile(),
  });
  assert.equal(await findPlacePhoto('Kyoto', { fetchImpl }), null);
});

test('a non-image file on Commons is rejected', async () => {
  const { fetchImpl } = stub({
    wiki: wikipediaPage('X.pdf'),
    commons: commonsFile({ mime: 'application/pdf' }),
  });
  assert.equal(await findPlacePhoto('Kyoto', { fetchImpl }), null);
});

test('a non-https url is rejected', async () => {
  const { fetchImpl } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile({ thumburl: 'http://insecure.example/x.jpg' }),
  });
  // The fallback `url` in the stub is https, but thumburl is preferred and
  // must not be silently downgraded to a plain-http asset on an https page.
  const photo = await findPlacePhoto('Kyoto', { fetchImpl });
  assert.equal(photo, null);
});

test('an upstream outage returns null rather than throwing', async () => {
  const fetchImpl = async () => {
    throw new Error('ECONNRESET');
  };
  assert.equal(await findPlacePhoto('Kyoto', { fetchImpl }), null);
});

test('an HTTP error from Wikimedia returns null rather than throwing', async () => {
  const fetchImpl = async () => ({ ok: false, status: 429, json: async () => ({}) });
  assert.equal(await findPlacePhoto('Kyoto', { fetchImpl }), null);
});

test('a too-short query makes no request at all', async () => {
  let called = 0;
  const fetchImpl = async () => {
    called += 1;
    return commonsFile();
  };

  assert.equal(await findPlacePhoto('K', { fetchImpl }), null);
  assert.equal(await findPlacePhoto('', { fetchImpl }), null);
  assert.equal(await findPlacePhoto(undefined, { fetchImpl }), null);
  assert.equal(called, 0);
});

/* ------------------------------------------------------------------ *
 * Caching
 * ------------------------------------------------------------------ */

test('a repeat lookup is served from cache', async () => {
  const { fetchImpl, calls } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile(),
  });

  await findPlacePhoto('Kyoto', { fetchImpl, width: 500 });
  const before = calls.length;
  await findPlacePhoto('kyoto', { fetchImpl, width: 500 });

  assert.equal(calls.length, before, 'second lookup should not hit the network');
});

test('the cache key includes the width', async () => {
  const { fetchImpl, calls } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile(),
  });

  await findPlacePhoto('Kyoto', { fetchImpl, width: 500 });
  const before = calls.length;
  await findPlacePhoto('Kyoto', { fetchImpl, width: 1280 });

  // Otherwise a card-sized render would be reused for the hero, or worse.
  assert.ok(calls.length > before, 'a different width must be fetched');
});

test('a transient failure is not cached', async () => {
  let attempt = 0;
  const fetchImpl = async (url) => {
    attempt += 1;
    if (attempt === 1) throw new Error('ECONNRESET');
    if (String(url).includes('commons')) return commonsFile();
    return wikipediaPage('X.jpg');
  };

  assert.equal(await findPlacePhoto('Kyoto', { fetchImpl }), null);
  // A blip must not blank this destination's photograph for the whole TTL.
  const second = await findPlacePhoto('Kyoto', { fetchImpl });
  assert.ok(second, 'the retry should succeed rather than hit a cached null');
});

/* ------------------------------------------------------------------ *
 * findCommonsFile
 * ------------------------------------------------------------------ */

test('findCommonsFile adds the File: prefix when missing', async () => {
  const { fetchImpl, calls } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile(),
  });

  await findCommonsFile('Kinkakuji.jpg', { fetchImpl });

  const call = calls.find((url) => url.includes('commons'));
  assert.match(decodeURIComponent(call), /titles=File:Kinkakuji\.jpg/);
});

test('findCommonsFile does not double the File: prefix', async () => {
  const { fetchImpl, calls } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile(),
  });

  await findCommonsFile('File:Kinkakuji.jpg', { fetchImpl });

  const call = decodeURIComponent(calls.find((url) => url.includes('commons')));
  assert.ok(!call.includes('File:File:'));
});

test('findCommonsFile skips Wikipedia entirely', async () => {
  const { fetchImpl, calls } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile(),
  });

  await findCommonsFile('File:X.jpg', { fetchImpl });

  assert.equal(
    calls.filter((url) => url.includes('en.wikipedia.org')).length,
    0,
    'the file is already known, so there is nothing to look up on Wikipedia'
  );
});

test('findCommonsFile applies the same licence gate', async () => {
  const { fetchImpl } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile({ licence: 'Fair use' }),
  });

  assert.equal(await findCommonsFile('File:X.jpg', { fetchImpl }), null);
});

/* ------------------------------------------------------------------ *
 * URL hygiene
 * ------------------------------------------------------------------ */

test('cleanUrl strips the campaign parameters Commons appends', () => {
  // Observed live: every thumburl comes back with these attached.
  assert.equal(
    cleanUrl(
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7c/X.jpg/1280px-X.jpg' +
        '?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail'
    ),
    'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7c/X.jpg/1280px-X.jpg'
  );
});

test('cleanUrl leaves a clean url alone', () => {
  const url = 'https://upload.wikimedia.org/wikipedia/commons/a/ae/X.jpg';
  assert.equal(cleanUrl(url), url);
});

test('cleanUrl refuses anything that is not https', () => {
  for (const bad of [
    'http://upload.wikimedia.org/x.jpg',
    'javascript:alert(1)',
    'data:image/png;base64,AAA',
    '//upload.wikimedia.org/x.jpg',
    'not a url',
    '',
    null,
    undefined,
    42,
  ]) {
    assert.equal(cleanUrl(bad), null, `${String(bad)} must be refused`);
  }
});

test('the stored url carries no query string', async () => {
  const { fetchImpl } = stub({
    wiki: wikipediaPage('X.jpg'),
    commons: commonsFile({
      thumburl:
        'https://thumb.wikimedia.org/x/500px-X.jpg?utm_source=commons&utm_campaign=imageinfo',
    }),
  });

  const photo = await findPlacePhoto('Kyoto', { fetchImpl });
  assert.ok(!photo.url.includes('?'), photo.url);
  assert.ok(!photo.url.includes('utm_'), photo.url);
});
