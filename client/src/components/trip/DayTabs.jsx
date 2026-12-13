/**
 * The day tabs, which are also the drop targets for moving a stop to
 * another day.
 *
 * WHY THE TABS ARE THE DROP TARGETS
 * The canvas shows ONE day at a time. That is the right call - a day is
 * about fifteen hundred pixels of rows, and stacking three of them means
 * you are always scrolling past a day you are not editing. But it
 * removes the obvious way to move a stop to Tuesday: Tuesday is not on
 * screen.
 *
 * So the tab is the target. Pick up a stop and the tabs light up as
 * places to put it, which is both the shortest possible drag and the
 * one thing already on screen that means "Tuesday". It also works from
 * the keyboard for free, because dnd-kit treats a droppable as a
 * keyboard destination like any other.
 *
 * `aria-selected` is on the tab, `role="tab"` with a matching
 * `role="tabpanel"` on the day below, so this reads as a real tab set
 * rather than a row of buttons.
 */

import { useDroppable } from '@dnd-kit/core';

import { cn } from '../../lib/cn.js';

/** "Mon 14 Dec", or '' when the trip has no dates. */
export function dayDateLabel(date) {
  if (!date) return '';
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

const realStops = (day) => (day?.stops ?? []).filter((s) => s.type === 'stop');

function DayTab({ day, active, dragging, onSelect }) {
  const stops = realStops(day).length;
  const date = dayDateLabel(day.date);

  /*
   * The droppable is registered unconditionally - dnd-kit needs the
   * target to exist before the drag starts, so it cannot be mounted only
   * while dragging. `dragging` just changes how it looks.
   */
  const { setNodeRef, isOver } = useDroppable({ id: `day-${day.day}` });

  return (
    <button
      ref={setNodeRef}
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls={`day-panel-${day.day}`}
      onClick={() => onSelect(day.day)}
      data-testid="day-tab"
      data-day={day.day}
      /*
       * The count, as a number rather than as words to be scraped back
       * out. A check that read the tab's text got 13 from "Day 1" +
       * "3 stops", because the two spans join with no space between
       * them - so a three-day trip of 14 stops counted as 74.
       */
      data-stops={stops}
      data-over={isOver ? 'true' : 'false'}
      className={cn(
        'min-w-[128px] rounded-xs border px-4 py-2.5 text-left transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
        active
          ? 'border-ink bg-ink-tint'
          : 'border-line-strong bg-surface hover:border-ink',
        // During a drag every tab is a target, and the one under the
        // pointer says so more loudly than the selected one does.
        dragging && 'border-dashed',
        isOver && 'border-solid border-ink bg-ink-tint ring-2 ring-ink'
      )}
    >
      <span
        className={cn(
          'block text-[15px] font-bold',
          active ? 'text-ink-on-tint' : 'text-text'
        )}
      >
        Day {day.day}
      </span>
      <span className="mt-0.5 block text-[12px] text-subtle">
        {date ? `${date} · ` : ''}
        {stops} stop{stops === 1 ? '' : 's'}
      </span>
    </button>
  );
}

export default function DayTabs({
  days,
  activeDay,
  onSelect,
  dragging = false,
  children,
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div
        role="tablist"
        aria-label="Days of this trip"
        className="flex flex-wrap gap-2"
      >
        {days.map((day) => (
          <DayTab
            key={day.day}
            day={day}
            active={day.day === activeDay}
            dragging={dragging}
            onSelect={onSelect}
          />
        ))}
      </div>

      {/* The active day's end time and estimated cost. */}
      {children}
    </div>
  );
}
