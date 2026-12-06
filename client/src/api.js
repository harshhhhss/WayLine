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
 * Download the itinerary as a .ics file.
 *
 * Shares the blob plumbing with downloadCalendar but hits the itinerary
 * endpoint, whose event wording suits sightseeing rather than bookings.
 */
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
