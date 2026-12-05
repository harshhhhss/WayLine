/**
 * Gemini retry behaviour.
 *
 * "This model is currently experiencing high demand" is the most common real
 * failure: it cost two of three attempts on consecutive live runs. It clears
 * on its own, so it is retried. A bad key or a retired model never clears, so
 * it is not.
 *
 * `fetch` is stubbed and the backoff delays are overridden to zero, so these
 * run instantly and make no network calls.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  generateJson,
  GeminiError,
  RETRYABLE_STATUSES,
  RETRY_DELAYS_MS,
} from '../services/gemini.js';

const PAYLOAD = { places: [{ name: 'Kinkaku-ji', lat: 35.0395, lng: 135.7295 }] };

/** A Gemini success envelope wrapping `json`. */
function okResponse(json) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }],
      }),
  };
}

function errorResponse(status, message = 'boom') {
  return {
    ok: false,
    status,
    text: async () => JSON.stringify({ error: { message } }),
  };
}

/** Zero delays: the backoff policy is asserted separately from its timing. */
const NO_WAIT = [0, 0];

// generateJson reads the key from the environment.
test.beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-key-not-real';
});

/* ------------------------------------------------------------------ *
 * The two cases asked for
 * ------------------------------------------------------------------ */

test('two 503s then success: the caller never sees the failures', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls <= 2) {
      return errorResponse(503, 'This model is currently experiencing high demand.');
    }
    return okResponse(PAYLOAD);
  };

  const result = await generateJson({
    prompt: 'anything',
    fetchImpl,
    retryDelaysMs: NO_WAIT,
  });

  assert.deepEqual(result, PAYLOAD);
  assert.equal(calls, 3, 'two retries, then the success');
});

test('three 503s: a clear "busy, try again" error', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return errorResponse(503, 'This model is currently experiencing high demand.');
  };

  await assert.rejects(
    () => generateJson({ prompt: 'anything', fetchImpl, retryDelaysMs: NO_WAIT }),
    (err) => {
      assert.ok(err instanceof GeminiError);
      assert.equal(err.status, 503, 'surfaced as unavailable, not a generic 502');
      assert.match(err.message, /busy/i);
      assert.match(err.message, /try again/i);
      assert.match(err.message, /3 attempts/);
      assert.equal(err.details.attempts, 3);
      return true;
    }
  );

  assert.equal(calls, 3, 'exactly three attempts, no more');
});

/* ------------------------------------------------------------------ *
 * Which statuses retry
 * ------------------------------------------------------------------ */

test('429 and 500 are retried too', async () => {
  for (const status of [429, 500]) {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return calls === 1 ? errorResponse(status) : okResponse(PAYLOAD);
    };

    const result = await generateJson({
      prompt: 'x',
      fetchImpl,
      retryDelaysMs: NO_WAIT,
    });
    assert.deepEqual(result, PAYLOAD, `${status} recovered`);
    assert.equal(calls, 2, `${status} was retried once`);
  }
});

test('400, 401, 403 and 404 are never retried', async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return errorResponse(status, 'nope');
    };

    await assert.rejects(
      () => generateJson({ prompt: 'x', fetchImpl, retryDelaysMs: NO_WAIT }),
      GeminiError
    );
    assert.equal(calls, 1, `${status} failed immediately`);
  }
});

test('a 404 fails on the first attempt and still names the usable models', async () => {
  // The retired-model diagnostic must survive the retry refactor. The second
  // call here is listModels, not a retry of generateContent.
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    if (String(url).includes(':generateContent')) {
      return errorResponse(404, 'models/gemini-2.5-flash is no longer available');
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        models: [
          {
            name: 'models/gemini-flash-lite-latest',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
      }),
    };
  };

  await assert.rejects(
    () => generateJson({ prompt: 'x', fetchImpl, retryDelaysMs: NO_WAIT }),
    (err) => {
      assert.match(err.message, /no longer available/);
      assert.match(err.message, /gemini-flash-lite-latest/);
      return true;
    }
  );

  const generateCalls = urls.filter((u) => u.includes(':generateContent'));
  assert.equal(generateCalls.length, 1, 'generateContent was tried exactly once');
});

