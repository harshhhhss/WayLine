/**
 * The trip page.
 *
 * LAYOUT, AND THE REASONING BEHIND IT
 * Two columns on a desktop: the days on the left, where the editing
 * happens, and a sticky rail on the right holding the map and the three
 * explanations. The rail is sticky because the map is the thing you glance
 * at constantly while moving stops around, and a map you have to scroll
 * back to is a map you stop using. The summary bar is sticky for the same
 * reason applied to the verification score: it is the product's claim, and
 * a claim that scrolls away is not making itself.
 *
 * On a phone the rail moves below the days, because a sticky map on a
 * 390px screen eats the half of the viewport you need for the list.
 *
 * WHERE STATE LIVES
 * This component owns everything that is about LOOKING at the trip -
 * which day is selected, what is locked, the pending tweak, the driver
 * card. The trip itself belongs to App, because it is what gets saved.
 * Anything that changes the plan goes up through a callback and comes back
 * down as new data, so there is exactly one copy of the itinerary.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';

import { cn } from '../../lib/cn.js';
import { fetchInsights, tweakTrip } from '../../api.js';
import { Button } from '../ui/button.jsx';
import TripMap from '../TripMap.jsx';
import { dayColor } from '../../dayColors.js';

import SummaryBar from './SummaryBar.jsx';
import DayBoard from './DayBoard.jsx';
import Insights from './Insights.jsx';
import TweakBar from './TweakBar.jsx';
import DriverCard, { DriverCardTrigger } from './DriverCard.jsx';
import TripActions from '../TripActions.jsx';

/** Scheduled days -> the {places} payload the server routes expect. */
export function toPayloadDays(days) {
  return days.map((day) => ({
    city: day.city,
    date: day.date,
    cityIndex: day.cityIndex,
    places: (day.stops ?? []).filter((stop) => stop.type === 'stop'),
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
  onPrint,
  onCalendar,
  onExport,
}) {
  const [activeDay, setActiveDay] = useState(1);
  const [locked, setLocked] = useState(() => new Set());
  const [driverOpen, setDriverOpen] = useState(false);

  const [insights, setInsights] = useState(null);
  const [insightsError, setInsightsError] = useState('');

  const [tweakPending, setTweakPending] = useState(false);
  const [tweakResult, setTweakResult] = useState(null);
  const [tweakError, setTweakError] = useState('');
  /** The itinerary as it was before the last kept tweak. Undo is local. */
  const [undoSnapshot, setUndoSnapshot] = useState(null);

  const currentDay = useMemo(
    () => days.find((d) => d.day === activeDay) || days[0],
    [days, activeDay]
  );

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
    // Snapshot BEFORE applying, so undo restores what was on screen.
    setUndoSnapshot({ days, unscheduled });
    onApplyItinerary?.(tweakResult.itinerary, tweakResult.summaryStats);
    setTweakResult(null);
  }

  function undoTweak() {
    if (!undoSnapshot) return;
    onApplyItinerary?.(
      { days: undoSnapshot.days, unscheduled: undoSnapshot.unscheduled },
      null
    );
    setUndoSnapshot(null);
  }

  /* --------------------------- regenerate ---------------------------- */

  function regenerate() {
    onRegenerate?.([...locked]);
  }

  const lockedCount = locked.size;

  return (
    <div className="pb-16">
      <SummaryBar trip={trip} summary={summary}>
        <DriverCardTrigger
          onClick={() => setDriverOpen(true)}
          disabled={!currentDay}
        />

        <Button
          variant="outline"
          size="sm"
          onClick={regenerate}
          disabled={busy}
          data-testid="regenerate"
          title={
            lockedCount
              ? `${lockedCount} stop${lockedCount === 1 ? '' : 's'} locked and will be kept`
              : 'Nothing is locked, so every stop may move'
          }
        >
          {busy ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw aria-hidden="true" />
          )}
          Regenerate
          {lockedCount ? (
            <span className="ml-0.5 rounded-full bg-primary-soft px-1.5 text-[11px] text-primary-soft-fg tabular">
              {lockedCount} kept
            </span>
          ) : null}
        </Button>

        {/* Copy / Print / Calendar already exist, tested, with a
            clipboard fallback for insecure contexts and a disabled-with-a-
            reason calendar button. Reimplementing them here would be a
            second copy to keep in step. */}
        <TripActions trip={trip} />

      </SummaryBar>

      <div className="mx-auto w-full max-w-(--container-content) px-4 py-6 sm:px-6">
        {/* ------------------------- day tabs ------------------------- */}
        <div
          className="mb-4 flex flex-wrap gap-1.5"
          role="tablist"
          aria-label="Days"
        >
          {days.map((day) => (
            <button
              key={day.day}
              type="button"
              role="tab"
              aria-selected={day.day === activeDay}
              onClick={() => setActiveDay(day.day)}
              data-testid="day-tab"
              className={cn(
                'inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                day.day === activeDay
                  ? 'border-primary bg-primary-soft text-primary-soft-fg'
                  : 'border-line bg-surface text-muted hover:text-fg'
              )}
            >
              <span
                className="size-2 rounded-full"
                style={{ background: dayColor(day.day) }}
                aria-hidden="true"
              />
              Day {day.day}
              <span className="text-[11px] text-subtle tabular">
                {(day.stops ?? []).filter((s) => s.type === 'stop').length}
              </span>
            </button>
          ))}
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          {/* --------------------- days and tweaking -------------------- */}
          <div className="min-w-0 space-y-4">
            <DayBoard
              days={days}
              locked={locked}
              onToggleLock={toggleLock}
              onRemove={onRemoveStop}
              onMoveStop={onMoveStop}
              busy={busy}
            />

            <TweakBar
              onTweak={runTweak}
              onKeep={keepTweak}
              onDiscard={() => {
                setTweakResult(null);
                setTweakError('');
              }}
              onUndo={undoTweak}
              canUndo={Boolean(undoSnapshot)}
              pending={tweakPending}
              result={tweakResult}
              error={tweakError}
            />

            {unscheduled.length ? (
              <section className="rounded-xl border border-dashed border-line bg-sunken p-4">
                <h3 className="font-display text-sm font-semibold text-fg">
                  Did not fit ({unscheduled.length})
                </h3>
                <p className="mt-1 text-[12px] text-subtle">
                  Nothing here is lost. Put a stop back into any day and the
                  optimizer will re-time that day around it.
                </p>

                <ul className="mt-3 space-y-2" data-testid="unscheduled-list">
                  {unscheduled.map((place) => (
                    <li
                      key={place.name}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface p-2.5"
                    >
                      <span className="min-w-0 text-[13px]">
                        <strong className="text-fg">{place.name}</strong>
                        {place.localName && place.localName !== place.name ? (
                          <span className="ml-1.5 text-muted" data-testid="local-name">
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
                            disabled={busy}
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

          {/* ------------------------ sticky rail ----------------------- */}
          <aside className="min-w-0 lg:sticky lg:top-[9.5rem] lg:self-start">
            <div className="overflow-hidden rounded-xl border border-line">
              {currentDay ? (
                <TripMap day={currentDay} color={dayColor(currentDay.day)} />
              ) : null}
            </div>

            <div className="mt-3">
              {insightsError ? (
                <p className="rounded-xl border border-line bg-surface p-4 text-[13px] text-muted">
                  The explanations could not be loaded ({insightsError}). The
                  plan itself is unaffected.
                </p>
              ) : (
                <Insights insights={insights} activeDay={activeDay} />
              )}
            </div>
          </aside>
        </div>
      </div>

      <DriverCard
        stops={currentDay?.stops ?? []}
        open={driverOpen}
        onOpenChange={setDriverOpen}
      />
    </div>
  );
}
