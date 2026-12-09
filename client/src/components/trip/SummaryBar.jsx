/**
 * The sticky trip summary.
 *
 * It stays on screen because the verification score is the product's whole
 * claim, and a claim that scrolls away while you read the thing it is about
 * is not doing its job. Everything else in the bar earns its place by being
 * a number you check repeatedly while editing: how many stops, how far, how
 * much.
 *
 * WHAT IS NOT HERE. No price total presented as a cost, no rating, no
 * "popularity". The money figure is labelled an estimate every time it
 * appears, because Wayline has no price feed and never will claim one.
 */

import { BadgeCheck, Car, Route, Wallet } from 'lucide-react';

import { cn } from '../../lib/cn.js';

function Stat({ icon: Icon, label, value, hint, testId }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon className="size-4 shrink-0 text-subtle" aria-hidden="true" />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-fg tabular" data-testid={testId}>
          {value}
        </p>
        <p className="truncate text-[11px] text-subtle">{hint || label}</p>
      </div>
    </div>
  );
}

/**
 * The score, as a bar rather than a ring.
 *
 * The quantity is a proportion of a known total, and a bar reads as "most
 * of them" at a glance where a ring reads as a percentage you have to
 * interpret. The denominator is always shown - "93%" hides whether that is
 * 14 of 15 or 1,400 of 1,500, and here it is always the former.
 */
export function VerificationScore({ geocoding, compact = false }) {
  const total = geocoding?.total ?? 0;
  const verified = geocoding?.verified ?? 0;
  const pct = total ? Math.round((verified / total) * 100) : 0;

  const tone =
    pct >= 80 ? 'text-verified' : pct >= 50 ? 'text-estimate' : 'text-flag';
  const fill =
    pct >= 80 ? 'bg-verified' : pct >= 50 ? 'bg-estimate' : 'bg-flag';

  return (
    <div className={cn('min-w-0', compact ? 'w-32' : 'w-44')}>
      <div className="flex items-baseline gap-1.5">
        <BadgeCheck className={cn('size-4 shrink-0', tone)} aria-hidden="true" />
        <span
          className={cn('font-display font-bold tabular', tone, compact ? 'text-base' : 'text-lg')}
          data-testid="verification-score"
        >
          {verified}
        </span>
        <span className="text-[13px] text-muted tabular">of {total}</span>
        <span className="text-[11px] text-subtle">verified</span>
      </div>

      <div
        className="mt-1 h-1.5 overflow-hidden rounded-full bg-inset"
        role="img"
        aria-label={`${verified} of ${total} places verified against OpenStreetMap`}
      >
        <div className={cn('h-full rounded-full', fill)} style={{ width: `${pct}%` }} />
      </div>

      {!compact && geocoding ? (
        <p className="mt-1 text-[11px] text-subtle">
          {geocoding.confirmed ?? 0} confirmed · {geocoding.corrected ?? 0} corrected
          {geocoding.unconfirmed ? ` · ${geocoding.unconfirmed} not found` : ''}
        </p>
      ) : null}
    </div>
  );
}

export default function SummaryBar({ trip, summary, children }) {
  const geocoding = trip?.meta?.geocoding;
  const stops = summary?.totalStops ?? trip?.summary?.totalStops ?? 0;
  const km = summary?.totalDistanceKm ?? trip?.summary?.totalDistanceKm ?? 0;
  const cost = summary?.totalCost ?? trip?.summary?.totalCost ?? 0;
  const travelMin = summary?.totalTravelMin ?? trip?.summary?.totalTravelMin ?? 0;

  return (
    <div
      className="sticky top-15 z-40 border-b border-line bg-surface/95 backdrop-blur-sm"
      data-testid="summary-bar"
    >
      <div className="mx-auto w-full max-w-(--container-content) px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 items-center gap-4 sm:gap-6">
            <div className="min-w-0">
              <h1 className="truncate font-display text-lg font-bold text-fg sm:text-xl">
                {trip?.destination || 'Your trip'}
              </h1>
              <p className="truncate text-[12px] text-muted">
                {trip?.days} day{trip?.days === 1 ? '' : 's'} · {trip?.pace} pace ·{' '}
                {trip?.travellers} traveller{trip?.travellers === 1 ? '' : 's'}
              </p>
            </div>

            <span className="hidden h-9 w-px bg-line sm:block" aria-hidden="true" />

            <VerificationScore geocoding={geocoding} />
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Stat
              icon={Route}
              label="distance"
              value={`${Number(km).toFixed(1)} km`}
              hint="total distance"
              testId="summary-km"
            />
            <Stat
              icon={Car}
              label="travel"
              value={`${Math.round(travelMin / 60)}h ${Math.round(travelMin % 60)}m`}
              hint="moving between stops"
            />
            <Stat
              icon={Wallet}
              label="cost"
              value={`₹${Math.round(Number(cost)).toLocaleString('en-IN')}`}
              // Said every single time the number appears.
              hint="estimate, not a quote"
              testId="summary-cost"
            />
            <Stat
              icon={BadgeCheck}
              label="stops"
              value={String(stops)}
              hint="stops planned"
            />
          </div>

          {children ? (
            <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
              {children}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
