import { useCallback, useEffect, useState } from 'react';

/**
 * State mirrored into localStorage.
 *
 * Used for the bookings checklist when MongoDB is not connected, which is the
 * default setup. Every access is wrapped: localStorage throws in private
 * browsing on some engines, and can be disabled entirely, and losing a
 * checklist is better than a blank page.
 */
export default function useLocalStorage(key, initialValue) {
  const [value, setValue] = useState(() => {
    try {
      const stored = window.localStorage.getItem(key);
      return stored === null ? initialValue : JSON.parse(stored);
    } catch {
      return initialValue;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable or full - keep working in memory */
    }
  }, [key, value]);

  // Re-read when the key changes (a different trip), so one trip's checklist
  // never leaks into another's.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(key);
      setValue(stored === null ? initialValue : JSON.parse(stored));
    } catch {
      setValue(initialValue);
    }
    // initialValue is intentionally not a dependency: it is a fresh literal on
    // every render at most call sites, which would loop forever.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const clear = useCallback(() => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* nothing to clear */
    }
    setValue(initialValue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return [value, setValue, clear];
}
