/**
 * The pre-Wayline storage migration.
 *
 * This is the one piece of the rename that can lose user data: get a legacy
 * key wrong and someone's saved trips are gone with no way to recover them.
 * So it is tested against a fake Storage rather than only in a browser.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  migrateLegacyStorage,
  KEYS,
  STORAGE_PREFIX,
  LEGACY_FIXED_KEYS,
  LEGACY_BOOKINGS_PREFIX,
} from '../../client/src/storage.js';

/** A Storage implementation faithful enough for the migration. */
class FakeStorage {
  constructor(initial = {}) {
    this.map = new Map(Object.entries(initial));
    this.throwOnSet = null;
    this.throwOnGet = null;
    this.throwOnRemove = null;
  }

  get length() {
    return this.map.size;
  }

  key(i) {
    return [...this.map.keys()][i] ?? null;
  }

  getItem(k) {
    if (this.throwOnGet && this.throwOnGet(k)) throw new Error('getItem blocked');
    return this.map.has(k) ? this.map.get(k) : null;
  }

  setItem(k, v) {
    if (this.throwOnSet && this.throwOnSet(k)) throw new Error('QuotaExceeded');
    this.map.set(k, String(v));
  }

  removeItem(k) {
    if (this.throwOnRemove && this.throwOnRemove(k)) throw new Error('blocked');
    this.map.delete(k);
  }

  snapshot() {
    return Object.fromEntries(this.map);
  }
}

const TRIPS = JSON.stringify([{ destination: 'Kyoto', days: 3 }]);

/* ------------------------------------------------------------------ *
 * The headline case
 * ------------------------------------------------------------------ */

test('existing Recent trips are carried onto the Wayline key and not lost', () => {
  const storage = new FakeStorage({ 'wayline-recent-trips': TRIPS });

  const result = migrateLegacyStorage(storage);

  assert.equal(storage.getItem(KEYS.recentTrips), TRIPS, 'data arrived intact');
  assert.equal(storage.getItem('wayline-recent-trips'), null, 'old key removed');
  assert.deepEqual(result.migrated, [KEYS.recentTrips]);
  assert.deepEqual(result.removed, ['wayline-recent-trips']);
  assert.deepEqual(result.failed, []);
});

test('the theme preference is carried over too', () => {
  const storage = new FakeStorage({ 'trip-planner-theme': 'dark' });
  migrateLegacyStorage(storage);

  assert.equal(storage.getItem(KEYS.theme), 'dark');
  assert.equal(storage.getItem('trip-planner-theme'), null);
});

test('per-trip bookings keys are migrated, however many there are', () => {
  const storage = new FakeStorage({
    'trip-bookings:abc123': '[{"id":"t1","status":"booked"}]',
    'trip-bookings:Kyoto': '[{"id":"t2","status":"to_book"}]',
    'trip-bookings:draft': '[]',
  });

  const result = migrateLegacyStorage(storage);

  assert.equal(
    storage.getItem(KEYS.bookings('abc123')),
    '[{"id":"t1","status":"booked"}]'
  );
  assert.equal(storage.getItem(KEYS.bookings('Kyoto')), '[{"id":"t2","status":"to_book"}]');
  assert.equal(storage.getItem(KEYS.bookings('draft')), '[]');

  for (const old of ['trip-bookings:abc123', 'trip-bookings:Kyoto', 'trip-bookings:draft']) {
    assert.equal(storage.getItem(old), null, `${old} removed`);
  }
  assert.equal(result.migrated.length, 3);
});

test('a full migration leaves only wayline-prefixed keys behind', () => {
  const storage = new FakeStorage({
    'wayline-recent-trips': TRIPS,
    'trip-planner-theme': 'light',
    'trip-bookings:xyz': '[]',
    'someone-elses-app': 'untouched',
  });

  migrateLegacyStorage(storage);
  const keys = Object.keys(storage.snapshot());

  const ours = keys.filter((k) => k !== 'someone-elses-app');
  assert.ok(
    ours.every((k) => k.startsWith(STORAGE_PREFIX)),
    `all our keys are prefixed: ${ours.join(', ')}`
  );
  assert.equal(
    storage.getItem('someone-elses-app'),
    'untouched',
    'another app on the same origin is never touched'
  );
});

