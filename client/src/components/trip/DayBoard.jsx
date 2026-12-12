/**
 * The days, and moving stops between them.
 *
 * WHAT THE BROWSER IS AND IS NOT ALLOWED TO DECIDE
 * Dragging decides MEMBERSHIP - which day a stop belongs to. It does not
 * decide times, order within the day, travel gaps, where lunch goes or
 * whether the day now runs past 19:00. All of that is recomputed by the
 * optimizer on the server, through the existing reschedule route. Patching
 * the clock locally would be a second implementation of scheduling, and
 * the two would drift.
 *
 * So a drop produces one call, and the answer replaces the board.
 *
 * KEYBOARD IS A FIRST-CLASS PATH, NOT A FALLBACK. `KeyboardSensor` with
 * dnd-kit's sortable coordinate getter means Tab to a handle, Space to
 * lift, arrows to move, Space to drop, Escape to cancel - and the live
 * region below announces each step, because a drag you cannot see is
 * useless without one.
 */

import { useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { useDroppable } from '@dnd-kit/core';
import { CalendarDays, Route, Clock, TriangleAlert } from 'lucide-react';

import { cn } from '../../lib/cn.js';
import StopCard from './StopCard.jsx';

/** A day's stops, excluding lunch blocks and anything without a position. */
const stopsOf = (day) => (day?.stops ?? []).filter((s) => s.type === 'stop');

function DayColumn({ day, locked, onToggleLock, onRemove, isOver }) {
  const stops = stopsOf(day);
  const { setNodeRef } = useDroppable({ id: `day-${day.day}` });

  const lunch = (day.stops ?? []).find((s) => s.type === 'lunch');

  return (
    <section
      ref={setNodeRef}
      data-testid="day-column"
      data-day={day.day}
      className={cn(
        'rounded-xl border border-line bg-sunken p-3 transition-colors',
        isOver && 'border-primary bg-primary-soft/40'
      )}
      aria-label={`Day ${day.day}${day.city ? `, ${day.city}` : ''}`}
    >
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2 px-1">
        <h3 className="text-base font-bold text-fg">
          Day {day.day}
          {day.date ? (
            <span className="ml-2 text-[13px] font-normal text-muted">
              {new Date(`${day.date}T00:00:00`).toLocaleDateString(undefined, {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
              })}
            </span>
          ) : null}
        </h3>

        <p className="flex items-center gap-3 text-[12px] text-muted tabular">
          <span className="inline-flex items-center gap-1">
            <Route className="size-3" aria-hidden="true" />
            {(day.distanceKm ?? 0).toFixed(1)} km
          </span>
          <span className="inline-flex items-center gap-1" data-testid="day-end">
            <Clock className="size-3" aria-hidden="true" />
            ends {day.endTime || '—'}
          </span>
        </p>
      </header>

      {stops.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[13px] text-subtle">
          Nothing here yet. Drag a stop in.
        </p>
      ) : (
        <SortableContext
          items={stops.map((s) => s.name)}
          strategy={verticalListSortingStrategy}
        >
          <ol className="space-y-2">
            {stops.map((stop, index) => (
              <StopCard
                key={stop.name}
                stop={stop}
                index={index}
                locked={locked.has(stop.name)}
                onToggleLock={onToggleLock}
                onRemove={onRemove}
              />
            ))}
          </ol>
        </SortableContext>
      )}

      {lunch ? (
        <p className="mt-2 px-1 text-[12px] text-subtle">
          Lunch {lunch.startTime}–{lunch.endTime}
          {lunch.servedBy ? ` · at ${lunch.servedBy}` : ''}
        </p>
      ) : null}

      {/* The 19:00 ceiling is the optimizer's, and a day that hits it is
          worth saying out loud rather than leaving someone to notice. */}
      {day.endMin >= 19 * 60 ? (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-estimate-soft px-2 py-1.5 text-[12px] text-estimate">
          <TriangleAlert className="mt-px size-3 shrink-0" aria-hidden="true" />
          This day runs to the 19:00 limit. Anything more will not fit.
        </p>
      ) : null}
    </section>
  );
}

