/**
 * The trip summary: what you asked for, and the three ways to take it
 * with you.
 *
 * WHY THE SEARCH IS SHOWN BACK TO YOU
 * The canvas keeps the four fields of the search - trip, dates,
 * travellers, style - at the top of the result, reading as a summary
 * rather than a form. That is not decoration. A planner that answers a
 * question should show the question it answered, because the most common
 * reason a plan looks wrong is that it answered a different one: the
 * wrong dates, one traveller instead of two. "Edit search" goes back
 * with everything still filled in.
 *
 * WHAT IS NOT HERE
 * The verification score. It used to live in this bar and it has moved
 * to the rail, beside the map, where the pins it describes are. A score
 * in the header is a boast; a score next to the pins is a claim you can
 * check, which is the whole product.
 *
 * No price total presented as a cost, no rating, no "popularity". The
 * money figure appears once, on the day line, labelled an estimate -
 * Wayline has no price feed and will not imply one.
 */

import { CalendarPlus, Link2, Pencil, Printer } from 'lucide-react';

import { Button } from '../ui/button.jsx';
import { Field, FieldRow } from '../ui/field.jsx';

/**
 * The trip's dates as one phrase, in the reader's own locale.
 *
 * `Intl.DateTimeFormat.prototype.formatRange` is the right tool and the
 * reason is worth stating: hand-composing "14 to " + the end date
 * produced "14 to Dec 16, 2026" for an American reader, because `to`
 * assumes the day comes before the month and en-US puts it after.
 * `formatRange` knows - it gives "Dec 14 – 16, 2026" there and
 * "14–16 Dec 2026" in Britain, and it collapses the shared month or
 * year by itself.
 *
 * Falls back to two formatted dates where `formatRange` is missing, and
 * to a plain day count when the trip has no dates at all.
 */
export function dateRangeLabel(startDate, endDate, days) {
  const start = startDate ? new Date(`${startDate}T00:00:00`) : null;

  if (!start || Number.isNaN(start.getTime())) {
    return `${days || 1} day${days === 1 ? '' : 's'}`;
  }

  const options = { day: 'numeric', month: 'short', year: 'numeric' };
  const formatter = new Intl.DateTimeFormat(undefined, options);

  const end = endDate ? new Date(`${endDate}T00:00:00`) : null;
  if (!end || Number.isNaN(end.getTime())) return formatter.format(start);

  try {
    return formatter.formatRange(start, end);
  } catch {
    return `${formatter.format(start)} to ${formatter.format(end)}`;
  }
}

const BUDGET_LABELS = {
  low: 'Budget',
  medium: 'Mid-range',
  high: 'Comfortable',
};

export default function SummaryBar({
  trip,
  onEditSearch,
  onShare,
  onPrint,
  onCalendar,
  calendarDisabledReason = '',
  children,
}) {
  const travellers = trip?.travellers ?? 2;
  const style = [BUDGET_LABELS[trip?.budget] || 'Mid-range', trip?.pace || 'balanced']
    .filter(Boolean)
    .join(', ');

  return (
    <div
      className="border-b border-line bg-surface"
      data-testid="summary-bar"
    >
      <div className="mx-auto w-full max-w-(--container-content) px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          {/* ------------------- the question, read back ------------------- */}
          {/*
            * The landing page's column widths do not fit here. There the
            * fifth cell is a full "Plan my trip" CTA and the fourth is a
            * short budget word; here the fifth is a modest "Edit search"
            * and the fourth is "Mid-range, relaxed", which was being
            * truncated to "Mid-ra…" - two words at 26px need about
            * 250px. Style gets the room, the button takes only what it
            * needs, and the short cells give up what they do not use.
            *
            * DATES needs almost as much as STYLE, which is not obvious
            * from the canvas: it reads "14-16 Dec 2026" in Britain but
            * "Dec 14 - 16, 2026" in America, and the American form is
            * the longer one. Sized for the longer.
            */}
          <FieldRow className="hidden min-w-0 flex-1 basis-[560px] md:grid md:grid-cols-[0.95fr_1.3fr_0.7fr_1.4fr_auto]">
            <Field
              as="div"
              label="Trip"
              value={trip?.destination || 'Your trip'}
              data-testid="summary-destination"
            />
            <Field
              as="div"
              label="Dates"
              value={dateRangeLabel(trip?.startDate, trip?.endDate, trip?.days)}
              data-testid="summary-dates"
            />
            <Field
              as="div"
              label="Travellers"
              value={`${travellers} adult${travellers === 1 ? '' : 's'}`}
            />
            <Field as="div" label="Style" value={style} />

            <Button
              variant="outline"
              onClick={onEditSearch}
              data-testid="edit-search"
              className="m-3 self-center"
            >
              <Pencil aria-hidden="true" />
              Edit search
            </Button>
          </FieldRow>

          {/* ---------------------- the same, on a phone -------------------- */}
          {/*
            * ONE LINE BELOW `md`, NOT FOUR STACKED CELLS.
            *
            * Stacked, the four fields were 560px of a 844px screen, so
            * the plan itself - the thing you came for - started below
            * the fold on every phone. The summary's job is to let you
            * catch a wrong date at a glance, and a sentence does that in
            * a tenth of the height. The full row returns at `md`, where
            * there is room for it.
            */}
          <div
            className="flex w-full min-w-0 items-start justify-between gap-3 md:hidden"
            data-testid="summary-compact"
          >
            <p className="min-w-0 text-[13px] text-muted">
              <strong className="block text-[19px] leading-tight font-bold text-text">
                {trip?.destination || 'Your trip'}
              </strong>
              {dateRangeLabel(trip?.startDate, trip?.endDate, trip?.days)} ·{' '}
              {travellers} adult{travellers === 1 ? '' : 's'} · {style}
            </p>

            <Button
              variant="outline"
              size="sm"
              onClick={onEditSearch}
              data-testid="edit-search-compact"
              className="shrink-0"
            >
              <Pencil aria-hidden="true" />
              Edit
            </Button>
          </div>

          {/* ------------------------ take it with you ---------------------- */}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={onShare} data-testid="share-link">
              <Link2 aria-hidden="true" />
              Share link
            </Button>

            <Button variant="outline" onClick={onPrint} data-testid="print-trip">
              <Printer aria-hidden="true" />
              Print or save PDF
            </Button>

            <Button
              variant="outline"
              onClick={onCalendar}
              disabled={Boolean(calendarDisabledReason)}
              // Disabled WITH a reason. A dead button with no
              // explanation is the single most common way a feature
              // reads as broken.
              title={calendarDisabledReason || 'Download a .ics file of every stop'}
              data-testid="add-calendar"
            >
              <CalendarPlus aria-hidden="true" />
              Add to calendar
            </Button>

            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
