/**
 * The Wayline landing page.
 *
 * One job: get someone from "I'm going to Kyoto" to a planned, verified
 * itinerary with as little ceremony as possible.
 *
 * WHAT CHANGED IN THE REDESIGN, AND WHY
 *
 * The search card used to sit beside the hero copy in a two-column split,
 * which is a SaaS landing-page shape, not a travel-product one. It is now a
 * full-width bar overlapping the bottom of a photograph, because that is the
 * convention the whole category uses and it answers "what is this for?" and
 * "what do I do?" in one glance.
 *
 * The tabs above the bar advertise breadth without a nav menu. All three
 * submit the same plan request - Wayline really does plan the route first and
 * only then search stays and transport for those dates - so the copy in each
 * panel says exactly that rather than implying three separate products.
 * NO LOGIC CHANGED HERE: every tab calls the same `onPlan` with the same
 * payload the old form sent.
 *
 * The optional fields (budget, pace, interests) stayed on the page instead of
 * moving into popovers the way a flight search would. Unlike cabin class they
 * genuinely change the output, and most people should set them - so they moved
 * BELOW the bar into a secondary row, which keeps the bar itself four fields
 * wide without hiding anything that matters.
 */

import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  BedDouble,
  CameraIcon,
  Croissant,
  Landmark,
  MapPinned,
  Moon,
  Mountain,
  Palette,
  PencilLine,
  Route,
  Search,
  ShieldQuestion,
  ShoppingBag,
  Sparkles,
  TrainFront,
  Waves,
} from 'lucide-react';

import { addDays, todayISO } from '../../dayColors.js';
import manifest from '../../data/photos.json';
import DestinationAutocomplete from '../DestinationAutocomplete.jsx';
import Photo, { Attribution } from '../Photo.jsx';
import DateRangePicker from '../ui/DateRangePicker.jsx';
import NumberStepper from '../ui/NumberStepper.jsx';
import { Button } from '../ui/button.jsx';
import { Card, CardBody, CardMeta, CardTitle } from '../ui/card.jsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs.jsx';
import { ChipGroup, Segmented } from '../ui/toggle-group.jsx';

const PHOTOS = manifest.photos;

/** Interests, with an icon each so the row scans as chips not a word list. */
const INTERESTS = [
  { value: 'History', icon: Landmark },
  { value: 'Food', icon: Croissant },
  { value: 'Nature', icon: Mountain },
  { value: 'Art & Museums', icon: Palette },
  { value: 'Nightlife', icon: Moon },
  { value: 'Shopping', icon: ShoppingBag },
  { value: 'Adventure', icon: Waves },
  { value: 'Photography', icon: CameraIcon },
];

const BUDGETS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const PACES = [
  { value: 'relaxed', label: 'Relaxed', hint: '3 a day' },
  { value: 'balanced', label: 'Balanced', hint: '4 a day' },
  { value: 'packed', label: 'Packed', hint: '6 a day' },
];

/**
 * The three tabs.
 *
 * `note` is the honest bit. Wayline has one pipeline, so a tab cannot promise
 * a separate hotel search that does not exist - it says what will actually
 * happen when you press the button.
 */
const TABS = [
  {
    id: 'trip',
    label: 'Trip planner',
    icon: MapPinned,
    submit: 'Plan my trip',
    note:
      'A day-by-day route, with every stop checked against OpenStreetMap before you see it.',
  },
  {
    id: 'stay',
    label: 'Stay',
    icon: BedDouble,
    submit: 'Find the route, then stays',
    note:
      'Wayline plans the route first, then searches stays near where your days actually start and end. It never takes a payment - the links hand you to the provider.',
  },
  {
    id: 'transport',
    label: 'Getting there',
    icon: TrainFront,
    submit: 'Find the route, then trains',
    note:
      'Trains, buses and flights between your cities are searched once the dates and the order of the cities are settled. Links only, never a booking.',
  },
];

/**
 * Example trips.
 *
 * Static and labelled as examples - they are starting points for the form,
 * not saved plans and not endorsements. Nothing here pretends to be live data,
 * and deliberately no prices or ratings: ours would be estimates, and a number
 * beside a photograph reads as a quote.
 */
