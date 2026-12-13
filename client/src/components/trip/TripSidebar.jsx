/**
 * The 380px rail: the map, then the three things the map cannot say.
 *
 * ORDER IS AN ARGUMENT. Map, then verification, then why this order,
 * then where to stay. That is the sequence a sceptical reader actually
 * takes: where are these places, are they real, why in this sequence,
 * and where do I sleep. Putting verification first would be louder but
 * would ask someone to trust a number before they had seen the thing it
 * is about.
 *
 * STICKY, because the map is what you glance at constantly while moving
 * stops around, and a map you have to scroll back to is a map you stop
 * using. Below `lg` the rail drops under the day, because a sticky map
 * on a 390px screen eats the half of the viewport you need for the list.
 *
 * NO CARD HERE INVENTS A NUMBER. The verification counts come from the
 * geocoder, the saving comes from the optimizer's own distance function,
 * and "where to stay" names a part of town rather than a hotel - because
 * Wayline knows where the stops are, not which hotels exist or what
 * they cost. The hotel link hands that question to a partner.
 */

import { BadgeCheck, Hotel, Route } from 'lucide-react';

import { cn } from '../../lib/cn.js';
import { partnerUrl } from '../../lib/partners.js';
import { PartnerLink } from '../ui/button.jsx';
import { STATUSES } from '../ui/badge.jsx';
import TripMap from '../TripMap.jsx';

/* ================================================================== *
 * The legend
 * ================================================================== */

/**
 * What the pin colours mean, under the map that uses them.
 *
 * Read from `STATUSES` rather than restated, so a colour cannot be
 * changed in the badge file and left stale here. `unchecked` is left out
 * on purpose: it only exists when the geocoder was down, and a legend
 * entry for a state that is usually absent is noise.
 */
function Legend() {
  const shown = ['confirmed', 'corrected', 'unconfirmed'];

  return (
    <ul
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line px-3.5 py-2.5"
      data-testid="map-legend"
    >
      {shown.map((key) => (
        <li
          key={key}
          className="flex items-center gap-1.5 text-[12px] text-muted"
        >
          <span
            className="size-2.5 rounded-full"
            style={{ background: STATUSES[key].pin }}
            aria-hidden="true"
          />
          {STATUSES[key].label}
        </li>
      ))}
    </ul>
  );
}

/* ================================================================== *
 * Card shell
 * ================================================================== */

function RailCard({ label, icon: Icon, children, testId, id }) {
  return (
    <section
      id={id}
      data-testid={testId}
      className="rounded-sm border border-line bg-surface p-3.5"
    >
      <h3 className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-subtle uppercase">
        {Icon ? <Icon className="size-3.5" aria-hidden="true" /> : null}
        {label}
      </h3>
      {children}
    </section>
  );
}

/* ================================================================== *
 * Verification
 * ================================================================== */

/**
 * The score, as a 6px bar.
 *
 * The denominator is always shown. "93%" hides whether that is 14 of 15
 * or 1,400 of 1,500, and here it is always the former - a trip has
 * fifteen stops, so the fraction is the honest form and the percentage
 * is the one that flatters.
 *
 * The line underneath names the shortfall and WHERE it is, because "1
 * stop could not be matched" that does not say which stop is a warning
 * you cannot act on.
 */
