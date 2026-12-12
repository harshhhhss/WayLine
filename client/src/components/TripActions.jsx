/**
 * Taking the trip with you: copy as text, share the search, print, and
 * the calendar file.
 *
 * WHY A HOOK AND A COMPONENT
 * The canvas puts Share link / Print or save PDF / Add to calendar in
 * the trip's summary bar, styled as part of it, rather than in a
 * separate strip of buttons. The behaviour behind those three is
 * fiddly - a clipboard fallback for insecure contexts, a calendar
 * export that must refuse to guess dates - and it had already been
 * written and tested once. So the behaviour lives in `useTripActions`
 * and the summary bar draws its own buttons, instead of a second copy
 * of the behaviour growing next to the first.
 *
 * "Add to calendar" is deliberately disabled without a trip start date,
 * and says why: without one, "Day 2" has no calendar date and every
 * event in the file would be a guess. A disabled button with a reason
 * beats a file full of fiction.
 */

import { useCallback, useState } from 'react';
import { CalendarPlus, ClipboardCopy, Printer } from 'lucide-react';

import { downloadItineraryCalendar } from '../api.js';
import { tripToText, tripToCalendarItems } from '../tripExport.js';
import { Toast } from './Feedback.jsx';
import { Button } from './ui/button.jsx';

/**
 * The pre-clipboard-API copy path: a hidden textarea plus execCommand.
 * Deprecated, but it is the only thing that works without a secure
 * context, which is exactly where `navigator.clipboard` is missing.
 */
function legacyCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('execCommand copy failed');
}

/** Copy, with the insecure-context fallback. Resolves true on success. */
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  legacyCopy(text);
  return true;
}

/**
 * Everything the trip page's export buttons need.
 *
 * @param {object|null} trip
 */
export function useTripActions(trip) {
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const hasStartDate = Boolean(trip?.startDate);
  const calendarItems = trip ? tripToCalendarItems(trip) : [];

  const flash = useCallback((message) => {
    setNotice(message);
    setTimeout(() => setNotice(''), 2500);
  }, []);

  const copy = useCallback(async () => {
    if (!trip) return;
    setError('');
    try {
      await copyText(tripToText(trip));
      flash('Itinerary copied.');
    } catch {
      setError(
        'Could not copy automatically. The itinerary is in the print view, ' +
          'where you can select and copy it.'
      );
    }
  }, [trip, flash]);

  /**
   * Share the SEARCH, and say so.
   *
   * The address bar carries the question - where, when, how many, what
   * you like - not the answer. An itinerary is thousands of characters
   * and would not survive being pasted into a message, so a link to
   * this exact plan needs a server-side share record, which it does not
   * have yet. Copying the search link is genuinely useful and is
   * labelled for what it is; claiming it reproduces the plan would not
   * be.
   */
  const share = useCallback(async () => {
    setError('');
    try {
      await copyText(window.location.href);
      flash('Link copied. It reopens this search, not this exact plan.');
    } catch {
      setError('Could not copy the link. You can copy it from the address bar.');
    }
  }, [flash]);

  const print = useCallback(() => {
    window.print();
  }, []);

  const calendar = useCallback(async () => {
    if (!trip || !hasStartDate) return;
    setBusy(true);
    setError('');
    try {
      await downloadItineraryCalendar(trip.destination, calendarItems);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [trip, hasStartDate, calendarItems]);

  /** Empty when the calendar export is available; otherwise the reason. */
  const calendarDisabledReason = !trip
    ? 'No trip yet'
    : !hasStartDate
      ? 'Add a start date to the trip first — without one, the days have no calendar dates'
      : !calendarItems.length
        ? 'There are no stops to export yet'
        : busy
          ? 'Building the calendar file…'
          : '';

  return {
    copy,
    share,
    print,
    calendar,
    calendarDisabledReason,
    busy,
    notice,
    error,
    clearError: () => setError(''),
  };
}

/**
 * The standalone strip, still used where the summary bar is not.
 * Draws its state from the same hook, so there is one implementation.
 */
export default function TripActions({ trip }) {
  const actions = useTripActions(trip);

  if (!trip) return null;

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="trip-actions">
      <Button variant="ghost" size="sm" onClick={actions.copy}>
        <ClipboardCopy aria-hidden="true" />
        {actions.notice ? 'Copied' : 'Copy as text'}
      </Button>

      <Button variant="ghost" size="sm" onClick={actions.print}>
        <Printer aria-hidden="true" />
        Print
      </Button>

      <Button
        variant="ghost"
        size="sm"
        onClick={actions.calendar}
        disabled={Boolean(actions.calendarDisabledReason)}
        title={
          actions.calendarDisabledReason ||
          'Download the itinerary as a calendar file'
        }
      >
        <CalendarPlus aria-hidden="true" />
        {actions.busy ? 'Building…' : 'Add to calendar'}
      </Button>

      {actions.calendarDisabledReason ? (
        <span className="text-[11px] text-subtle">
          {actions.calendarDisabledReason}
        </span>
      ) : null}

      <span className="sr-only" role="status" aria-live="polite">
        {actions.notice}
      </span>

      <Toast message={actions.error} onDismiss={actions.clearError} />
    </div>
  );
}
