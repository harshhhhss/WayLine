/**
 * The three explanations: why this order, where to stay, and what to do if
 * it rains.
 *
 * EVERY NUMBER ON SCREEN HERE COMES FROM THE SERVER. None of it is
 * recomputed in the browser, because all three are derived with the
 * optimizer's own distance and travel-time functions, and a second
 * implementation here would drift from the first.
 *
 * Each panel is allowed to say nothing. A two-stop day has no ordering to
 * explain, a trip with no suggestion order recorded has no honest baseline
 * to measure against, and a day with nothing outdoors needs no rain plan.
 * In all three cases the panel says so in words rather than rendering
 * "saved 0 minutes", which reads as a bug.
 */

import { useState } from 'react';
import {
  ArrowRight,
  BedDouble,
  CloudRain,
  Info,
  Route,
  Sparkles,
} from 'lucide-react';

import { cn } from '../../lib/cn.js';
import { Button } from '../ui/button.jsx';

function Panel({ icon: Icon, title, children, testId, id }) {
  return (
    <section
      className="rounded-xl border border-line bg-surface p-4 scroll-mt-32"
      data-testid={testId}
      id={id}
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold text-fg">
        <Icon className="size-4 text-primary" aria-hidden="true" />
        {title}
      </h3>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

const Quiet = ({ children }) => (
  <p className="text-[13px] text-muted">{children}</p>
);

/* ================================================================== *
 * Why this order
 * ================================================================== */

export function WhyThisOrder({ insights, activeDay }) {
  const entry = insights?.order?.days?.find((d) => d.day === activeDay);
  const explanation = entry?.explanation;
  const total = insights?.order?.total;

  return (
    <Panel
      icon={Route}
      title="Why this order"
      testId="why-this-order"
      // The day board links here with #why-this-order; scroll-mt on the
      // panel keeps it clear of the sticky summary bar on arrival.
      id="why-this-order"
    >
      {!explanation ? (
        <Quiet>
          {/* The honest cases, named rather than hidden. */}
          This day has too few stops for the order to matter — with two
          stops, either way round is the same journey.
        </Quiet>
      ) : !explanation.improved ? (
        <Quiet>
          Day {activeDay} was already the shortest route through these{' '}
          {explanation.stops} stops. Nothing needed reordering.
        </Quiet>
      ) : (
        <>
          <p className="text-[13px] text-fg">
            Reordering day {activeDay} saves{' '}
            <strong className="text-verified tabular">
              {explanation.savedMin} minutes
            </strong>{' '}
            and{' '}
            <strong className="text-verified tabular">
              {explanation.savedKm} km
            </strong>{' '}
            against visiting them in the order they were suggested.
          </p>

          <dl className="mt-3 grid grid-cols-2 gap-2 text-[13px]">
            <div className="rounded-lg bg-sunken p-2">
              <dt className="text-[11px] text-subtle">As suggested</dt>
              <dd className="font-semibold text-muted tabular">
                {explanation.suggested.km} km · {explanation.suggested.min} min
              </dd>
            </div>
            <div className="rounded-lg bg-verified-soft p-2">
              <dt className="text-[11px] text-verified">As planned</dt>
              <dd className="font-semibold text-verified tabular">
                {explanation.optimized.km} km · {explanation.optimized.min} min
              </dd>
            </div>
          </dl>

          <ol className="mt-3 space-y-1">
            {explanation.sequence
              .filter((s) => s.from !== s.to)
              .slice(0, 5)
              .map((s) => (
                <li
                  key={s.name}
                  className="flex items-center gap-2 text-[12px] text-muted"
                >
                  <span className="tabular text-subtle">#{s.from}</span>
                  <ArrowRight className="size-3" aria-hidden="true" />
                  <span className="tabular text-fg">#{s.to}</span>
                  <span className="truncate">{s.name}</span>
                </li>
              ))}
          </ol>

          {total?.daysExplained > 1 ? (
            <p className="mt-3 border-t border-line pt-2 text-[12px] text-subtle">
              Across the whole trip: {total.savedMin} minutes and{' '}
              {total.savedKm} km saved over {total.daysImproved} of{' '}
              {total.daysExplained} days.
            </p>
          ) : null}
        </>
      )}

      <p className="mt-3 flex items-start gap-1.5 text-[11px] text-subtle">
        <Info className="mt-px size-3 shrink-0" aria-hidden="true" />
        Straight-line distances at 25 km/h with a 5-minute buffer per leg —
        the same estimate the schedule is built from, not a road route.
      </p>
    </Panel>
  );
}

/* ================================================================== *
 * Best base
 * ================================================================== */

export function BestBase({ insights, onFindStays }) {
  const base = insights?.base;

  return (
    <Panel icon={BedDouble} title="Where to stay" testId="best-base">
      {!base ? (
        <Quiet>
          Not enough stops yet to work out which part of town saves you the
          most travelling.
        </Quiet>
      ) : (
        <>
          <p className="text-[13px] text-fg">
            Stay near{' '}
            <strong>
              {base.nearest.name}
              {base.nearest.localName ? (
                <span className="ml-1 font-normal text-muted">
                  {base.nearest.localName}
                </span>
              ) : null}
            </strong>
            .
          </p>

          <p className="mt-1.5 text-[13px] text-muted">
            About{' '}
            <strong className="text-fg tabular">{base.avgMinPerDay} min</strong>{' '}
            of travel a day to reach where each day starts
            {base.comparedWith ? (
              <>
                , against{' '}
                <span className="tabular">
                  {base.comparedWith.avgMinPerDay}
                </span>{' '}
                min if you stayed near {base.comparedWith.name}
              </>
            ) : null}
            .
          </p>

          {base.savedMinPerDay > 0 ? (
            <p className="mt-2 inline-flex rounded-full bg-verified-soft px-2 py-0.5 text-[12px] font-medium text-verified tabular">
              ~{base.savedMinPerDay} min a day saved
            </p>
          ) : null}

          {onFindStays ? (
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => onFindStays(base.anchor)}
            >
              <BedDouble aria-hidden="true" />
              Search stays near here
            </Button>
          ) : null}

          <p className="mt-3 flex items-start gap-1.5 text-[11px] text-subtle">
            <Info className="mt-px size-3 shrink-0" aria-hidden="true" />
            {base.basis} This is a neighbourhood, not a hotel recommendation —
            Wayline does not know what is available or what it costs.
          </p>
        </>
      )}
    </Panel>
  );
}

/* ================================================================== *
 * Rain plan
 * ================================================================== */

export function RainPlan({ insights, activeDay }) {
  const [open, setOpen] = useState(false);
  const entry = insights?.rain?.days?.find((d) => d.day === activeDay);
  const plan = entry?.plan;

  return (
    <Panel icon={CloudRain} title="If it rains" testId="rain-plan">
      {!plan ? (
        <Quiet>Not enough stops this day to rearrange.</Quiet>
      ) : !plan.changed ? (
        <Quiet>{plan.note}</Quiet>
      ) : (
        <>
          <p className="text-[13px] text-fg">
            {plan.indoor} indoor, {plan.outdoor} open-air
            {plan.unknown ? `, ${plan.unknown} unclear` : ''}. A wet-weather
            order moves the indoor ones first.
          </p>

          <Button
            variant="outline"
            size="sm"
            className="mt-2.5"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            data-testid="rain-plan-toggle"
          >
            {open ? 'Hide the changes' : 'Show what would change'}
          </Button>

          {open ? (
            <div className="mt-3 rounded-lg border border-line bg-sunken p-3">
              <ol className="space-y-1.5" data-testid="rain-plan-diff">
                {plan.order
                  .slice()
                  .sort((a, b) => a.to - b.to)
                  .map((item) => (
                    <li
                      key={item.name}
                      className={cn(
                        'flex items-center gap-2 text-[12px]',
                        item.moved ? 'text-fg' : 'text-subtle'
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex h-4 shrink-0 items-center rounded-full px-1.5 text-[10px] font-medium',
                          item.shelter === 'indoor'
                            ? 'bg-verified-soft text-verified'
                            : item.shelter === 'outdoor'
                              ? 'bg-estimate-soft text-estimate'
                              : 'bg-inset text-muted'
                        )}
                      >
                        {item.shelter}
                      </span>

                      {item.moved ? (
                        <span className="tabular text-subtle">
                          #{item.from} <ArrowRight className="inline size-3" aria-hidden="true" /> #
                          {item.to}
                        </span>
                      ) : (
                        <span className="tabular text-subtle">#{item.to}</span>
                      )}

                      <span className="truncate">{item.name}</span>
                    </li>
                  ))}
              </ol>

              <p className="mt-2.5 border-t border-line pt-2 text-[11px] text-subtle">
                {plan.km.after > plan.km.before
                  ? `Costs ${(plan.km.after - plan.km.before).toFixed(1)} km more walking — sheltering usually does.`
                  : `Also ${(plan.km.before - plan.km.after).toFixed(1)} km shorter.`}{' '}
                Nothing was removed.
              </p>
            </div>
          ) : null}
        </>
      )}

      {/* The single most important sentence in this panel. */}
      <p className="mt-3 flex items-start gap-1.5 text-[11px] text-subtle">
        <Sparkles className="mt-px size-3 shrink-0" aria-hidden="true" />
        Not a forecast. Wayline does not check the weather — this is a
        contingency you can look at, worked out from what is under a roof.
      </p>
    </Panel>
  );
}

export default function Insights({ insights, activeDay, onFindStays }) {
  return (
    <div className="grid gap-3">
      <WhyThisOrder insights={insights} activeDay={activeDay} />
      <BestBase insights={insights} onFindStays={onFindStays} />
      <RainPlan insights={insights} activeDay={activeDay} />
    </div>
  );
}
