/**
 * Browser storage keys, and the migration off the pre-Wayline ones.
 *
 * Every key the app writes lives here under a single `wayline.` prefix, so it
 * is obvious what belongs to this product and nothing collides with another
 * app on the same origin.
 *
 * The functions take a storage object rather than reaching for
 * `window.localStorage`, so the migration is unit-tested in Node against a
 * fake - see server/test/storage-migration.test.js.
 */

export const STORAGE_PREFIX = 'wayline.';

export const KEYS = {
  recentTrips: 'wayline.recentTrips',
  theme: 'wayline.theme',
  /** Per-trip bookings checklist. */
  bookings: (tripKey) => `wayline.bookings.${tripKey}`,
};

/**
 * Keys this app used before it was called Wayline.
 *
 * These names must stay exactly as they are: they are the only record of where
 * an existing user's data is, and getting one wrong silently loses their saved
 * trips.
 */
export const LEGACY_FIXED_KEYS = [
  { from: 'wayline-recent-trips', to: KEYS.recentTrips },
  { from: 'trip-planner-theme', to: KEYS.theme },
];

/** Old per-trip bookings keys were `trip-bookings:<trip>`. */
export const LEGACY_BOOKINGS_PREFIX = 'trip-bookings:';

/** Enumerate a storage's keys defensively - `key(i)` can return null. */
function allKeys(storage) {
  const keys = [];
  const count = Number(storage.length) || 0;
  for (let i = 0; i < count; i += 1) {
    const key = storage.key(i);
    if (typeof key === 'string') keys.push(key);
  }
  return keys;
}

/**
 * Copy pre-Wayline data onto the new keys, then remove the old ones.
 *
 * Rules, in order of importance:
 *   - never destroy data: a legacy value is only removed once it has been
 *     copied, or once we know the new key already holds something;
 *   - never overwrite newer data: if the new key already exists, the legacy
 *     value is dropped rather than promoted;
 *   - never throw: storage can be disabled or full, and a failed migration
 *     must not stop the app from rendering.
 *
 * Idempotent by construction - it removes what it reads, so a second run finds
 * nothing to do. That is what makes it effectively one-time without needing a
 * marker key, which would wrongly skip a user who later restores old data.
 *
 * @param {Storage} storage
 * @returns {{migrated: string[], skipped: string[], removed: string[], failed: string[]}}
 */
export function migrateLegacyStorage(storage) {
  const result = { migrated: [], skipped: [], removed: [], failed: [] };
  if (!storage || typeof storage.getItem !== 'function') return result;

  /** Build the full old -> new list, including the dynamic bookings keys. */
  const pairs = [...LEGACY_FIXED_KEYS];

  try {
    for (const key of allKeys(storage)) {
      if (key.startsWith(LEGACY_BOOKINGS_PREFIX)) {
        const tripKey = key.slice(LEGACY_BOOKINGS_PREFIX.length);
        pairs.push({ from: key, to: KEYS.bookings(tripKey) });
      }
    }
  } catch {
    // Enumeration failed; the fixed keys can still be migrated.
  }

  for (const { from, to } of pairs) {
    let legacyValue = null;
    try {
      legacyValue = storage.getItem(from);
    } catch {
      result.failed.push(from);
      continue;
    }

    if (legacyValue === null) continue;

    let alreadyThere = null;
    try {
      alreadyThere = storage.getItem(to);
    } catch {
      result.failed.push(from);
      continue;
    }

    if (alreadyThere === null) {
      try {
        storage.setItem(to, legacyValue);
        result.migrated.push(to);
      } catch {
        // Could not write the new key, so keep the old one rather than
        // deleting the only copy.
        result.failed.push(from);
        continue;
      }
    } else {
      result.skipped.push(to);
    }

    try {
      storage.removeItem(from);
      result.removed.push(from);
    } catch {
      result.failed.push(from);
    }
  }

  return result;
}

/** Read and parse JSON from storage, tolerating absence and corruption. */
export function readJson(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** Write JSON, swallowing a disabled or full storage. */
export function writeJson(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export default { KEYS, migrateLegacyStorage };
