import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import { planTrip, planTripStream, rescheduleTrip } from './api.js';
import { dayColor, formatDate, formatMinutes } from './dayColors.js';

import TripForm from './components/TripForm.jsx';
import Timeline from './components/Timeline.jsx';
import DayStats from './components/DayStats.jsx';
import Stepper, { STEPS } from './components/Stepper.jsx';
import AppShell from './components/AppShell.jsx';
import Landing from './components/landing/Landing.jsx';
import PlanProgress from './components/PlanProgress.jsx';
import RecentTrips, { useRecentTrips } from './components/RecentTrips.jsx';

/* ------------------------------------------------------------------ *
 * Code splitting
 *
 * Everything below is reachable ONLY once a trip exists. Keeping it in
 * the main bundle meant a first-time visitor downloaded Leaflet, dnd-kit
 * and two Radix overlays before they had typed a destination - roughly a
 * quarter of the bundle, to render a landing page that uses none of it.
 *
 * React.lazy splits each into its own chunk, fetched when the trip view first
 * renders. The Suspense fallback below is deliberately plain: by the time
 * it shows, the user has already clicked into a trip and the chunk is
 * usually in flight for well under a second.
 * ------------------------------------------------------------------ */
const TripPage = lazy(() => import('./components/trip/TripPage.jsx'));
const TransportPanel = lazy(() => import('./components/TransportPanel.jsx'));
/*
 * ChosenOffer lives in the same module, so importing it statically pinned
 * the whole of TransportPanel into the main bundle - Rollup warns about
 * exactly this and silently declines to split. Loading the named export
 * lazily too lets the chunk actually separate.
 */
const ChosenOffer = lazy(() =>
  import('./components/TransportPanel.jsx').then((m) => ({
    default: m.ChosenOffer,
  }))
);
const StayPanel = lazy(() => import('./components/StayPanel.jsx'));
const CostSummary = lazy(() => import('./components/CostSummary.jsx'));
const BookingsChecklist = lazy(() => import('./components/BookingsChecklist.jsx'));
const TravelDayCard = lazy(() => import('./components/TravelDayCard.jsx'));

/** Shown while a split chunk loads. */
function ChunkFallback({ label = 'Loading' }) {
  return (
    <p className="px-4 py-6 text-sm text-muted" role="status" aria-live="polite">
      {label}…
    </p>
  );
}
import { Toast } from './components/Feedback.jsx';
import { recomputeCost } from './cost.js';