export function VerificationCard({ geocoding, days = [] }) {
  const total = geocoding?.total ?? 0;
  const verified = geocoding?.verified ?? 0;
  const pct = total ? Math.round((verified / total) * 100) : 0;
  const missing = Math.max(0, total - verified);

  /** The first unverified stop, as "Day 1, stop 4". */
  const firstProblem = (() => {
    for (const day of days) {
      const stops = (day.stops ?? []).filter((s) => s.type === 'stop');
      const index = stops.findIndex(
        (stop) => !(STATUSES[stop?.geo?.status]?.counts ?? false)
      );
      if (index >= 0) return `Day ${day.day}, stop ${index + 1}`;
    }
    return null;
  })();

  const fill =
    pct >= 80
      ? 'bg-verified'
      : pct >= 50
        ? 'bg-estimate'
        : 'bg-estimate-text';

  return (
    <RailCard label="Verification" icon={BadgeCheck} testId="verification-card">
      <p className="mt-2 text-[17px] font-bold text-text">
        <span data-testid="verification-score" className="tabular">
          {verified} of {total}
        </span>{' '}
        stops confirmed
      </p>

      <div
        className="mt-2.5 h-1.5 overflow-hidden rounded-pill bg-surface-alt"
        role="img"
        aria-label={`${verified} of ${total} stops verified against OpenStreetMap`}
      >
        <div
          className={cn('h-full rounded-pill transition-[width]', fill)}
          style={{ width: `${pct}%` }}
        />
      </div>

      <p className="mt-2.5 text-[12px] text-muted">
        {total === 0 ? (
          'No stops to check yet.'
        ) : missing === 0 ? (
          /*
            * The "at the position the planner expected" clause is TRUE
            * ONLY WHEN NOTHING MOVED. A live Lisbon trip printed "every
            * stop was found at the position the planner expected"
            * directly above "1 position moved to match the map", which
            * is the page contradicting itself in two adjacent
            * sentences - and on the one card whose entire job is to be
            * believed.
            */
          geocoding?.corrected ? (
            'Every stop was found on OpenStreetMap. Some were somewhere other than the planner expected and the pins were moved.'
          ) : (
            'Every stop was found on OpenStreetMap at the position the planner expected.'
          )
        ) : (
          <>
            {missing} stop{missing === 1 ? '' : 's'} could not be matched on the
            map.{' '}
            {firstProblem ? (
              <>
                {missing === 1 ? 'It is' : 'The first is'} flagged on{' '}
                <strong className="font-semibold text-text">
                  {firstProblem}
                </strong>
                .
              </>
            ) : null}
          </>
        )}
      </p>

      {geocoding?.corrected ? (
        <p className="mt-1.5 text-[12px] text-subtle">
          {geocoding.corrected} position{geocoding.corrected === 1 ? '' : 's'}{' '}
          moved to match the map. The distance moved is on the stop.
        </p>
      ) : null}
    </RailCard>
  );
}

/* ================================================================== *
 * Why this order
 * ================================================================== */

export function WhyThisOrderCard({ insights, activeDay, stopCount = 0 }) {
  const day = insights?.order?.days?.find((d) => d.day === activeDay);
  const explanation = day?.explanation;

  /*
   * THREE DIFFERENT SILENCES, AND THEY ARE NOT THE SAME.
   *
   * No insights yet means the request is in flight. Insights present but
   * no explanation for this day means the optimizer had nothing to
   * compare - two stops have exactly one sensible order, so there is no
   * saving to report. Saying "working this out" in that second case is a
   * small lie that never resolves, and a panel stuck on a spinner reads
   * as a broken feature rather than as a day that is too short to
   * optimise.
   */
  const loading = !insights;

  /*
   * TWO DIFFERENT REASONS FOR NO ANSWER, AND THEY ARE NOT THE SAME.
   *
   * The server returns null for a day it cannot explain, and the two
   * causes are: fewer than three stops, where every order is the same
   * route; and no recorded suggestion order to compare against, which
   * is what an older saved trip looks like. Saying "too few stops" over
   * a day with five of them is simply false, and it is the kind of
   * false that makes a reader stop believing the panel that says
   * "saves 19 min".
   */
  const tooShort = stopCount > 0 && stopCount < 3;

  return (
    <RailCard
      id="why-this-order"
      label="Why this order"
      icon={Route}
      testId="why-this-order"
    >
      {loading ? (
        <p className="mt-2 text-[12px] text-muted">Working this out…</p>
      ) : !explanation ? (
        <>
          <p className="mt-2 text-[17px] font-bold text-text">
            {tooShort ? 'Too few stops to reorder' : 'Nothing to compare with'}
          </p>
          <p className="mt-1.5 text-[12px] text-muted">
            {tooShort
              ? 'With fewer than three stops every order is the same route, so there is no saving to report.'
              : 'This trip was saved without the order the places were first suggested in, so there is nothing to measure the current order against. A freshly planned trip will show the saving.'}{' '}
            Distances elsewhere on this page are straight-line estimates rather
            than driving routes.
          </p>
        </>
      ) : !explanation.improved ? (
        <>
          <p className="mt-2 text-[17px] font-bold text-text">
            Already the shortest route
          </p>
          <p className="mt-1.5 text-[12px] text-muted">
            The order the places were first suggested in was already the
            shortest way round this day, so nothing was moved. Measured
            straight-line between stops, which is an estimate rather than a
            driving route.
          </p>
        </>
      ) : (
        <>
          <p className="mt-2 text-[17px] font-bold text-text" data-testid="saved">
            Saves {explanation.savedMin} min and{' '}
            <span className="tabular">{explanation.savedKm}</span> km
          </p>
          <p className="mt-1.5 text-[12px] text-muted">
            Compared with visiting in the order they were first suggested. The
            optimizer groups stops that are near each other so the day does
            less doubling back.
          </p>
          {/*
            * THE BASIS, EVERY TIME.
            *
            * "Saves 19 min" is a claim, and a claim without its method is
            * the kind of number this product exists not to print. The
            * optimizer measures straight-line distance at a fixed speed;
            * saying so is what separates the figure from a guess dressed
            * up as a measurement.
            */}
          <p className="mt-1.5 text-[11px] text-subtle">
            Measured straight-line between stops at a fixed speed. An
            estimate, not a driving route.
          </p>
        </>
      )}
    </RailCard>
  );
}

