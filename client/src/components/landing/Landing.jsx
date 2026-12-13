/**
 * The landing page.
 *
 * Rebuilt to the approved design canvas (artboard "Landing page"), which
 * is modelled on Indian booking portals: dense, flat, functional. The
 * things that make it read that way, and that are easy to lose:
 *
 *   - a dark utility strip above the nav, not a hero starting at y=0;
 *   - a 360px hero, so the search widget is visible without scrolling;
 *   - the search widget OVERLAPPING the hero by 150px, which ties the
 *     photograph to the action instead of stacking two blocks;
 *   - the search row as ONE bordered box divided by rules, each cell a
 *     small caps label over a 26px value - a summary you edit, not a
 *     form you fill;
 *   - the primary action as a wide pill set in 800. Portals shout it.
 *
 * WHAT IS REAL HERE
 * Every control is wired to state and submits a real plan. The partner
 * tabs are outbound links by design, not stubs: Wayline has no licensed
 * fare data, so it hands off rather than inventing prices.
 */

import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BedDouble, Bus, Car, Route, TrainFront } from 'lucide-react';

import { addDays, todayISO } from '../../dayColors.js';
import manifest from '../../data/photos.json';
import DestinationAutocomplete from '../DestinationAutocomplete.jsx';
import Photo, { Attribution } from '../Photo.jsx';
import DateRangePicker from '../ui/DateRangePicker.jsx';
import NumberStepper from '../ui/NumberStepper.jsx';
import { Button } from '../ui/button.jsx';
import { Badge, Chip, STATUSES } from '../ui/badge.jsx';
import { Card, CardHeading, CardSub } from '../ui/card.jsx';
import { FieldRow, Field } from '../ui/field.jsx';
import { partnerUrl, PARTNER_TABS } from '../../lib/partners.js';
import { readSearchParams, syncSearchParams } from '../../lib/searchParams.js';

const PHOTOS = manifest.photos;

/**
 * The interest chips, and why these exact words.
 *
 * They are a SUBSET OF THE SERVER'S VOCABULARY, not a design choice.
 * `ALLOWED_INTERESTS` in server/routes/trips.js is a closed list and the
 * planner rejects anything outside it, so the canvas's "Temples",
 * "Museums" and "Markets" produced a 400 on the very first search
 * anybody ran - the words were right for a drawing and wrong for the
 * contract behind it.
 *
 * Six rather than all eight, because the canvas's row holds six and the
 * two left out - Adventure and Photography - are the two that change a
 * Kyoto plan least. Anyone who wants them can still reach them through
 * the full form.
 */
const INTERESTS = ['History', 'Food', 'Nature', 'Art & Museums', 'Shopping', 'Nightlife'];
const POPULAR = ['Kyoto', 'Hallstatt', 'Jaipur', 'Lisbon'];

const TAB_ICONS = {
  trip: Route,
  hotels: BedDouble,
  trains: TrainFront,
  buses: Bus,
  cabs: Car,
};

const BUDGET_LABEL = { low: 'Budget', medium: 'Mid-range', high: 'Premium' };

/**
 * Sample itineraries.
 *
 * Real runs of the planner with their actual verification counts - a
 * sample that had not been through the pipeline would be a marketing
 * claim rather than evidence. The Kyoto figures come from the run
 * recorded in docs/benchmarks.md.
 */