export default function App() {
  const [trip, setTrip] = useState(null);
  const [activeDay, setActiveDay] = useState(1);
  const [step, setStep] = useState('plan');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  /**
   * What the user picked, keyed so each leg and each city's stay is separate:
   *   inbound        - getting to the first city
   *   leg-<n>        - the nth intercity leg
   *   stay-<index>   - the stay chosen for that city
   */
  const [chosen, setChosen] = useState({});
  const [budgetPerPerson, setBudgetPerPerson] = useState(null);
  const [legFocus, setLegFocus] = useState(null);
  const [editing, setEditing] = useState(false);

  /**
   * Which screen is showing.
   *   home     the landing page
   *   planning the live progress screen
   *   trip     the planned itinerary
   *   trips    saved trips
   */
  const [view, setView] = useState('home');
  const [planStage, setPlanStage] = useState(null);
  const [planDetail, setPlanDetail] = useState(null);
  const [planError, setPlanError] = useState(null);
  /** Kept so "Try again" can replay the exact same request. */
  const lastRequest = useRef(null);
  const abortRef = useRef(null);

  // Recent trips live in localStorage, so they survive a reload.
  const recent = useRecentTrips();

  const days = trip?.itinerary?.days ?? [];

  const currentDay = useMemo(
    () => days.find((day) => day.day === activeDay) ?? days[0] ?? null,
    [days, activeDay]
  );

  const color = currentDay ? dayColor(currentDay.day) : '#2563eb';

  // A fresh trip resets the whole flow - old picks belong to the old trip.
  useEffect(() => {
    if (!trip) return;
    setActiveDay(1);
    setChosen({});
    setLegFocus(null);
    setBudgetPerPerson(trip.budgetPerPerson ?? null);
  }, [trip]);

  /**
   * Plan a trip, following the server's real stages.
   *
   * The progress screen is driven entirely by what the stream reports, and
   * Cancel aborts the fetch - which closes the stream server-side rather than
   * leaving it running for a result nobody will read.
   */
  async function handlePlan(payload) {
    lastRequest.current = payload;

    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError('');
    setPlanError(null);
    setPlanStage(null);
    setPlanDetail(null);
    setView('planning');

    try {
      const result = await planTripStream(payload, {
        signal: controller.signal,
        onStage: (stage, detail) => {
          setPlanStage(stage);
          setPlanDetail(detail);
        },
      });

      setTrip(result);
      recent.remember(result);
      setStep('transport');
      setView('trip');
    } catch (err) {
      if (err.name === 'AbortError') {
        // The user cancelled; go back to where they started, quietly.
        setView('home');
        return;
      }
      setPlanError(err);
      setTrip(null);
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  }

  function cancelPlanning() {
    abortRef.current?.abort();
    setView('home');
  }

  function openTrip(record) {
    setTrip(record);
    setStep('transport');
    setView('trip');
  }

  /** Cost recalculated from the picks, without another round trip. */
  const cost = useMemo(
    () => recomputeCost(trip, chosen, budgetPerPerson),
    [trip, chosen, budgetPerPerson]
  );

  const chosenTransport = Object.entries(chosen).filter(
    ([key, value]) => key.startsWith('transport') || (key.startsWith('leg') && value)
  );

  function choose(key, value) {
    setChosen((current) => ({
      ...current,
      // Clicking the same pick again clears it.
      [key]: current[key]?.id === value?.id ? null : value,
    }));
  }


  /**
   * Re-time the itinerary after an edit.
   *
   * The server owns scheduling, so a removal or an addition is sent back to
   * the optimizer rather than patched locally - otherwise the times, the
   * travel gaps, the lunch placement and the 19:00 ceiling would all drift.
   */
  async function applyEdit(nextDays, nextUnscheduled) {
    setEditing(true);
    setError('');
    try {
      const result = await rescheduleTrip({
        days: nextDays.map((day) => ({
          city: day.city,
          date: day.date,
          cityIndex: day.cityIndex,
          places: day.stops
            .filter((s) => s.type === 'stop')
            .map((s) => ({
              name: s.name,
              category: s.category,
              lat: s.lat,
              lng: s.lng,
              durationMin: s.durationMin,
              priority: s.priority,
              estCost: s.estCost,
              description: s.description,
              geo: s.geo,
              /*
               * Both of these were being dropped on every edit.
               *
               * localName is what the "show to driver" card is made of, so
               * the local script vanished the first time anyone removed a
               * stop - exactly when a traveller is most likely to be
               * editing. suggestedIndex is the baseline for "why this
               * order", which went quiet for the same reason and read as
               * the feature being broken.
               */
              localName: s.localName,
              suggestedIndex: s.suggestedIndex,
            })),
        })),
        unscheduled: nextUnscheduled,
      });

      setTrip((current) => ({
        ...current,
        itinerary: result.itinerary,
        summary: result.summary,
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setEditing(false);
    }
  }

  /** Remove a stop; it moves to the "Didn't fit" list so it is not lost. */
  function handleRemoveStop(stop) {
    const nextDays = days.map((day) => ({
      ...day,
      stops: day.stops.filter(
        (s) => !(s.type === 'stop' && s.name === stop.name && s.startMin === stop.startMin)
      ),
    }));

    const nextUnscheduled = [
      ...(trip.itinerary.unscheduled ?? []),
      {
        name: stop.name,
        category: stop.category,
        lat: stop.lat,
        lng: stop.lng,
        durationMin: stop.durationMin,
        priority: stop.priority,
        estCost: stop.estCost,
        description: stop.description,
        geo: stop.geo,
      },
    ];

    applyEdit(nextDays, nextUnscheduled);
  }

  /** Put an unscheduled place back into a chosen day. */
  function handleAddToDay(place, dayNumber) {
    const nextDays = days.map((day) =>
      day.day === dayNumber
        ? { ...day, stops: [...day.stops, { ...place, type: 'stop' }] }
        : day
    );

    const nextUnscheduled = (trip.itinerary.unscheduled ?? []).filter(
      (p) => p.name !== place.name
    );

    applyEdit(nextDays, nextUnscheduled);
  }

  /**
   * Move a stop to another day.
   *
   * Membership is the user's decision; the ORDER inside the day and every
   * time are still the optimizer's, so this goes through the same
   * reschedule round trip as every other edit.
   */
  function handleMoveStop(name, fromDay, toDay) {
    const moving = days
      .find((day) => day.day === fromDay)
      ?.stops.find((s) => s.type === 'stop' && s.name === name);

    if (!moving) return;

    const nextDays = days.map((day) => {
      if (day.day === fromDay) {
        return { ...day, stops: day.stops.filter((s) => s !== moving) };
      }
      if (day.day === toDay) {
        return { ...day, stops: [...day.stops, moving] };
      }
      return day;
    });

    applyEdit(nextDays, trip.itinerary.unscheduled ?? []);
  }

  /** Replace the itinerary wholesale - used by tweak, keep and undo. */
  function applyItinerary(itinerary, summary) {
    setTrip((current) => ({
      ...current,
      itinerary,
      summary: summary ?? current.summary,
    }));
  }

  /**
   * Ask the model for a fresh set of places, keeping anything locked.
   *
   * This is a real regeneration, not a reshuffle: the deterministic
   * optimizer would return the identical plan for the identical input, so
   * "regenerate" has to go back to the model or it does nothing. Locked
   * stops survive by being re-inserted afterwards and deduplicated by
   * name, so a lock is a guarantee rather than a hint.
   */
  async function handleRegenerate(lockedNames = []) {
    const request = lastRequest.current;
    if (!request) return;

    const lockedSet = new Set(lockedNames);
    const lockedByDay = new Map();

    for (const day of days) {
      for (const stop of day.stops) {
        if (stop.type === 'stop' && lockedSet.has(stop.name)) {
          if (!lockedByDay.has(day.day)) lockedByDay.set(day.day, []);
          lockedByDay.get(day.day).push(stop);
        }
      }
    }

    setEditing(true);
    setError('');

    try {
      const fresh = await planTrip(request);
      const freshDays = fresh?.itinerary?.days ?? [];

      const merged = freshDays.map((day) => {
        const keep = lockedByDay.get(day.day) ?? [];
        const keepNames = new Set(keep.map((s) => s.name));
        return {
          ...day,
          stops: [
            ...keep,
            ...day.stops.filter(
              (s) => s.type === 'stop' && !keepNames.has(s.name)
            ),
          ],
        };
      });

      // A locked stop on a day the new plan does not have must not be lost.
      for (const [dayNumber, keep] of lockedByDay) {
        if (!merged.some((day) => day.day === dayNumber)) {
          merged.push({ day: dayNumber, stops: keep });
        }
      }

      await applyEdit(merged, fresh?.itinerary?.unscheduled ?? []);
    } catch (err) {
      setError(`Could not regenerate: ${err.message}`);
    } finally {
      setEditing(false);
    }
  }

  const travelLegs = trip?.travelLegs ?? [];
  const firstCity = trip?.cities?.[0];

  /* ------------------------------ landing ------------------------------ */
  if (view === 'home') {
    return (
      <AppShell view="plan" onNavigate={(next) => setView(next === 'trips' ? 'trips' : 'home')}>
        <Landing
          onPlan={handlePlan}
          recentCount={recent.trips.length}
          onViewTrips={() => setView('trips')}
        />
        {recent.trips.length ? (
          <div className="wl-section">
            <RecentTrips
              trips={recent.trips}
              onOpen={openTrip}
              onForget={recent.forget}
              onClear={recent.clear}
            />
          </div>
        ) : null}
      </AppShell>
    );
  }

  /* ----------------------------- planning ----------------------------- */
  if (view === 'planning') {
    return (
      <AppShell view="plan" onNavigate={() => setView('home')}>
        <PlanProgress
          destination={lastRequest.current?.cities?.[0]?.name}
          stage={planStage}
          detail={planDetail}
          error={planError}
          onCancel={cancelPlanning}
          onRetry={() => handlePlan(lastRequest.current)}
          onEdit={() => setView('home')}
        />
      </AppShell>
    );
  }

  /* ---------------------------- saved trips ---------------------------- */
  if (view === 'trips') {
    return (
      <AppShell view="trips" onNavigate={(next) => setView(next === 'trips' ? 'trips' : 'home')}>
        <div className="wl-page">
          <h1 className="wl-section-title">My trips</h1>
          <p className="wl-section-sub">
            Saved in this browser. Opening one costs no new model call.
          </p>
          <div style={{ marginTop: 'var(--space-5)' }}>
            {recent.trips.length ? (
              <RecentTrips
                trips={recent.trips}
                onOpen={openTrip}
                onForget={recent.forget}
                onClear={recent.clear}
              />
            ) : (
              <p className="intro-note">
                No saved trips yet. Plan one and it will appear here.
              </p>
            )}
          </div>
        </div>
      </AppShell>
    );
  }

  /* ------------------------------- trip -------------------------------- */
  return (
    <AppShell view="plan" onNavigate={(next) => setView(next === 'trips' ? 'trips' : 'home')}>
      <div className="app">
      <main className="app-main">
        <Stepper active={step} onSelect={setStep} enabled={Boolean(trip)} />

        <Toast message={error} onDismiss={() => setError('')} />

        {/* ------------------------------ PLAN ------------------------------ */}
        <div
          role="tabpanel"
          id="step-panel-plan"
          aria-labelledby="step-tab-plan"
          hidden={step !== 'plan'}
        >
          {step === 'plan' ? (
            <>
              {/* The multi-city form still lives here; the landing page covers
                  the common single-destination case. */}
              <TripForm onSubmit={handlePlan} loading={loading} />

              <RecentTrips
                trips={recent.trips}
                onOpen={openTrip}
                onForget={recent.forget}
                onClear={recent.clear}
              />
            </>
          ) : null}
        </div>

        {/* ---------------------------- ITINERARY --------------------------- */}
        {/* ------------------------- THE TRIP PAGE ------------------------- *
          * Summary bar, the day board, the explanations and tweaking all
          * live in one component. It replaces the old summary card plus a
          * separate "Day by day" section further down the page: having the
          * score at the top and the days 800px below it meant the two were
          * never on screen together, which is precisely when the score
          * stops doing its job.
          * ----------------------------------------------------------------- */}
        {trip && currentDay && step !== 'plan' ? (
          <Suspense fallback={<ChunkFallback label="Loading your trip" />}>
            <TripPage
              trip={trip}
              days={days}
              unscheduled={trip.itinerary.unscheduled ?? []}
              summary={trip.summary}
              busy={editing}
              onRemoveStop={handleRemoveStop}
              onMoveStop={handleMoveStop}
              onAddToDay={handleAddToDay}
              onRegenerate={handleRegenerate}
              onApplyItinerary={applyItinerary}
              /* "Edit search" returns to the form with everything still
                 filled in - the most common reason a plan looks wrong is
                 that it answered a slightly different question. */
              onEditSearch={() => setView('home')}
            />
          </Suspense>
        ) : null}

        {trip?.meta?.cityErrors?.length ? (
          <p className="field-error">
            Could not plan: {trip.meta.cityErrors.map((e) => e.city).join(', ')}.
            The rest of the trip is below.
          </p>
        ) : null}

        {trip?.meta && !trip.meta.saved ? (
          <p className="persist-note">
            Not saved — MongoDB is not connected. Planning works either way.
          </p>
        ) : null}

        {/* --------------------------- GETTING THERE ------------------------ */}
        <div
          role="tabpanel"
          id="step-panel-transport"
          aria-labelledby="step-tab-transport"
          hidden={step !== 'transport'}
        >
          {step === 'transport' && trip ? (
            <>
              <Suspense fallback={<ChunkFallback label="Loading transport search" />}>
                <TransportPanel
                  title={`Getting to ${firstCity?.name ?? trip.destination}`}
                  subtitle="Compare trains and buses, then book on the provider's own site."
                  defaultFrom={legFocus?.from ?? trip.origin ?? ''}
                  defaultTo={legFocus?.to ?? firstCity?.name ?? ''}
                  defaultDate={legFocus?.date ?? trip.startDate ?? ''}
                  passengers={trip.travellers}
                  toPoint={firstCity?.anchor ?? null}
                  onSelectOffer={(offer) =>
                    choose(legFocus ? `leg-${legFocus.fromIndex}` : 'inbound', offer)
                  }
                  selectedOfferId={
                    chosen[legFocus ? `leg-${legFocus.fromIndex}` : 'inbound']?.id
                  }
                />
              </Suspense>

              {travelLegs.length ? (
                <section className="panel">
                  <h2 className="section-title">Travel between cities</h2>
                  <p className="section-hint">
                    Estimated from straight-line distance. Search each leg for
                    real services.
                  </p>
                  {travelLegs.map((leg) => (
                    <div key={`${leg.fromIndex}-${leg.toIndex}`}>
                      <Suspense fallback={<ChunkFallback label="Loading" />}>
                        <TravelDayCard
                          leg={leg}
                          travellers={trip.travellers}
                          onSearch={setLegFocus}
                        />
                      </Suspense>
                      <Suspense fallback={<ChunkFallback label="Loading" />}>
                        <ChosenOffer
                          offer={chosen[`leg-${leg.fromIndex}`]}
                          label={`Chosen for ${leg.from} → ${leg.to}`}
                        />
                      </Suspense>
                    </div>
                  ))}
                </section>
              ) : null}
            </>
          ) : null}
        </div>

        {/* ------------------------------- STAY ----------------------------- */}
        <div
          role="tabpanel"
          id="step-panel-stay"
          aria-labelledby="step-tab-stay"
          hidden={step !== 'stay'}
        >
          {step === 'stay' && trip ? (
            <Suspense fallback={<ChunkFallback label="Loading stay search" />}>
              <StayPanel
                trip={trip}
                onSelectStay={(hotel) => choose('stay-0', hotel)}
                selectedStay={chosen['stay-0']}
              />
            </Suspense>
          ) : null}
        </div>

        {/* ------------------------------ REVIEW ---------------------------- */}
        <div
          role="tabpanel"
          id="step-panel-review"
          aria-labelledby="step-tab-review"
          hidden={step !== 'review'}
        >
          {step === 'review' && trip ? (
            <>
              <Suspense fallback={<ChunkFallback label="Loading costs" />}>
                <CostSummary
                  cost={cost}
                  budgetPerPerson={budgetPerPerson}
                  onSetBudget={setBudgetPerPerson}
                />
              </Suspense>

              {chosenTransport.length ? (
                <section className="card">
                  <h3 className="section-title">Your picks</h3>
                  {chosenTransport.map(([key, offer]) => (
                    <Suspense fallback={<ChunkFallback label="Loading" />}>
                      <ChosenOffer key={key} offer={offer} label={key} />
                    </Suspense>
                  ))}
                </section>
              ) : null}

              <Suspense fallback={<ChunkFallback label="Loading bookings" />}>
                <BookingsChecklist trip={trip} chosen={chosen} />
              </Suspense>
            </>
          ) : null}
        </div>

        {trip && step !== 'plan' ? (
          <nav className="step-nav" aria-label="Move between steps">
            {STEPS.map((s, i) => {
              const activeIndex = STEPS.findIndex((x) => x.id === step);
              if (i !== activeIndex - 1 && i !== activeIndex + 1) return null;
              return (
                <button
                  key={s.id}
                  type="button"
                  className="btn-secondary"
                  onClick={() => setStep(s.id)}
                >
                  {i < activeIndex ? '← ' : ''}
                  {s.label}
                  {i > activeIndex ? ' →' : ''}
                </button>
              );
            })}
          </nav>
        ) : null}

        {/*
          Print only. The on-screen day panel shows one day at a time, so
          printing it would produce a single day; this renders them all and is
          hidden on screen by features.css.
        */}
        {trip ? (
          <section className="print-itinerary">
            <h2>{trip.destination}</h2>
            <p>
              {trip.days} day{trip.days === 1 ? '' : 's'} · {trip.pace} pace ·{' '}
              {trip.budget} budget
              {trip.startDate
                ? ` · ${formatDate(trip.startDate)} to ${formatDate(trip.endDate)}`
                : ''}
            </p>

            {days.map((day) => (
              <div className="print-day" key={`print-${day.day}`}>
                <h3>
                  Day {day.day}
                  {day.city ? ` · ${day.city}` : ''}
                  {day.date ? ` · ${formatDate(day.date)}` : ''}
                </h3>
                <DayStats day={day} color="#000000" />
                <Timeline day={day} color="#000000" />
              </div>
            ))}

            {trip.itinerary.unscheduled?.length ? (
              <div className="print-day">
                <h3>Didn&rsquo;t fit</h3>
                <ul>
                  {trip.itinerary.unscheduled.map((place, i) => (
                    <li key={`print-un-${i}`}>
                      {place.name} — {formatMinutes(place.durationMin)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <p>
              Times and costs are estimates. Verify opening hours before you
              travel.
            </p>
          </section>
        ) : null}
        {/* The shell's footer carries the data-source credits and the
            honesty note, so the old in-page footer would only repeat them.
            What is left here is specific to a planned itinerary. */}
        <p className="app-scheduling-note">
          Times assume 09:00–19:00 days with a 60 minute lunch break. Distances
          and travel times are straight-line estimates, not routed.
        </p>
      </main>
      </div>
    </AppShell>
  );
}