/* ------------------------------------------------------------------ *
 * Not destroying or overwriting data
 * ------------------------------------------------------------------ */

test('newer Wayline data is never overwritten by a stale legacy key', () => {
  const current = JSON.stringify([{ destination: 'Hallstatt', days: 2 }]);
  const storage = new FakeStorage({
    'wayline-recent-trips': TRIPS,
    [KEYS.recentTrips]: current,
  });

  const result = migrateLegacyStorage(storage);

  assert.equal(storage.getItem(KEYS.recentTrips), current, 'newer data survives');
  assert.equal(storage.getItem('wayline-recent-trips'), null, 'stale copy cleared');
  assert.deepEqual(result.skipped, [KEYS.recentTrips]);
  assert.deepEqual(result.migrated, []);
});

test('a legacy key is kept when the new key cannot be written', () => {
  // Quota exceeded mid-migration must not leave the user with neither copy.
  const storage = new FakeStorage({ 'wayline-recent-trips': TRIPS });
  storage.throwOnSet = (k) => k === KEYS.recentTrips;

  const result = migrateLegacyStorage(storage);

  assert.equal(
    storage.getItem('wayline-recent-trips'),
    TRIPS,
    'the only copy is still there'
  );
  assert.deepEqual(result.failed, ['wayline-recent-trips']);
  assert.deepEqual(result.migrated, []);
});

test('a storage that throws on read does not break the migration', () => {
  const storage = new FakeStorage({ 'wayline-recent-trips': TRIPS });
  storage.throwOnGet = () => true;

  const result = migrateLegacyStorage(storage);
  assert.ok(result.failed.length > 0);
  assert.deepEqual(result.migrated, []);
});

/* ------------------------------------------------------------------ *
 * Idempotence and no-ops
 * ------------------------------------------------------------------ */

test('running the migration twice changes nothing the second time', () => {
  const storage = new FakeStorage({
    'wayline-recent-trips': TRIPS,
    'trip-bookings:abc': '[]',
  });

  migrateLegacyStorage(storage);
  const afterFirst = storage.snapshot();

  const second = migrateLegacyStorage(storage);

  assert.deepEqual(storage.snapshot(), afterFirst, 'storage unchanged');
  assert.deepEqual(second.migrated, [], 'nothing left to migrate');
  assert.deepEqual(second.removed, []);
});

test('a fresh install migrates nothing and reports nothing', () => {
  const storage = new FakeStorage({});
  const result = migrateLegacyStorage(storage);

  assert.deepEqual(result, { migrated: [], skipped: [], removed: [], failed: [] });
  assert.equal(storage.length, 0);
});

test('a user already on Wayline keys is left alone', () => {
  const storage = new FakeStorage({
    [KEYS.recentTrips]: TRIPS,
    [KEYS.theme]: 'dark',
  });

  const result = migrateLegacyStorage(storage);

  assert.deepEqual(result.migrated, []);
  assert.equal(storage.getItem(KEYS.recentTrips), TRIPS);
  assert.equal(storage.getItem(KEYS.theme), 'dark');
});

test('no storage at all is handled without throwing', () => {
  assert.deepEqual(migrateLegacyStorage(null), {
    migrated: [],
    skipped: [],
    removed: [],
    failed: [],
  });
  assert.deepEqual(migrateLegacyStorage({}), {
    migrated: [],
    skipped: [],
    removed: [],
    failed: [],
  });
});

/* ------------------------------------------------------------------ *
 * The key names themselves
 * ------------------------------------------------------------------ */

test('every current key carries the wayline prefix', () => {
  assert.ok(KEYS.recentTrips.startsWith(STORAGE_PREFIX));
  assert.ok(KEYS.theme.startsWith(STORAGE_PREFIX));
  assert.ok(KEYS.bookings('anything').startsWith(STORAGE_PREFIX));
  assert.equal(KEYS.bookings('abc'), 'wayline.bookings.abc');
});

test('the legacy key names are exactly the ones the old build used', () => {
  // Guard against a well-meaning tidy-up renaming these and orphaning data.
  const froms = LEGACY_FIXED_KEYS.map((p) => p.from);
  assert.deepEqual(froms, ['wayline-recent-trips', 'trip-planner-theme']);
  assert.equal(LEGACY_BOOKINGS_PREFIX, 'trip-bookings:');
});