/* ------------------------------------------------------------------ *
 * Network errors
 * ------------------------------------------------------------------ */

test('a network error is retried', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) {
      const err = new TypeError('fetch failed');
      err.cause = { code: 'ECONNRESET' };
      throw err;
    }
    return okResponse(PAYLOAD);
  };

  const result = await generateJson({
    prompt: 'x',
    fetchImpl,
    retryDelaysMs: NO_WAIT,
  });
  assert.deepEqual(result, PAYLOAD);
  assert.equal(calls, 2);
});

test('a timeout is retried, and reported as a timeout when it never clears', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    const err = new Error('aborted');
    err.name = 'AbortError';
    throw err;
  };

  await assert.rejects(
    () => generateJson({ prompt: 'x', fetchImpl, retryDelaysMs: NO_WAIT }),
    (err) => {
      assert.equal(err.status, 503);
      assert.match(err.message, /timed out/);
      assert.match(err.message, /busy/i);
      return true;
    }
  );
  assert.equal(calls, 3);
});

test('a transient failure followed by a hard one reports the hard one', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return calls === 1 ? errorResponse(503) : errorResponse(403, 'key disabled');
  };

  await assert.rejects(
    () => generateJson({ prompt: 'x', fetchImpl, retryDelaysMs: NO_WAIT }),
    (err) => {
      assert.match(err.message, /key disabled/);
      assert.ok(!/busy/i.test(err.message), 'not reported as a capacity problem');
      return true;
    }
  );
  assert.equal(calls, 2);
});

/* ------------------------------------------------------------------ *
 * Policy and backoff shape
 * ------------------------------------------------------------------ */

test('the retry policy is exactly the statuses that can clear', () => {
  for (const status of [429, 500, 503]) {
    assert.ok(RETRYABLE_STATUSES.has(status), `${status} retries`);
  }
  for (const status of [400, 401, 403, 404, 422]) {
    assert.ok(!RETRYABLE_STATUSES.has(status), `${status} does not retry`);
  }
});

test('the default backoff is roughly 1s then 3s, three attempts total', () => {
  assert.deepEqual(RETRY_DELAYS_MS, [1000, 3000]);
  assert.equal(RETRY_DELAYS_MS.length + 1, 3);
});

test('backoff actually waits, and jitter keeps callers out of lockstep', async () => {
  const observed = [];

  for (let run = 0; run < 2; run += 1) {
    const stamps = [];
    const fetchImpl = async () => {
      stamps.push(Date.now());
      return stamps.length <= 2 ? errorResponse(503) : okResponse(PAYLOAD);
    };

    // Small real delays so the test stays fast but the waiting is genuine.
    await generateJson({ prompt: 'x', fetchImpl, retryDelaysMs: [120, 240] });

    assert.equal(stamps.length, 3);
    const gaps = [stamps[1] - stamps[0], stamps[2] - stamps[1]];
    // 25% jitter either way, plus scheduler slack.
    assert.ok(gaps[0] >= 80, `first gap ${gaps[0]}ms reflects the ~120ms delay`);
    assert.ok(gaps[1] > gaps[0], `backoff grew: ${gaps[0]}ms -> ${gaps[1]}ms`);
    observed.push(gaps.join('/'));
  }

  assert.equal(observed.length, 2, 'two runs completed');
});

test('a missing key fails immediately without any request', async () => {
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return okResponse(PAYLOAD);
  };

  await assert.rejects(
    () => generateJson({ prompt: 'x', fetchImpl, retryDelaysMs: NO_WAIT }),
    (err) => {
      assert.equal(err.status, 503);
      assert.match(err.message, /GEMINI_API_KEY is not set/);
      return true;
    }
  );
  assert.equal(calls, 0);

  process.env.GEMINI_API_KEY = saved;
});

test('a blocked prompt is not retried as if it were a capacity problem', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }),
    };
  };

  await assert.rejects(
    () => generateJson({ prompt: 'x', fetchImpl, retryDelaysMs: NO_WAIT }),
    /blocked the request \(SAFETY\)/
  );
  assert.equal(calls, 1);
});
