/**
 * Pure geographic helpers. No I/O, no dependencies - safe to unit test.
 */

const EARTH_RADIUS_KM = 6371;

export function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance between two {lat, lng} points, in kilometres.
 */
export function haversineKm(a, b) {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Travel time in whole minutes: haversine distance at `speedKmh`, plus a
 * fixed buffer for parking / walking / waiting.
 */
export function travelMinutes(a, b, speedKmh = 25, bufferMin = 5) {
  const km = haversineKm(a, b);
  return Math.round((km / speedKmh) * 60) + bufferMin;
}

/**
 * Arithmetic mean position of a list of {lat, lng} points.
 * Returns null for an empty list.
 */
export function centroid(points) {
  if (!points.length) return null;
  let lat = 0;
  let lng = 0;
  for (const p of points) {
    lat += p.lat;
    lng += p.lng;
  }
  return { lat: lat / points.length, lng: lng / points.length };
}

/**
 * Median of a numeric array. Returns null for an empty array.
 */
export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Component-wise median position - robust to a few wildly wrong coordinates,
 * unlike the mean.
 */
export function medianPoint(points) {
  if (!points.length) return null;
  return {
    lat: median(points.map((p) => p.lat)),
    lng: median(points.map((p) => p.lng)),
  };
}

/** Minutes since midnight -> "HH:MM" (24h). */
export function minutesToClock(minutes) {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
