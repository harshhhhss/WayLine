/**
 * The trip page.
 *
 * LAYOUT, AND THE REASONING BEHIND IT
 * One day at a time on the left, a 380px rail on the right. The canvas
 * chose one day rather than all of them, and it is right: a day is about
 * fifteen hundred pixels of rows, so stacking three means you are always
 * scrolling past days you are not editing. The cost of showing one day
 * is that the other days are not there to drag onto - which is why the
 * day tabs are themselves the drop targets. See DayTabs.jsx.
 *
 * The rail is sticky because the map is what you glance at constantly
 * while editing, and a map you have to scroll back to is a map you stop
 * using. Below `lg` it moves under the day, because a sticky map on a
 * 390px screen eats the half of the viewport you need for the list.
 *
 * WHERE STATE LIVES
 * This component owns everything that is about LOOKING at the trip -
 * which day is selected, which stop is hovered, what is locked, the
 * pending tweak, the driver card. The trip itself belongs to App,
 * because it is what gets saved. Anything that changes the plan goes up
 * through a callback and comes back down as new data, so there is
 * exactly one copy of the itinerary and no chance of two.
 *
 * `activeStop` is here rather than in either of the two components that
 * use it, because the map and the row list are two views of one thing
 * and both ends have to read the same value.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { ClipboardCopy, Loader2, RefreshCw } from 'lucide-react';

import { fetchInsights, repaceTrip, tweakTrip } from '../../api.js';
import { Button } from '../ui/button.jsx';
import { Toast } from '../Feedback.jsx';
import { useTripActions } from '../TripActions.jsx';

import SummaryBar from './SummaryBar.jsx';
import DayTabs from './DayTabs.jsx';
import DayPlan from './DayPlan.jsx';
import TripSidebar from './TripSidebar.jsx';
import TweakBar from './TweakBar.jsx';
import { RainPlan } from './Insights.jsx';
import DriverCard, { DriverCardTrigger } from './DriverCard.jsx';

const PACES = ['relaxed', 'balanced', 'packed'];

const realStops = (day) => (day?.stops ?? []).filter((s) => s.type === 'stop');

/** Scheduled days -> the {places} payload the server routes expect. */
export function toPayloadDays(days) {
  return days.map((day) => ({
    city: day.city,
    date: day.date,
    cityIndex: day.cityIndex,
    places: realStops(day),
  }));
}