const EXAMPLES = [
  {
    destination: 'Kyoto',
    photo: PHOTOS.kyoto,
    days: 3,
    interests: ['Food', 'History'],
    pace: 'balanced',
    blurb: 'Temples, market food and the eastern hills.',
  },
  {
    destination: 'Lisbon',
    photo: PHOTOS.lisbon,
    days: 4,
    interests: ['Food', 'Art & Museums'],
    pace: 'relaxed',
    blurb: 'Tiled streets, miradouros and pastelarias.',
  },
  {
    destination: 'Hallstatt',
    photo: PHOTOS.hallstatt,
    days: 2,
    interests: ['Nature', 'History'],
    pace: 'relaxed',
    blurb: 'A lake, a salt mine and a very small village.',
  },
  {
    destination: 'Jaipur',
    photo: PHOTOS.jaipur,
    days: 3,
    interests: ['History', 'Shopping'],
    pace: 'balanced',
    blurb: 'Forts, stepwells and the old bazaars.',
  },
  {
    destination: 'Udaipur',
    photo: PHOTOS.udaipur,
    days: 2,
    interests: ['History', 'Photography'],
    pace: 'relaxed',
    blurb: 'Lake palaces and the hills behind them.',
  },
];

const STEPS = [
  {
    icon: Sparkles,
    title: 'Suggest',
    body:
      'Gemini proposes real places that match your interests, with the local name for each one.',
  },
  {
    icon: BadgeCheck,
    title: 'Verify',
    body:
      'Every place is looked up in OpenStreetMap. Wayline tells you which it found, which it moved, and which it could not confirm.',
  },
  {
    icon: Route,
    title: 'Schedule',
    body:
      'A deterministic optimizer groups places by area and walks the clock, so each day is a sensible route rather than a list.',
  },
];

/**
 * The three verification outcomes.
 *
 * This is the section that earns the headline, so it names the mechanism
 * rather than claiming quality. "Corrected" leads deliberately: it is the
 * state nobody has seen in a travel app, and the one that explains what
 * Wayline is for.
 */
const OUTCOMES = [
  {
    icon: BadgeCheck,
    name: 'Confirmed',
    tone: 'text-verified',
    chip: 'bg-verified-soft text-verified',
    body:
      'Found in OpenStreetMap, within a few hundred metres of where the model placed it. Counts as verified.',
  },
  {
    icon: PencilLine,
    name: 'Corrected',
    tone: 'text-verified',
    chip: 'bg-verified-soft text-verified',
    body:
      'Found, but somewhere else. Wayline moves the pin to the real coordinates and tells you how far it shifted. Also counts as verified.',
  },
  {
    icon: ShieldQuestion,
    name: 'Unconfirmed',
    tone: 'text-estimate',
    chip: 'bg-estimate-soft text-estimate',
    body:
      'Not found, or found somewhere implausible. It stays in your plan, clearly marked, and does NOT count towards the score.',
  },
];