/* ================================================================== *
 * Where to stay
 * ================================================================== */

export function WhereToStayCard({ insights, trip }) {
  const base = insights?.base;
  if (!base) return null;

  const href = partnerUrl('hotels', {
    destination: base.nearest?.name
      ? `${base.nearest.name}, ${trip?.destination || ''}`
      : trip?.destination || '',
    startDate: trip?.startDate || '',
    endDate: trip?.endDate || '',
    travellers: trip?.travellers || 2,
  });

  return (
    <RailCard label="Where to stay" icon={Hotel} testId="best-base">
      <p className="mt-2 text-[13px] text-muted">
        Stay near{' '}
        <strong className="font-semibold text-text">
          {base.nearest?.name}
        </strong>
        {/* No `local-name` test id here on purpose: this is prose, not a
            list row, so it does not carry the "quieter than the name it
            sits beside" contract that the stop rows do. */}
        {base.nearest?.localName && base.nearest.localName !== base.nearest.name ? (
          <span className="ml-1 text-muted">{base.nearest.localName}</span>
        ) : null}{' '}
        — it is closest to the average of your stops, about{' '}
        <span className="tabular">{base.avgMinPerDay}</span> min of travel a
        day.
        {base.savedMinPerDay > 0 ? (
          <>
            {' '}
            Basing yourself at the far end of the trip instead would cost
            about <span className="tabular">{base.savedMinPerDay}</span> min a
            day more.
          </>
        ) : null}
      </p>

      {/*
        * WHAT THIS IS NOT.
        *
        * A medoid of the stops is a statement about geometry. It says
        * nothing about which hotels are there, what they cost or whether
        * the street is pleasant at night - and a card headed "where to
        * stay" will be read as advice on all three unless it refuses the
        * role in words.
        */}
      <p className="mt-2 text-[11px] text-subtle">{base.basis}</p>
      <p className="mt-1 text-[11px] text-subtle">
        This is not a hotel recommendation. Wayline does not know which
        hotels exist near here or what they cost; it knows which part of town
        costs the least to travel from.
      </p>

      {href ? (
        <PartnerLink href={href} className="mt-3 w-full" data-testid="view-hotels">
          View hotels
        </PartnerLink>
      ) : null}

      <p className="mt-1 text-[11px] text-subtle">
        No prices are shown. The link opens the partner&rsquo;s own site.
      </p>
    </RailCard>
  );
}

/* ================================================================== *
 * The rail
 * ================================================================== */

export default function TripSidebar({
  trip,
  day,
  days,
  insights,
  insightsError,
  activeStop,
  onActivateStop,
}) {
  return (
    <aside
      className="min-w-0 space-y-3 lg:sticky lg:top-24 lg:self-start"
      aria-label="Map and explanations"
    >
      <div className="overflow-hidden rounded-sm border border-line bg-surface">
        {day ? (
          <TripMap
            day={day}
            color="var(--color-ink)"
            activeStop={activeStop}
            onActivate={onActivateStop}
          />
        ) : null}
        <Legend />
      </div>

      <VerificationCard geocoding={trip?.meta?.geocoding} days={days} />

      {insightsError ? (
        <p className="rounded-sm border border-line bg-surface p-3.5 text-[12px] text-muted">
          The explanations could not be loaded ({insightsError}). The plan
          itself is unaffected.
        </p>
      ) : (
        <>
          <WhyThisOrderCard
            insights={insights}
            activeDay={day?.day}
            stopCount={(day?.stops ?? []).filter((s) => s.type === 'stop').length}
          />
          <WhereToStayCard insights={insights} trip={trip} />
        </>
      )}
    </aside>
  );
}