export default function TripPage({
  trip,
  days,
  unscheduled = [],
  summary,
  busy = false,
  onRemoveStop,
  onMoveStop,
  onAddToDay,
  onRegenerate,
  onApplyItinerary,
  onEditSearch,
}) {
  /*
   * Copy, share, print and the calendar file, from one implementation.
   * The summary bar draws the buttons the canvas asks for; the
   * behaviour - clipboard fallback included - stays where it was
   * written and tested.
   */
  const actions = useTripActions(trip);

  const [activeDay, setActiveDay] = useState(1);
  const [activeStop, setActiveStop] = useState(null);
  const [locked, setLocked] = useState(() => new Set());
  const [driverOpen, setDriverOpen] = useState(false);

  const [insights, setInsights] = useState(null);
  const [insightsError, setInsightsError] = useState('');

  const [dragging, setDragging] = useState(null);
  const [announcement, setAnnouncement] = useState('');

  const [pace, setPace] = useState(trip?.pace || 'balanced');
  const [repacing, setRepacing] = useState(false);
  /** What the last pace change actually did, in the user's terms. */
  const [paceNote, setPaceNote] = useState('');

  const [tweakPending, setTweakPending] = useState(false);
  const [tweakResult, setTweakResult] = useState(null);
  const [tweakError, setTweakError] = useState('');
  /** The itinerary as it was before the last kept change. Undo is local. */
  const [undoSnapshot, setUndoSnapshot] = useState(null);

  const currentDay = useMemo(
    () => days.find((d) => d.day === activeDay) || days[0],
    [days, activeDay]
  );

  /*
   * A day that disappears - the last stop removed, a shorter trip after a
   * tweak - must not leave the page pointing at nothing.
   */
  useEffect(() => {
    if (days.length && !days.some((d) => d.day === activeDay)) {
      setActiveDay(days[0].day);
    }
  }, [days, activeDay]);

  /* ----------------------------- insights ---------------------------- */

  useEffect(() => {
    if (!days.length) return undefined;

    let cancelled = false;
    setInsightsError('');

    fetchInsights({ days: toPayloadDays(days) })
      .then((data) => {
        if (!cancelled) setInsights(data);
      })
      .catch((error) => {
        if (!cancelled) setInsightsError(error.message);
      });

    return () => {
      cancelled = true;
    };
  }, [days]);

  /* ------------------------------ locking ---------------------------- */

  const toggleLock = useCallback((stop) => {
    setLocked((current) => {
      const next = new Set(current);
      if (next.has(stop.name)) next.delete(stop.name);
      else next.add(stop.name);
      return next;
    });
  }, []);

  /* ----------------------------- dragging ---------------------------- */

  const sensors = useSensors(
    useSensor(PointerSensor, {
      // A few pixels of slop, so a click on the handle stays a click and
      // does not start a drag nobody asked for.
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  /** name -> day number, for working out where a drag started. */
  const dayOfStop = useMemo(() => {
    const map = new Map();
    for (const day of days) {
      for (const stop of realStops(day)) map.set(stop.name, day.day);
    }
    return map;
  }, [days]);

  function handleDragStart(event) {
    const name = event.active.id;
    const stop = days.flatMap(realStops).find((s) => s.name === name) || null;
    setDragging(stop);
    setAnnouncement(
      `Picked up ${name}. Use the arrow keys to reach another day's tab, then space to drop it there.`
    );
  }

  function handleDragEnd(event) {
    const { active, over } = event;
    setDragging(null);

    if (!over) {
      setAnnouncement('Move cancelled.');
      return;
    }

    const from = dayOfStop.get(active.id);
    const to =
      typeof over.id === 'string' && over.id.startsWith('day-')
        ? Number(over.id.slice(4))
        : dayOfStop.get(over.id);

    if (!to || from === to) {
      /*
       * Reordering WITHIN a day does not land, and this says why rather
       * than letting the row snap back in silence.
       *
       * The optimizer re-derives the order every time it times a day -
       * that is how the clock, the travel gaps, the lunch rule and the
       * 19:00 ceiling stay consistent. Honouring a hand-made order needs
       * one additive flag there; the optimizer is ringfenced, so the
       * flag is written up rather than smuggled in. See
       * docs/unverified.md.
       */
      setAnnouncement(
        from === to
          ? 'The order inside a day is set by the optimizer to shorten the route. Drop this on another day to move it.'
          : 'Move cancelled.'
      );
      return;
    }

    setAnnouncement(`Moved ${active.id} to day ${to}.`);
    onMoveStop?.(active.id, from, to);
    setActiveDay(to);
  }

  /* ------------------------------- pace ------------------------------ */

  /**
   * Slower or faster, one step at a time.
   *
   * Optimizer only - no model call and no geocoding, so it is free and
   * the badges on every stop stay exactly as they were. Whatever no
   * longer fits lands in the set-aside list, where it can be put back.
   */
  async function changePace(direction) {
    const index = PACES.indexOf(pace);
    const next = PACES[direction === 'slower' ? index - 1 : index + 1];
    if (!next) return;

    const before = days.reduce((n, day) => n + realStops(day).length, 0);

    setRepacing(true);
    setTweakError('');
    setPaceNote('');

    try {
      const result = await repaceTrip({
        days: toPayloadDays(days),
        unscheduled,
        pace: next,
      });
      // Snapshot BEFORE applying, so undo restores what was on screen.
      setUndoSnapshot({ days, unscheduled });
      setPace(result.pace);
      onApplyItinerary?.(result.itinerary, result.summary);

      /*
       * REPORT WHAT HAPPENED, NOT WHAT WAS ASKED FOR.
       *
       * "Slower pace" asks for fewer stops a day, and usually that is
       * what it gets. But the target is `stopsPerDay x days`, so on a
       * trip that already has fewer places than the slower target,
       * re-running the optimizer can fit a previously set-aside stop
       * back in - pressing "Slower pace" and watching the trip grow.
       * That is the right plan and the wrong story, so the line below
       * tells the actual story rather than repeating the request.
       */
      const after = result.itinerary.days.reduce(
        (n, day) => n + day.stops.filter((s) => s.type === 'stop').length,
        0
      );
      const moved = after - before;
      setPaceNote(
        moved === 0
          ? `Now a ${result.pace} pace. The same ${after} stops still fit.`
          : moved < 0
            ? `Now a ${result.pace} pace. ${-moved} stop${moved === -1 ? '' : 's'} set aside below — nothing was deleted.`
            : `Now a ${result.pace} pace. ${moved} set-aside stop${moved === 1 ? '' : 's'} fitted back in.`
      );
      setAnnouncement(`Pace changed to ${result.pace}.`);
    } catch (error) {
      setTweakError(error.message);
    } finally {
      setRepacing(false);
    }
  }

  /* ------------------------------- tweak ----------------------------- */

  async function runTweak(instruction) {
    setTweakPending(true);
    setTweakError('');
    setTweakResult(null);

    try {
      const result = await tweakTrip({
        days: toPayloadDays(days),
        unscheduled,
        instruction,
        destination: trip?.destination || '',
      });
      setTweakResult(result);
    } catch (error) {
      setTweakError(error.message);
    } finally {
      setTweakPending(false);
    }
  }

  function keepTweak() {
    if (!tweakResult?.itinerary) return;
    setUndoSnapshot({ days, unscheduled });
    onApplyItinerary?.(tweakResult.itinerary, tweakResult.summaryStats);
    setTweakResult(null);
  }

  function undoChange() {
    if (!undoSnapshot) return;
    onApplyItinerary?.(
      { days: undoSnapshot.days, unscheduled: undoSnapshot.unscheduled },
      null
    );
    setUndoSnapshot(null);
    setAnnouncement('Change undone.');
  }

  const lockedCount = locked.size;
  const working = busy || repacing;

  /** Per person, which is how the canvas states it and how people think. */
  const travellers = Math.max(1, Number(trip?.travellers) || 1);
  const dayCostPerPerson = Math.round((currentDay?.totalCost ?? 0) / travellers);

  return (
    <div className="pb-12">
      {/*
        * THE DEMO SAYS SO, ON THE PLAN ITSELF.
        *
        * The public demo runs without a model key, so the places come
        * from a curated sample library rather than from a model. Every
        * other claim on this page - the verification score, the
        * provenance receipts, the optimizer's saving - is still real
        * and still computed from these places, which is exactly why
        * the banner has to be here: the page looks entirely credible,
        * and the one thing that is not real about it is invisible
        * without being stated.
        */}
      {trip?.meta?.demoMode ? (
        <div
          className="border-b border-estimate bg-estimate-bg px-4 py-2.5 text-center text-[13px] text-estimate-text sm:px-6"
          data-testid="demo-banner"
          role="status"
        >
          <strong className="font-semibold">Demo mode: sample places.</strong>{' '}
          No model key is configured, so the places come from a curated
          sample list. They are still checked against OpenStreetMap, and the
          times, route and score below are computed the same way as a real
          trip.
        </div>
      ) : null}

      <SummaryBar
        trip={trip}
        onEditSearch={onEditSearch}
        onShare={actions.share}
        onPrint={actions.print}
        onCalendar={actions.calendar}
        calendarDisabledReason={actions.calendarDisabledReason}
      >
        <DriverCardTrigger
          onClick={() => setDriverOpen(true)}
          disabled={!currentDay}
        />

        {/*
          * KEPT, even though the canvas does not draw it.
          *
          * The canvas's three buttons are share, print and calendar. Plain
          * text is a fourth thing none of those gives you: it is what goes
          * into a message to the person you are travelling with, and it is
          * the only export that works when the print dialog and the
          * clipboard API are both awkward - there is a textarea fallback
          * behind it. Removing a working export to match a drawing would
          * be losing a capability for a tidier screenshot.
          */}
        <Button variant="ghost" onClick={actions.copy} data-testid="copy-text">
          <ClipboardCopy aria-hidden="true" />
          {actions.notice ? 'Copied' : 'Copy as text'}
        </Button>

        <Button
          variant="outline"
          onClick={() => onRegenerate?.([...locked])}
          disabled={working}
          data-testid="regenerate"
          title={
            lockedCount
              ? `${lockedCount} stop${lockedCount === 1 ? '' : 's'} locked and will be kept`
              : 'Nothing is locked, so every stop may move'
          }
        >
          {working ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          Regenerate
          {lockedCount ? (
            <span className="ml-0.5 rounded-pill bg-ink-tint px-1.5 text-[11px] text-ink-on-tint tabular">
              {lockedCount} kept
            </span>
          ) : null}
        </Button>
      </SummaryBar>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => {
          setDragging(null);
          setAnnouncement('Move cancelled.');
        }}
      >
        <div className="mx-auto w-full max-w-(--container-content) px-4 py-6 sm:px-6">
          <DayTabs
            days={days}
            activeDay={activeDay}
            onSelect={setActiveDay}
            dragging={Boolean(dragging)}
          >
            {currentDay ? (
              <p className="text-[13px] text-muted tabular" data-testid="day-end">
                Day ends {currentDay.endTime || '—'} ·{' '}
                {/* Labelled an estimate, every single time a number of
                    money appears. Wayline has no price feed. */}
                about ₹{dayCostPerPerson.toLocaleString('en-IN')} per person{' '}
                <span className="text-subtle">(estimate)</span>
              </p>
            ) : null}
          </DayTabs>

          <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            {/* ---------------------- the active day --------------------- */}
            <div className="min-w-0 space-y-5">
              <DayPlan
                day={currentDay}
                locked={locked}
                activeStop={activeStop}
                busy={working}
                pace={pace}
                onActivateStop={setActiveStop}
                onToggleLock={toggleLock}
                onRemove={onRemoveStop}
                onRepace={changePace}
                paceNote={paceNote}
                onAddStop={() =>
                  document
                    .querySelector('[data-testid="tweak-input"]')
                    ?.focus({ preventScroll: false })
                }
              />

              <TweakBar
                onTweak={runTweak}
                onKeep={keepTweak}
                onDiscard={() => {
                  setTweakResult(null);
                  setTweakError('');
                }}
                onUndo={undoChange}
                canUndo={Boolean(undoSnapshot)}
                pending={tweakPending}
                result={tweakResult}
                error={tweakError}
              />

              {/*
                * The rain plan sits here rather than in the rail because
                * it is a proposed REORDER of this day, and a diff of the
                * rows belongs beside the rows it is about.
                */}
              <RainPlan insights={insights} activeDay={activeDay} />

              {unscheduled.length ? (
                <section className="rounded-sm border border-dashed border-line-strong bg-surface-alt p-4">
                  <h3 className="text-[15px] font-bold text-text">
                    Set aside ({unscheduled.length})
                  </h3>
                  <p className="mt-1 text-[12px] text-muted">
                    Nothing here is lost. Put a stop back into any day and the
                    optimizer re-times that day around it.
                  </p>

                  <ul className="mt-3 space-y-2" data-testid="unscheduled-list">
                    {unscheduled.map((place) => (
                      <li
                        key={place.name}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xs border border-line bg-surface p-2.5"
                      >
                        <span className="min-w-0 text-[13px]">
                          <strong className="font-semibold text-text">
                            {place.name}
                          </strong>
                          {place.localName && place.localName !== place.name ? (
                            <span
                              className="ml-1.5 text-muted"
                              data-testid="local-name"
                            >
                              {place.localName}
                            </span>
                          ) : null}
                          {place.reason ? (
                            <span className="block text-[12px] text-subtle">
                              {place.reason}
                            </span>
                          ) : null}
                        </span>

                        <span className="flex shrink-0 flex-wrap gap-1">
                          {days.map((day) => (
                            <Button
                              key={day.day}
                              variant="outline"
                              size="sm"
                              onClick={() => onAddToDay?.(place, day.day)}
                              disabled={working}
                              data-testid="add-to-day"
                            >
                              Day {day.day}
                            </Button>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>

            {/* ------------------------- the rail ------------------------ */}
            <TripSidebar
              trip={trip}
              day={currentDay}
              days={days}
              insights={insights}
              insightsError={insightsError}
              activeStop={activeStop}
              onActivateStop={setActiveStop}
            />
          </div>

          {/*
            * The credits strip, on the page rather than only in a footer,
            * because every claim above it depends on them: the map data,
            * the photographs, and the fact that the numbers are estimates.
            */}
          <p
            className="mt-8 rounded-sm bg-footer px-4 py-3 text-[12px] text-white/70"
            data-testid="trip-credits"
          >
            Map data © OpenStreetMap contributors (ODbL). Photographs from
            Wikimedia Commons, with author and licence on each one. Costs,
            opening hours and travel times are estimates, not quotes — check
            anything you are relying on.
          </p>
        </div>

        {/* The drag preview. Without it the row vanishes mid-drag and you
            are moving an invisible thing. */}
        <DragOverlay>
          {dragging ? (
            <div className="pointer-events-none rounded-xs border border-ink bg-surface px-3 py-2">
              <p className="text-[13px] font-bold text-text">{dragging.name}</p>
              <p className="text-[12px] text-muted">
                Drop on another day&rsquo;s tab
              </p>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* Narration for an interaction that is otherwise purely visual. */}
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
        {actions.notice}
      </span>

      {/* What the share and calendar buttons actually did, where a
          sighted user can see it. */}
      {actions.notice ? (
        <p
          className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-xs border border-line bg-surface px-3 py-2 text-[13px] text-text shadow-sm"
          data-testid="action-notice"
        >
          {actions.notice}
        </p>
      ) : null}

      <Toast message={actions.error} onDismiss={actions.clearError} />

      <DriverCard
        stops={currentDay?.stops ?? []}
        open={driverOpen}
        onOpenChange={setDriverOpen}
      />
    </div>
  );
}
