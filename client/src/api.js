/**
 * Thin API client. Requests go to /api, which Vite proxies to the Express
 * server in development, so no API keys ever reach the browser.
 */

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
  } catch {
    throw new Error(
      'Could not reach the server. Is it running on port 5000? (cd server && npm run dev)'
    );
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      /* non-JSON error page */
    }
  }

  if (!response.ok) {
    const detail = Array.isArray(data?.details)
      ? ` ${data.details.map((d) => d.error ?? d).join(' ')}`
      : '';
    throw new Error(
      `${data?.error || `Request failed with status ${response.status}.`}${detail}`
    );
  }

  return data;
}

function post(path, payload) {
  return request(path, { method: 'POST', body: JSON.stringify(payload) });
}

export function rescheduleTrip(payload) {
  return post('/api/trips/reschedule', payload);
}

/**
 * Change how full the days are.
 *
 * Optimizer only - no model call and no geocoding, so it is free and
 * instant, and nothing already verified is re-verified. Whatever no
 * longer fits comes back in `itinerary.unscheduled` rather than being
 * thrown away.
 */
export function repaceTrip(payload) {
  return post('/api/trips/repace', payload);
}

/**
 * Download the itinerary as a .ics file.
 *
 * Shares the blob plumbing with downloadCalendar but hits the itinerary
 * endpoint, whose event wording suits sightseeing rather than bookings.
 */
/**
 * Analysis of a plan: why this order, the rain plan, the best base.
 *
 * Pure and cheap on the server - no model call - but it lives there rather
 * than here because every number comes from the optimizer's own distance
 * and travel-time functions. A browser-side reimplementation would be a
 * second definition of "how long does this take", and the two would drift.
 */
export function fetchInsights(payload) {
  return request('/api/trips/insights', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/**
 * Change a plan by describing the change.
 *
 * Returns the new itinerary AND a diff of what changed, so the caller can
 * show the change before keeping it. The previous itinerary is kept by the
 * caller for undo - there is deliberately no "undo" endpoint, because an
 * undo that needs the network can fail.
 */
export function tweakTrip(payload) {
  return request('/api/trips/tweak', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** Map tile configuration. Never carries a key - tiles are proxied. */
export function getTileConfig() {
  return request('/api/tiles/config');
}

/**
 * A photograph for a place, or null.
 *
 * Always resolves. A missing photo is an ordinary outcome and the UI draws
 * a colour block, so a failure here must never surface as an error.
 */
export async function fetchPhoto(place, { width = 500, signal } = {}) {
  try {
    const params = new URLSearchParams({ place, w: String(width) });
    const data = await request(`/api/photos?${params}`, { signal });
    return data?.photo ?? null;
  } catch {
    return null;
  }
}

export function downloadItineraryCalendar(tripName, items) {
  return downloadIcs('/api/trips/itinerary.ics', tripName, items, 'itinerary');
}

export function suggestDestinations(query, { limit = 6, signal } = {}) {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  return request(`/api/places/suggest?${params.toString()}`, { signal });
}

/**
 * Plan a trip, reporting the server's real stages as they happen.
 *
 * Reads an NDJSON stream rather than waiting for one big response, so the
 * progress shown is the pipeline actually reaching each step - there are no
 * timers and nothing is simulated. Verification in particular can take tens
 * of seconds because the gazetteer is rate limited, and the user deserves to
 * see that it is working rather than a spinner.
 *
 * @param {object} payload the plan request
 * @param {object} handlers {onStage, signal}
 * @returns {Promise<object>} the finished trip
 */
export async function planTripStream(payload, { onStage, signal } = {}) {
  let response;
  try {
    response = await fetch('/api/trips/plan/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new Error(
      'Could not reach the server. Is it running on port 5000? (cd server && npm run dev)'
    );
  }

  // A validation failure comes back as ordinary JSON, not a stream.
  if (!response.ok) {
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      /* non-JSON error page */
    }
    const detail = Array.isArray(data?.details)
      ? ` ${data.details.map((d) => d.error ?? d).join(' ')}`
      : '';
    throw new Error(
      `${data?.error || `Request failed with status ${response.status}.`}${detail}`
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result = null;
  let failure = null;

  // Read line-delimited JSON. A chunk can split a line anywhere, so the
  // remainder is carried over rather than parsed.
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;

      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue; // a malformed line should not abandon the stream
      }

      if (message.stage) onStage?.(message.stage, message);
      else if (message.result) result = message.result;
      else if (message.error) failure = message;
    }
  }

  if (failure) {
    const error = new Error(failure.error);
    error.status = failure.status;
    error.retryable = failure.status === 503 || failure.status === 429;
    throw error;
  }

  if (!result) {
    throw new Error('The server closed the connection before the plan was ready.');
  }

  return result;
}

export function planTrip(payload) {
  return post('/api/trips/plan', payload);
}

export function searchTransport(payload) {
  return post('/api/transport/search', payload);
}

export function searchHotels(payload) {
  return post('/api/hotels/search', payload);
}

export function getHealth() {
  return request('/api/health');
}

export function listTrips() {
  return request('/api/trips');
}

export function getTrip(id) {
  return request(`/api/trips/${encodeURIComponent(id)}`);
}

export function saveBookings(id, items) {
  return request(`/api/trips/${encodeURIComponent(id)}/bookings`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  });
}

/**
 * Ask the server for a .ics file and hand it to the browser as a download.
 *
 * POST rather than GET: neither the checklist nor the itinerary need exist on
 * the server (MongoDB is optional), so the client sends what it holds.
 */
async function downloadIcs(path, tripName, items, suffix) {
  let response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tripName, items }),
    });
  } catch {
    throw new Error('Could not reach the server to build the calendar file.');
  }

  if (!response.ok) {
    const text = await response.text();
    let message = `Export failed with status ${response.status}.`;
    try {
      message = JSON.parse(text).error ?? message;
    } catch {
      /* keep the generic message */
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${(tripName || 'trip')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .toLowerCase()}-${suffix}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCalendar(tripName, items) {
  return downloadIcs('/api/trips/calendar.ics', tripName, items, 'bookings');
}