export default function DayBoard({
  days,
  locked,
  onToggleLock,
  onRemove,
  onMoveStop,
  busy = false,
}) {
  const [activeStop, setActiveStop] = useState(null);
  const [overDay, setOverDay] = useState(null);
  const [announcement, setAnnouncement] = useState('');

  const sensors = useSensors(
    useSensor(PointerSensor, {
      // A few pixels of slop, so a click on the handle is still a click
      // and does not start a drag the user did not mean.
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  /** name -> day number, for working out where a drag started and ended. */
  const dayOfStop = useMemo(() => {
    const map = new Map();
    for (const day of days) {
      for (const stop of stopsOf(day)) map.set(stop.name, day.day);
    }
    return map;
  }, [days]);

  function dayNumberFromId(id) {
    if (typeof id === 'string' && id.startsWith('day-')) {
      return Number(id.slice(4));
    }
    return dayOfStop.get(id) ?? null;
  }

  function handleDragStart(event) {
    const name = event.active.id;
    const day = days.find((d) => stopsOf(d).some((s) => s.name === name));
    const stop = stopsOf(day || {}).find((s) => s.name === name);
    setActiveStop(stop || null);
    setAnnouncement(`Picked up ${name}. Use the arrow keys to move it.`);
  }

  function handleDragOver(event) {
    setOverDay(dayNumberFromId(event.over?.id));
  }

  function handleDragEnd(event) {
    const { active, over } = event;
    setActiveStop(null);
    setOverDay(null);

    if (!over) {
      setAnnouncement('Move cancelled.');
      return;
    }

    const from = dayOfStop.get(active.id);
    const to = dayNumberFromId(over.id);

    if (!to || from === to) {
      /*
       * Reordering WITHIN a day is intentionally a no-op.
       *
       * The optimizer decides the order inside a day - that is its whole
       * job, and the "why this order" panel explains the result. Letting a
       * drag override it would mean the explanation no longer described
       * the plan. Moving a stop to a DIFFERENT day is a membership
       * decision, which is the user's.
       */
      setAnnouncement(
        from === to
          ? 'Order within a day is set by the optimizer. Drag to another day to move it.'
          : 'Move cancelled.'
      );
      return;
    }

    setAnnouncement(`Moved ${active.id} to day ${to}.`);
    onMoveStop?.(active.id, from, to);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setActiveStop(null);
        setOverDay(null);
        setAnnouncement('Move cancelled.');
      }}
    >
      {/*
        * One column, days stacked.
        *
        * A multi-column grid was the first attempt and was wrong: this
        * board already sits in the narrower half of a two-column page,
        * beside the sticky map. Splitting it again gave each day about
        * 240px, and a stop card - a time column, a thumbnail and a name -
        * does not fit in 240px. It wrapped to roughly one character per
        * line.
        *
        * Stacked, each day gets the full width of the column at every
        * breakpoint, and dragging between days still works because the
        * columns are drop targets regardless of how they are laid out.
        */}
      <div
        className={cn(
          'grid gap-4 transition-opacity',
          busy && 'pointer-events-none opacity-60'
        )}
        data-testid="day-board"
      >
        {days.map((day) => (
          <DayColumn
            key={day.day}
            day={day}
            locked={locked}
            onToggleLock={onToggleLock}
            onRemove={onRemove}
            isOver={overDay === day.day}
          />
        ))}
      </div>

      {/* The drag preview. Without it the card vanishes mid-drag and you
          are moving an invisible thing. */}
      <DragOverlay>
        {activeStop ? (
          <div className="pointer-events-none rounded-xl border border-primary bg-surface p-3 shadow-raised">
            <p className="text-sm font-semibold text-fg">
              {activeStop.name}
            </p>
            <p className="text-[12px] text-muted">
              {activeStop.category} · {activeStop.durationMin} min
            </p>
          </div>
        ) : null}
      </DragOverlay>

      {/* Screen-reader narration for a purely visual interaction. */}
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>

      {/*
        * Says plainly what dragging does and does not control.
        *
        * Without this, dragging a stop a few rows up and watching it snap
        * back reads as a broken feature rather than as a deliberate
        * division of labour - so the note names the division and links to
        * the panel that shows what the optimizer's ordering bought.
        */}
      <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-subtle">
        <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
        <span>
          Drag a stop onto <strong className="font-medium text-muted">another day</strong>, or
          press space on its handle and use the arrow keys. The order{' '}
          <em>within</em> a day is chosen by the optimizer to shorten the
          route, so it cannot be dragged.
        </span>
        <a
          href="#why-this-order"
          className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          data-testid="why-this-order-link"
        >
          Why this order?
        </a>
      </p>
    </DndContext>
  );
}