/** Nights between two dates, or null. */
function nightsBetween(from, to) {
  if (!from || !to) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

export default function Landing({ onPlan, recentCount = 0, onViewTrips }) {
  const [tab, setTab] = useState('trip');
  const [destination, setDestination] = useState('');
  const [picked, setPicked] = useState(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [travellers, setTravellers] = useState(2);
  const [budget, setBudget] = useState('medium');
  const [pace, setPace] = useState('balanced');
  const [interests, setInterests] = useState(['Food', 'History']);
  const [touched, setTouched] = useState(false);

  /**
   * Day count is derived from the range, never entered.
   * A 20-23 Dec trip is 4 days; nights is 3. Asking for both invites them to
   * disagree.
   */
  const nights = nightsBetween(startDate, endDate);
  const days = useMemo(() => {
    if (nights === null) return 3;
    return Math.min(10, Math.max(1, nights + 1));
  }, [nights]);

  const destinationError =
    touched && destination.trim().length < 2
      ? 'Enter somewhere to go — at least two characters.'
      : nights !== null && nights < 0
        ? 'The end date is before the start date.'
        : '';

  const canSubmit = destination.trim().length >= 2 && (nights === null || nights >= 0);

  const activeTab = TABS.find((entry) => entry.id === tab) || TABS[0];

  function toggleInterest(next) {
    setInterests(next);
  }

  function submit(event) {
    event?.preventDefault();
    setTouched(true);
    if (!canSubmit) return;

    onPlan({
      cities: [{ name: destination.trim(), days }],
      budget,
      pace,
      interests,
      startDate: startDate || '',
      travellers: Number(travellers) || 1,
      anchor: picked ? { lat: picked.lat, lng: picked.lng } : null,
    });
  }

  function useExample(example) {
    setDestination(example.destination);
    setPicked(null);
    setInterests(example.interests);
    setPace(example.pace);
    setTouched(false);

    // Pre-fill a plausible near-future range so the dates are not empty.
    const from = addDays(todayISO(), 21);
    setStartDate(from);
    setEndDate(addDays(from, example.days - 1));

    document.getElementById('plan-card')?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });
  }

  /* The fields shared by all three tabs. Rendered once, placed by the bar. */
  const coreFields = (
    <>
      <div className="wl-bar-cell wl-bar-cell--where">
        <DestinationAutocomplete
          value={destination}
          onChange={(next) => {
            setDestination(next);
            setPicked(null);
          }}
          onSelect={setPicked}
          error={destinationError}
        />
      </div>

      <div className="wl-bar-cell wl-bar-cell--when">
        <DateRangePicker
          label="Dates"
          start={startDate}
          end={endDate}
          minDate={todayISO()}
          onChange={({ start, end }) => {
            setStartDate(start);
            setEndDate(end);
          }}
        />
      </div>

      <div className="wl-bar-cell wl-bar-cell--who">
        <NumberStepper
          label="Travellers"
          value={travellers}
          onChange={setTravellers}
          min={1}
          max={12}
        />
      </div>
    </>
  );

  return (
    <div className="wl-landing">
      {/* ============================== hero ============================== */}
      <section className="relative">
        {/* The photograph. Priority-loaded: it is the first thing on screen,
            so lazy-loading it would guarantee a blank hero on first paint. */}
        <Photo
          photo={PHOTOS.hero}
          alt={`${PHOTOS.hero?.place || 'A mountain monastery'} at dusk`}
          priority
          credit="none"
          ratio=""
          className="absolute inset-0 size-full"
        />
        {/* Bottom-weighted scrim: a flat wash dulls the whole image, where
            this keeps the sky and darkens only the band the text sits in. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[image:var(--photo-scrim)]"
        />

        <div className="relative mx-auto w-full max-w-(--container-content) px-4 pt-16 pb-0 sm:px-6 sm:pt-24">
          <div className="max-w-2xl">
            <h1 className="font-display text-[clamp(2rem,1.2rem+3.2vw,3.25rem)] leading-[1.08] font-bold text-white [text-shadow:0_2px_12px_rgba(0,0,0,0.45)]">
              Plan the route.
              <br />
              Check the facts.
            </h1>
            <p className="mt-4 max-w-xl text-base text-white/90 sm:text-lg [text-shadow:0_1px_6px_rgba(0,0,0,0.5)]">
              Wayline builds a day-by-day itinerary, then verifies every place
              against OpenStreetMap — and tells you exactly how much of it
              checked out.
            </p>
          </div>

          {/* ------------------------- the search bar ---------------------- *
            * Overlapping the bottom edge of the photograph, which is what
            * ties the picture to the action instead of stacking a banner on
            * top of a widget. The negative margin below is what produces the
            * overlap; the hero section has no bottom padding for that reason.
            * -------------------------------------------------------------- */}
          <div className="mt-10 -mb-8 sm:mt-14 sm:-mb-10" id="plan-card">
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="px-1">
                {TABS.map((entry) => (
                  <TabsTrigger
                    key={entry.id}
                    value={entry.id}
                    className="px-2.5 text-[13px] sm:px-4 sm:text-sm"
                  >
                    <entry.icon aria-hidden="true" />
                    {/* Labels stay visible at every width. Measured at
                        390px: the three come to 351px of the 390
                        available, so hiding them only cost legibility -
                        three bare icons do not say "Stay" or
                        "Getting there". */}
                    <span>{entry.label}</span>
                  </TabsTrigger>
                ))}
              </TabsList>

              {TABS.map((entry) => (
                <TabsContent key={entry.id} value={entry.id} className="mt-0">
                  <Card className="rounded-tl-none shadow-raised">
                    <form onSubmit={submit} noValidate>
                      <div className="wl-searchbar">
                        {coreFields}

                        <div className="wl-bar-cell wl-bar-cell--go">
                          <Button
                            type="submit"
                            size="lg"
                            fullWidth
                            disabled={!canSubmit}
                            aria-describedby={!canSubmit ? 'plan-blocked' : undefined}
                          >
                            <Search aria-hidden="true" />
                            <span className="truncate">{entry.submit}</span>
                          </Button>
                        </div>
                      </div>

                      {/* ------------- the secondary row ------------------ */}
                      <div className="grid gap-4 border-t border-line px-4 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:gap-6">
                        <div>
                          <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted uppercase">
                            Budget
                          </span>
                          <Segmented
                            label="Budget"
                            value={budget}
                            onChange={setBudget}
                            options={BUDGETS}
                          />
                        </div>
                        <div>
                          <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted uppercase">
                            Pace
                          </span>
                          <Segmented
                            label="Pace"
                            value={pace}
                            onChange={setPace}
                            options={PACES}
                          />
                        </div>
                      </div>

                      <fieldset className="border-t border-line px-4 py-4">
                        <legend className="mb-1.5 block text-xs font-semibold tracking-wide text-muted uppercase">
                          Interests
                        </legend>
                        <ChipGroup
                          label="Interests"
                          value={interests}
                          onChange={toggleInterest}
                          options={INTERESTS.map((item) => ({
                            value: item.value,
                            label: item.value,
                            icon: item.icon,
                          }))}
                        />
                      </fieldset>

                      <div className="flex flex-col gap-2 border-t border-line bg-sunken px-4 py-3 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
                        <p className="max-w-2xl">{entry.note}</p>

                        {/* Why the button is dead, stated rather than
                            implied by a greyed-out colour alone. */}
                        {!canSubmit ? (
                          <p
                            className="font-medium text-estimate"
                            id="plan-blocked"
                            role="status"
                          >
                            Enter a destination to continue
                          </p>
                        ) : null}
                      </div>
                    </form>
                  </Card>
                </TabsContent>
              ))}
            </Tabs>

            {/* The hero photograph's credit. Outside the image box because
                the search bar overlaps the corner the credit would sit in. */}
            <div className="mt-3 flex justify-end">
              <Attribution photo={PHOTOS.hero} />
            </div>
          </div>
        </div>
      </section>

      {/* ========================= how it works ========================= */}
      <section
        className="mx-auto w-full max-w-(--container-content) px-4 pt-16 pb-4 sm:px-6"
        aria-labelledby="how-heading"
      >
        <h2
          className="font-display text-2xl font-bold text-fg sm:text-[28px]"
          id="how-heading"
        >
          How Wayline works
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Three steps, and the middle one is the reason this exists.
        </p>

        <ol className="mt-6 grid gap-4 sm:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title}>
              <Card className="h-full">
                <CardBody className="p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex size-8 items-center justify-center rounded-md bg-primary-soft text-sm font-semibold text-primary-soft-fg tabular">
                      {index + 1}
                    </span>
                    <step.icon
                      className="size-5 text-primary"
                      aria-hidden="true"
                    />
                  </div>
                  <CardTitle className="mt-3 text-lg" data-testid="step-title">
                    {step.title}
                  </CardTitle>
                  <p className="mt-1.5 text-sm text-muted">{step.body}</p>
                </CardBody>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      {/* =========================== examples =========================== */}
      <section
        className="mx-auto w-full max-w-(--container-content) px-4 py-10 sm:px-6"
        aria-labelledby="examples-heading"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              className="font-display text-2xl font-bold text-fg sm:text-[28px]"
              id="examples-heading"
            >
              Example trips
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-muted">
              Starting points that fill in the form above. Nothing is planned
              until you press the button.
            </p>
          </div>
          <span className="inline-flex h-6 items-center rounded-full border border-line bg-sunken px-2.5 text-[11px] font-medium text-muted">
            Examples, not saved plans
          </span>
        </div>

        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {EXAMPLES.map((example) => (
            <li key={example.destination}>
              {/*
                * A card, not a button that looks like a card. The whole tile
                * is clickable via the overlay below, which keeps one primary
                * filled button on the page - the submit in the bar.
                */}
              <Card className="group relative h-full overflow-hidden transition-shadow duration-150 hover:shadow-raised">
                <Photo
                  photo={example.photo}
                  alt={`${example.destination}`}
                  ratio="aspect-[3/2]"
                />
                <CardBody>
                  <CardTitle>
                    <button
                      type="button"
                      onClick={() => useExample(example)}
                      className="text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                      data-testid="example-name"
                    >
                      {/* The stretched hit area. Sits under the attribution
                          links so those stay clickable. */}
                      <span className="absolute inset-0 z-0" aria-hidden="true" />
                      {example.destination}
                    </button>
                  </CardTitle>
                  <CardMeta>
                    {example.days} days · {example.interests.join(', ')}
                  </CardMeta>
                  <p className="mt-2 text-sm text-muted">{example.blurb}</p>
                  <span className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-primary">
                    Use this as a start
                    <ArrowRight
                      className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </span>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      {/* ============================= trust ============================= */}
      <section
        className="border-y border-line bg-sunken"
        aria-labelledby="trust-heading"
      >
        <div className="mx-auto w-full max-w-(--container-content) px-4 py-12 sm:px-6">
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-12">
            <div>
              <h2
                className="font-display text-2xl font-bold text-fg sm:text-[28px]"
                id="trust-heading"
              >
                Why you can trust the plan
              </h2>
              <p className="mt-3 text-sm text-muted">
                Every itinerary carries a verification score: how many of its
                places Wayline could actually find in OpenStreetMap. Not a
                rating, not a confidence percentage invented by a model — a
                count of lookups that succeeded.
              </p>

              {/* The score, as it appears on a real trip. Labelled as an
                  example so it cannot be mistaken for live data. */}
              <div className="mt-6 max-w-sm rounded-xl border border-line bg-surface p-5 shadow-card">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-xs font-semibold tracking-wide text-muted uppercase">
                    Verification score
                  </span>
                  <span
                    className="rounded-full border border-line px-2 py-0.5 text-[11px] text-subtle"
                    data-testid="example-tag"
                  >
                    Example
                  </span>
                </div>

                <p className="mt-3 flex items-baseline gap-2">
                  <span
                    className="font-display text-4xl font-bold text-verified tabular"
                    data-testid="verify-score"
                  >
                    14
                  </span>
                  <span className="text-lg text-muted tabular">of 15</span>
                </p>

                {/* A bar, not a ring: the quantity is a proportion of a
                    known total, and a bar reads as "most of them". */}
                <div
                  className="mt-3 h-2 overflow-hidden rounded-full bg-inset"
                  role="img"
                  aria-label="14 of 15 places verified"
                >
                  <div
                    className="h-full rounded-full bg-verified"
                    style={{ width: `${(14 / 15) * 100}%` }}
                  />
                </div>

                <p className="mt-3 text-[13px] text-muted">
                  13 confirmed, 1 corrected, 1 we could not confirm — and it
                  says which.
                </p>
              </div>
            </div>

            <ul className="grid gap-3 self-start">
              {OUTCOMES.map((outcome) => (
                <li
                  key={outcome.name}
                  className="flex gap-3 rounded-xl border border-line bg-surface p-4"
                  data-testid="verify-outcome"
                >
                  <span
                    className={`flex size-9 shrink-0 items-center justify-center rounded-md ${outcome.chip}`}
                  >
                    <outcome.icon className="size-4.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-fg">
                      {outcome.name}
                    </h3>
                    <p className="mt-1 text-[13px] text-muted">{outcome.body}</p>
                  </div>
                </li>
              ))}

              <li className="rounded-xl border border-dashed border-line px-4 py-3 text-[13px] text-muted">
                What Wayline does <strong className="text-fg">not</strong> check:
                opening hours, prices, or whether a place is still in business.
                Times and costs are estimates, never quotes.
              </li>
            </ul>
          </div>
        </div>
      </section>

      {recentCount > 0 ? (
        <section className="mx-auto w-full max-w-(--container-content) px-4 py-10 sm:px-6">
          <Button variant="outline" onClick={onViewTrips}>
            Open my {recentCount} saved trip{recentCount === 1 ? '' : 's'}
            <ArrowRight aria-hidden="true" />
          </Button>
        </section>
      ) : null}
    </div>
  );
}
