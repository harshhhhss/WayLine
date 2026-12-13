/**
 * One day: its rows, the dotted travel connectors between them, and the
 * bar that changes the trip.
 *
 * WHAT A DRAG DOES, AND WHAT IT DOES NOT
 * Dragging a stop onto another day's tab moves it to that day. That is
 * a MEMBERSHIP decision and it is the user's, so it is sent to the
 * server and the whole plan comes back re-timed.
 *
 * Dragging a stop up or down WITHIN a day currently does not stick, and
 * the note under the rows says so rather than letting it snap back in
 * silence. The reason is structural: the clock, the travel gaps, the
 * lunch rule and the 19:00 ceiling all live in the optimizer, which
 * re-derives the order every time it times a day. Honouring a hand-made
 * order needs one additive change there - a `keepOrder` flag on
 * `scheduleDays` - and the optimizer is ringfenced, so the flag is
 * written up in docs/unverified.md rather than smuggled in. A local
 * re-timing in the browser would be a second implementation of
 * scheduling, and the two would drift within a week.
 *
 * So the rows are sortable and the handles are real, because the
 * cross-day path uses the same handles - but the only move that lands
 * is onto a tab.
 */

import { Fragment } from 'react';
import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CalendarDays, Plus, Rabbit, Turtle, TriangleAlert, UtensilsCrossed } from 'lucide-react';

import { cn } from '../../lib/cn.js';
import { Button } from '../ui/button.jsx';
import StopRow, { TravelConnector, duration } from './StopRow.jsx';

const realStops = (day) => (day?.stops ?? []).filter((s) => s.type === 'stop');

/** The lunch block, when the optimizer had to insert one. */
function LunchRow({ lunch }) {
  return (
    <li
      className="flex items-center gap-3 rounded-sm border border-dashed border-line-strong bg-surface-alt px-3.5 py-2.5"
      data-testid="lunch-row"
    >
      <UtensilsCrossed className="size-4 shrink-0 text-subtle" aria-hidden="true" />
      <span className="text-[13px] text-muted">
        <strong className="font-semibold text-text">Lunch</strong>{' '}
        {lunch.startTime}–{lunch.endTime}
        {lunch.servedBy ? ` · at ${lunch.servedBy}` : ''}
      </span>
    </li>
  );
}

export default function DayPlan({
  day,
  locked,
  activeStop,
  busy = false,
  pace,
  paceNote = '',
  onActivateStop,
  onToggleLock,
  onRemove,
  onOpenStop,
  onRepace,
  onAddStop,
}) {
  if (!day) return null;

  const stops = realStops(day);
  const items = day.stops ?? [];

  return (
    <section
      id={`day-panel-${day.day}`}
      role="tabpanel"
      aria-label={`Day ${day.day}${day.city ? `, ${day.city}` : ''}`}
      data-testid="day-panel"
      data-day={day.day}
      className={cn('min-w-0 transition-opacity', busy && 'pointer-events-none opacity-60')}
    >
      {stops.length === 0 ? (
        <p className="rounded-sm border border-dashed border-line-strong px-4 py-10 text-center text-[13px] text-subtle">
          Nothing on this day yet. Drag a stop onto its tab, or add one from
          the list below.
        </p>
      ) : (
        <SortableContext
          items={stops.map((s) => s.name)}
          strategy={verticalListSortingStrategy}
        >
          <ol className="space-y-2" data-testid="stop-list">
            {items.map((item, index) => {
              if (item.type === 'lunch') {
                return <LunchRow key={`lunch-${index}`} lunch={item} />;
              }

              const position = stops.indexOf(item);

              /*
               * A fragment, not a wrapper element. Both the connector
               * and the row are <li>, and the direct child of an <ol>
               * has to be an <li> - wrapping the pair in a div would
               * make the list invalid and, more to the point, would
               * break how a screen reader counts the stops.
               */
              return (
                <Fragment key={item.name}>
                  {/* The gap travelled to get here, above the row it
                      belongs to, so the number sits between the two
                      places it is about. */}
                  <TravelConnector minutes={item.travelFromPrevMin} />

                  <StopRow
                    stop={item}
                    index={position}
                    locked={locked.has(item.name)}
                    active={activeStop === item.name}
                    onActivate={onActivateStop}
                    onOpen={onOpenStop}
                    onToggleLock={onToggleLock}
                    onRemove={onRemove}
                  />
                </Fragment>
              );
            })}
          </ol>
        </SortableContext>
      )}

      {/* The optimizer's 19:00 ceiling, said out loud rather than left
          for someone to notice that nothing more will go in. */}
      {day.endMin >= 19 * 60 ? (
        <p
          className="mt-3 flex items-start gap-1.5 rounded-xs bg-estimate-bg px-2.5 py-2 text-[12px] text-estimate-text"
          data-testid="day-full"
        >
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          This day runs to the 19:00 limit. Anything more will not fit, so a
          new stop will push another one out.
        </p>
      ) : null}

      {/* ------------------------ change this trip ------------------------ */}
      <div
        className="mt-5 rounded-sm border border-line bg-surface-alt p-3.5"
        data-testid="change-bar"
      >
        <h3 className="text-[15px] font-bold text-text">Change this trip</h3>
        <p className="mt-1 text-[12px] text-muted">
          Move a stop to another day by dragging it onto that day&rsquo;s tab,
          remove one, or ask for a different pace. The route and the times are
          recomputed by the optimizer every time.
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onRepace?.('slower')}
            disabled={busy || pace === 'relaxed'}
            data-testid="pace-slower"
            title={
              pace === 'relaxed'
                ? 'Already the most relaxed pace'
                : 'Fewer stops a day. Nothing is deleted.'
            }
          >
            <Turtle aria-hidden="true" />
            Slower pace
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => onRepace?.('faster')}
            disabled={busy || pace === 'packed'}
            data-testid="pace-faster"
            title={
              pace === 'packed'
                ? 'Already the fullest pace'
                : 'More stops a day, pulled back from the set-aside list.'
            }
          >
            <Rabbit aria-hidden="true" />
            Faster pace
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={onAddStop}
            disabled={busy}
            data-testid="add-stop"
          >
            <Plus aria-hidden="true" />
            Add a stop
          </Button>
        </div>

        {paceNote ? (
          <p
            className="mt-2.5 rounded-xs bg-ink-tint px-2.5 py-2 text-[12px] text-ink-on-tint"
            data-testid="pace-note"
          >
            {paceNote}
          </p>
        ) : null}

        <p className="mt-2.5 text-[11px] text-subtle">
          A pace change only re-sorts the places this trip already has. No new
          suggestion is requested and nothing is re-verified, so it costs
          nothing and the badges stay exactly as they were.
        </p>
      </div>

      {/* Says plainly what dragging controls. Without it, a stop that
          snaps back reads as a broken feature. */}
      <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-subtle">
        <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
        <span>
          Drag a stop onto{' '}
          <strong className="font-medium text-muted">another day&rsquo;s tab</strong>, or
          press space on its handle and use the arrow keys. The order{' '}
          <em>within</em> a day is chosen by the optimizer to shorten the
          route.
        </span>
        <a
          href="#why-this-order"
          className="font-medium text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          data-testid="why-this-order-link"
        >
          Why this order?
        </a>
      </p>

      {/* The day's own footer line, repeated from the tab row for
          anyone who scrolled past it. */}
      <p className="mt-2 text-[12px] text-subtle tabular">
        Day ends {day.endTime || '—'} ·{' '}
        {duration(day.totalTravelMin ?? 0)} of it moving between stops
      </p>
    </section>
  );
}
