/**
 * Copy as text, Print, Add to calendar.
 *
 * "Add to calendar" is deliberately disabled without a trip start date, and
 * says why: without one, "Day 2" has no calendar date and the events would be
 * meaningless. Better a disabled button with a reason than a file full of
 * guesses.
 */

import { useState } from 'react';
import { CalendarPlus, ClipboardCopy, Printer } from 'lucide-react';

import { downloadItineraryCalendar } from '../api.js';
import { tripToText, tripToCalendarItems } from '../tripExport.js';
import { Toast } from './Feedback.jsx';
import { Button } from './ui/button.jsx';

export default function TripActions({ trip }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!trip) return null;

  const hasStartDate = Boolean(trip.startDate);
  const calendarItems = tripToCalendarItems(trip);

  async function handleCopy() {
    setError('');
    const text = tripToText(trip);

    try {
      // The async clipboard API needs a secure context and permission; it is
      // unavailable over plain http on some browsers, so fall back rather than
      // leave the button doing nothing.
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        legacyCopy(text);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      try {
        legacyCopy(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      } catch {
        setError(
          'Could not copy automatically. The itinerary is in the print view, ' +
            'where you can select and copy it.'
        );
      }
    }
  }

  async function handleCalendar() {
    if (!hasStartDate) return;
    setBusy(true);
    setError('');
    try {
      await downloadItineraryCalendar(trip.destination, calendarItems);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="trip-actions">
      <Button variant="ghost" size="sm" onClick={handleCopy}>
        <ClipboardCopy aria-hidden="true" />
        {copied ? 'Copied' : 'Copy as text'}
      </Button>

      <Button variant="ghost" size="sm" onClick={() => window.print()}>
        <Printer aria-hidden="true" />
        Print
      </Button>

      <Button
        variant="ghost"
        size="sm"
        onClick={handleCalendar}
        disabled={!hasStartDate || busy || !calendarItems.length}
        title={
          hasStartDate
            ? 'Download the itinerary as a calendar file'
            : 'Add a start date to the trip first - without one, the days have no calendar dates'
        }
      >
        <CalendarPlus aria-hidden="true" />
        {busy ? 'Building…' : 'Add to calendar'}
      </Button>

      {!hasStartDate ? (
        <span className="text-[11px] text-subtle">
          Set a start date to enable the calendar export.
        </span>
      ) : null}

      <span className="sr-only" role="status" aria-live="polite">
        {copied ? 'Itinerary copied to the clipboard.' : ''}
      </span>

      <Toast message={error} onDismiss={() => setError('')} />
    </div>
  );
}

/**
 * The pre-clipboard-API copy path: a hidden textarea plus execCommand.
 * Deprecated, but it is the only thing that works without a secure context.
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