const SAMPLES = [
  {
    destination: 'Kyoto, Japan',
    photo: PHOTOS.kyoto,
    days: 3,
    stops: 15,
    verified: 14,
    note: 'saves 7.9 km',
    seed: { name: 'Kyoto', days: 3, interests: ['History', 'Food'] },
  },
  {
    destination: 'Hallstatt, Austria',
    photo: PHOTOS.hallstatt,
    days: 2,
    stops: 9,
    verified: 6,
    note: '3 need a check',
    seed: { name: 'Hallstatt', days: 2, interests: ['Nature'] },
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
  /*
   * Read ONCE, on mount. Reading on every render would fight the
   * effect below, which writes the same values back - the two would
   * chase each other.
   */
  const [initial] = useState(() => readSearchParams());

  const [tab, setTab] = useState('trip');
  const [destination, setDestination] = useState(initial.destination);
  const [picked, setPicked] = useState(null);
  const [origin, setOrigin] = useState(initial.origin);
  const [startDate, setStartDate] = useState(initial.startDate);
  const [endDate, setEndDate] = useState(initial.endDate);
  const [travellers, setTravellers] = useState(initial.travellers);
  const [budget, setBudget] = useState(initial.budget);
  const [pace, setPace] = useState(initial.pace);
  const [interests, setInterests] = useState(initial.interests);
  const [touched, setTouched] = useState(false);

  /** Which cell's editor is open. One at a time. */
  const [editing, setEditing] = useState(null);

  /*
   * Mirror the form into the address bar. This is what makes a
   * half-filled planner shareable and makes refresh keep your work;
   * see lib/searchParams.js for why it is the URL rather than storage.
   */
  useEffect(() => {
    syncSearchParams({
      destination,
      origin,
      startDate,
      endDate,
      travellers,
      budget,
      pace,
      interests,
    });
  }, [destination, origin, startDate, endDate, travellers, budget, pace, interests]);

  const nights = nightsBetween(startDate, endDate);

  /**
   * Days is DERIVED from the range, never typed.
   * A 14-17 Dec trip is 4 days and 3 nights. Asking for both invites
   * them to disagree.
   */
  const days = useMemo(() => {
    if (nights === null) return 3;
    return Math.min(14, Math.max(1, nights + 1));
  }, [nights]);

  const destinationError =
    touched && destination.trim().length < 2
      ? 'Enter somewhere to go'
      : nights !== null && nights < 0
        ? 'The end date is before the start'
        : '';

  const canSubmit =
    destination.trim().length >= 2 && (nights === null || nights >= 0);

  const partnerContext = {
    destination: destination.trim(),
    origin: origin.trim(),
    startDate,
    endDate,
    travellers,
  };

  function toggleInterest(value) {
    setInterests((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    );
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

  function useSample(sample) {
    setDestination(sample.seed.name);
    setPicked(null);
    setInterests(sample.seed.interests);
    setTouched(false);
    const from = addDays(todayISO(), 21);
    setStartDate(from);
    setEndDate(addDays(from, sample.seed.days - 1));
    document
      .getElementById('plan')
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* The date cell's three lines. */
  const asDate = startDate ? new Date(`${startDate}T00:00:00`) : null;
  const dateValue = asDate ? asDate.toLocaleDateString('en-GB', { day: 'numeric' }) : 'Add';
  const dateSuffix = asDate
    ? asDate.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })
    : 'dates';
  const dateHint = asDate
    ? asDate.toLocaleDateString('en-GB', { weekday: 'long' })
    : 'Optional';

  return (
    <div className="bg-page">
      {/* The dark utility strip and the white nav are the SHELL's, not
          this page's - see components/AppShell.jsx. Putting them here
          would mean every other screen lost them. */}

      {/* ========================= hero ========================== */}
      <section className="relative h-[360px] overflow-hidden bg-photo-fallback">
        <Photo
          photo={PHOTOS.hero}
          alt={`${PHOTOS.hero?.place || 'A mountain monastery'} at dusk`}
          priority
          credit="none"
          ratio=""
          className="absolute inset-0 size-full"
          imgClassName="wl-ken"
        />
        {/* A FLAT scrim. The canvas has no gradients anywhere. */}
        <div className="absolute inset-0 bg-scrim" aria-hidden="true" />

        <div className="relative mx-auto w-full max-w-(--container-page) px-4 pt-14 sm:px-6 sm:pt-16">
          <h1 className="wl-up max-w-[22ch] text-[30px] leading-[1.15] font-extrabold tracking-[-0.02em] text-white sm:text-[38px]">
            Plan the route. Check the facts.
          </h1>
          <p
            className="wl-up mt-2.5 max-w-[52ch] text-[14px] text-white/90 sm:text-base"
            style={{ animationDelay: '.15s' }}
          >
            Day-by-day itineraries where every place is looked up on the map
            before it reaches you.
          </p>
        </div>
      </section>

      {/* ==================== search widget ====================== */}
      <div className="mx-auto w-full max-w-(--container-page) px-4 sm:px-6">
        <form
          id="plan"
          onSubmit={submit}
          noValidate
          className="wl-up relative -mt-[130px] rounded-md border border-line bg-surface shadow-widget sm:-mt-[150px]"
          style={{ animationDelay: '.25s' }}
        >
          {/* -------------------- intent tabs -------------------- */}
          {/*
            * NOT a tablist, despite looking like one.
            *
            * It carried role="tablist" and failed the
            * aria-required-children audit, and the audit was right: four
            * of these five items are anchors that LEAVE the site, and a
            * tablist may contain only tabs. The role described how the
            * row looks rather than what it does, which is the usual way
            * ARIA goes wrong.
            *
            * What it actually is: one in-page control plus four outbound
            * links. So it is a labelled group, the current item carries
            * aria-current, and nothing claims to be a tab.
            */}
          <div
            className="flex overflow-x-auto border-b border-line-soft px-2"
            role="group"
            aria-label="Plan a trip here, or open a partner site for hotels, trains, buses and cabs"
          >
            {PARTNER_TABS.map((entry) => {
              const Icon = TAB_ICONS[entry.id];
              const active = entry.id === tab;
              const classes = [
                'flex shrink-0 flex-col items-center gap-1.5 px-5 pt-3.5 pb-2.5 sm:px-6',
                'text-[13px] whitespace-nowrap transition-colors',
                'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink',
                active
                  ? 'border-b-[3px] border-ink font-semibold text-ink-on-tint'
                  : 'font-medium text-muted hover:text-text',
              ].join(' ');

              /*
               * The partner tabs are ANCHORS, not buttons. They leave the
               * site, so they must behave like links: middle-click, open
               * in a new tab, copy address. A styled button breaks all
               * three.
               */
              return entry.id === 'trip' ? (
                <button
                  key={entry.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setTab(entry.id)}
                  className={classes}
                >
                  <Icon className="size-6" aria-hidden="true" />
                  {entry.label}
                </button>
              ) : (
                <a
                  key={entry.id}
                  href={partnerUrl(entry.id, partnerContext)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={classes}
                  data-testid="partner-tab"
                >
                  <Icon className="size-6" aria-hidden="true" />
                  {entry.label}
                </a>
              );
            })}

            <p className="ml-auto hidden shrink-0 self-center pr-5 text-[12px] text-subtle lg:block">
              Hotels, trains, buses and cabs open the partner&rsquo;s own site
            </p>
          </div>

          {/* -------------------- the search row ------------------ */}
          <div className="px-4 pt-5 sm:px-5">
            <FieldRow>
              {/* Destination is the one typed cell, so it holds a real
                  input rather than a display value. */}
              <div
                className={`min-w-0 px-[18px] py-3.5 ${
                  destinationError ? 'bg-estimate-bg/50' : ''
                }`}
              >
                <DestinationAutocomplete
                  value={destination}
                  onChange={(next) => {
                    setDestination(next);
                    setPicked(null);
                  }}
                  onSelect={setPicked}
                  error={destinationError}
                  label="Destination"
                  placeholder="Kyoto"
                  variant="field"
                />
              </div>

              <Field
                as="div"
                label="Starting from"
                value={
                  <input
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                    placeholder="Add"
                    maxLength={80}
                    aria-label="Starting from"
                    className="w-full border-0 bg-transparent p-0 text-[26px] leading-tight font-bold tracking-[-0.01em] text-text placeholder:text-faint focus-visible:outline-none"
                  />
                }
                hint="Optional, for travel time"
              />

              <Field
                label="Start date"
                onClick={() => setEditing(editing === 'date' ? null : 'date')}
                aria-expanded={editing === 'date'}
                value={
                  <>
                    {dateValue}{' '}
                    <span className="text-[16px] font-semibold">{dateSuffix}</span>
                  </>
                }
                hint={dateHint}
              />

              <Field
                label="Days"
                onClick={() => setEditing(editing === 'date' ? null : 'date')}
                value={days}
                hint={`${Math.max(0, days - 1)} nights`}
              />

              <Field
                label="Travellers and budget"
                onClick={() => setEditing(editing === 'who' ? null : 'who')}
                aria-expanded={editing === 'who'}
                value={
                  <>
                    {travellers}{' '}
                    <span className="text-[16px] font-semibold">
                      {travellers === 1 ? 'Adult' : 'Adults'}
                    </span>
                  </>
                }
                hint={`${BUDGET_LABEL[budget]}, ${pace} pace`}
              />
            </FieldRow>

            {/* ------------------ inline editors ----------------- */}
            {editing === 'date' ? (
              <div className="mt-3 rounded-md border border-line bg-surface-alt p-4">
                <DateRangePicker
                  label="Dates"
                  start={startDate}
                  end={endDate}
                  minDate={todayISO()}
                  maxRangeDays={14}
                  onChange={({ start, end }) => {
                    setStartDate(start);
                    setEndDate(end);
                  }}
                />
              </div>
            ) : null}

            {editing === 'who' ? (
              <div className="mt-3 grid gap-4 rounded-md border border-line bg-surface-alt p-4 sm:grid-cols-3">
                <NumberStepper
                  label="Travellers"
                  value={travellers}
                  onChange={setTravellers}
                  min={1}
                  max={12}
                />
                <fieldset>
                  <legend className="mb-1.5 text-[12px] font-semibold tracking-wide text-subtle uppercase">
                    Budget
                  </legend>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(BUDGET_LABEL).map(([value, label]) => (
                      <Chip
                        key={value}
                        active={budget === value}
                        onClick={() => setBudget(value)}
                      >
                        {label}
                      </Chip>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="mb-1.5 text-[12px] font-semibold tracking-wide text-subtle uppercase">
                    Pace
                  </legend>
                  <div className="flex flex-wrap gap-1.5">
                    {['relaxed', 'balanced', 'packed'].map((value) => (
                      <Chip
                        key={value}
                        active={pace === value}
                        onClick={() => setPace(value)}
                      >
                        {value}
                      </Chip>
                    ))}
                  </div>
                </fieldset>
              </div>
            ) : null}

            {/* -------------------- interests -------------------- */}
            <div className="mt-4 flex flex-wrap items-center gap-2.5 pb-11 text-[13px]">
              <span className="font-semibold text-muted">Interests</span>
              {INTERESTS.map((value) => (
                <Chip
                  key={value}
                  active={interests.includes(value)}
                  onClick={() => toggleInterest(value)}
                  data-testid="interest-chip"
                >
                  {value}
                </Chip>
              ))}

              <span className="ml-auto text-muted">
                Popular:{' '}
                {POPULAR.map((city, index) => (
                  <span key={city}>
                    <button
                      type="button"
                      onClick={() => {
                        setDestination(city);
                        setPicked(null);
                        setTouched(false);
                      }}
                      className="text-ink-on-tint underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                    >
                      {city}
                    </button>
                    {index < POPULAR.length - 1 ? ' · ' : ''}
                  </span>
                ))}
              </span>
            </div>
          </div>

          {/* --------------------- the CTA --------------------- */}
          <div className="absolute inset-x-0 -bottom-6 flex justify-center">
            <Button
              type="submit"
              variant="cta"
              size="cta"
              disabled={!canSubmit}
              aria-describedby={!canSubmit ? 'plan-blocked' : undefined}
              data-testid="plan-trip"
              className={canSubmit ? 'wl-pulse w-[260px]' : 'w-[260px]'}
            >
              PLAN TRIP
            </Button>
          </div>

          {!canSubmit ? (
            <p id="plan-blocked" role="status" className="sr-only">
              Enter a destination to continue
            </p>
          ) : null}
        </form>

        <div className="mt-2 flex justify-end">
          <Attribution photo={PHOTOS.hero} />
        </div>
      </div>

      {/* ====================== trust strip ====================== */}
      <div className="mx-auto w-full max-w-(--container-page) px-4 pt-12 sm:px-6">
        <Card className="wl-up grid grid-cols-1 divide-y divide-line-soft sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
          {[
            [
              'Places checked on the map',
              'Each stop is looked up in OpenStreetMap. Mismatches are shown, not hidden.',
            ],
            [
              'Routes with less backtracking',
              'Stops are grouped by area and ordered to cut distance. Each trip shows what it saved.',
            ],
            [
              'Costs marked as estimates',
              'Prices and opening hours are labelled as estimates until you confirm them.',
            ],
            [
              'Photos with credit',
              'Images come from Wikimedia Commons with author and licence shown.',
            ],
          ].map(([title, body], index) => (
            <div
              key={title}
              className={`px-5 py-4 ${index < 3 ? 'lg:border-r lg:border-line-soft' : ''}`}
              data-testid="trust-point"
            >
              {/*
                * h2, not h3. These four sit directly under the page's h1
                * with no section heading in between, so h3 skipped a
                * level - which is what heading-order flagged. They are
                * four peer claims about what the product does, at the
                * same level as the sections below it, and being visually
                * small is not a reason to demote the semantics.
                */}
              <h2 className="text-sm font-bold text-text">{title}</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </Card>
      </div>

      {/* =================== sample itineraries ================== */}
      <div className="mx-auto w-full max-w-(--container-page) px-4 pt-10 sm:px-6">
        <Card className="p-5 sm:p-6">
          <CardHeading>Sample itineraries</CardHeading>
          <CardSub className="mt-1">
            Real runs of the planner, with their verification counts.
          </CardSub>

          <div className="wl-stagger mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {SAMPLES.map((sample) => (
              <button
                key={sample.destination}
                type="button"
                onClick={() => useSample(sample)}
                data-testid="sample-trip"
                className="wl-lift block overflow-hidden rounded-md border border-line text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <Photo photo={sample.photo} alt={sample.destination} ratio="aspect-[16/10]" />
                <div className="p-4">
                  <h3 className="text-sm font-bold text-text">{sample.destination}</h3>
                  <p className="mt-0.5 text-[13px] text-subtle tabular">
                    {sample.days} days · {sample.stops} stops
                  </p>
                  <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[13px]">
                    <span className="font-semibold text-verified-text tabular">
                      {sample.verified} of {sample.stops} confirmed
                    </span>
                    <span className="text-subtle">· {sample.note}</span>
                  </p>
                </div>
              </button>
            ))}

            {/* The third card is the invitation, not a third sample. */}
            <div className="flex flex-col justify-center rounded-md border border-dashed border-line-strong p-5">
              <h3 className="text-sm font-bold text-text">Your destination</h3>
              <p className="mt-1 text-[13px] text-muted">
                Enter a city above to build and check your own trip.
              </p>
              <a
                href="#plan"
                className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-on-tint hover:underline"
              >
                Start planning
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        </Card>
      </div>

      {/* ====================== label table ====================== */}
      <div className="mx-auto w-full max-w-(--container-page) px-4 pt-10 sm:px-6" id="labels">
        <Card className="p-5 sm:p-6">
          <CardHeading as="h2">What the labels on each stop mean</CardHeading>

          <dl className="mt-4 divide-y divide-line-soft">
            {Object.entries(STATUSES).map(([key, status]) => (
              <div key={key} className="grid gap-1 py-3 sm:grid-cols-[170px_1fr] sm:gap-4">
                <dt>
                  {/*
                    * The Badge component, not a hand-rolled copy of its
                    * tones. This block had its own ternary over
                    * verified/estimate/neutral, which meant badge.jsx -
                    * the file whose header calls it the product's single
                    * vocabulary - was not in fact the only definition.
                    */}
                  <Badge tone={status.tone}>{status.label}</Badge>
                </dt>
                <dd className="text-[13px] leading-relaxed text-muted">
                  {status.blurb}
                  {status.counts ? null : (
                    <span className="text-subtle">
                      {' '}
                      Does not count towards the verification score.
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      {/* ======================= B2B band ======================== */}
      <div
        className="mx-auto w-full max-w-(--container-page) px-4 pt-10 pb-12 sm:px-6"
        id="business"
      >
        <div className="rounded-md bg-footer px-6 py-7 text-white sm:px-8">
          <p className="text-[12px] font-semibold tracking-[0.08em] text-on-dark uppercase">
            For travel agencies and platforms
          </p>
          <h2 className="mt-2 max-w-[28ch] text-[24px] leading-tight font-bold">
            Put verified itineraries on your own site
          </h2>
          <p className="mt-2 max-w-[62ch] text-[14px] text-on-dark">
            A REST API and an embeddable widget, themed to your brand. Every
            itinerary carries the same verification data you see here.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button asChild variant="primary" size="md">
              <a href="/docs">API documentation</a>
            </Button>
            <Button
              asChild
              variant="secondary"
              size="md"
              className="border-white/25 bg-transparent text-white hover:bg-white/10"
            >
              <a href="/business">Request a demo</a>
            </Button>
          </div>
        </div>
      </div>

      {recentCount > 0 ? (
        <div className="mx-auto w-full max-w-(--container-page) px-4 pb-12 sm:px-6">
          <Button variant="secondary" onClick={onViewTrips}>
            Open my {recentCount} saved trip{recentCount === 1 ? '' : 's'}
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
