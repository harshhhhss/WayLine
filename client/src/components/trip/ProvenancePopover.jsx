/**
 * Where this stop came from, and how far to trust it.
 *
 * WHY A POPOVER AND NOT A TOOLTIP
 * The content is not a label, it is a small table with links in it. A
 * tooltip dismisses on mouse-out, cannot be opened by touch, and cannot
 * contain a focusable element - all three of which this needs. Radix's
 * Popover gives focus trapping, Escape-to-close and correct ARIA wiring,
 * none of which is worth re-deriving.
 *
 * WHY IT EXISTS AT ALL
 * "14 of 15 verified" is a claim. This is the receipt behind one row of it:
 * which gazetteer answered, what name it matched, how far the coordinate
 * moved, and - when nothing matched - why. A verification score nobody can
 * audit is just a number with a tick next to it.
 */

import * as Popover from '@radix-ui/react-popover';
import {
  BadgeCheck,
  CircleHelp,
  ExternalLink,
  PencilLine,
  ShieldQuestion,
  Sparkles,
} from 'lucide-react';

import { cn } from '../../lib/cn.js';

/**
 * The four states, and the plain-English meaning of each.
 *
 * `counts` records whether the state contributes to the verification score.
 * It is shown explicitly because "corrected counts as verified" is the one
 * thing people assume wrongly, and assuming it wrongly in either direction
 * makes the headline number look dishonest.
 */
export const STATUS = {
  confirmed: {
    label: 'Confirmed',
    icon: BadgeCheck,
    chip: 'bg-verified-soft text-verified',
    dot: 'bg-verified',
    counts: true,
    blurb:
      'Found in OpenStreetMap close to where the model placed it. The coordinates are the gazetteer’s.',
  },
  corrected: {
    label: 'Location corrected',
    icon: PencilLine,
    chip: 'bg-verified-soft text-verified',
    dot: 'bg-verified',
    counts: true,
    blurb:
      'Found in OpenStreetMap, but somewhere else. The pin was moved to the real coordinates and the day was scheduled from there.',
  },
  unconfirmed: {
    label: 'Not confirmed',
    icon: ShieldQuestion,
    chip: 'bg-estimate-soft text-estimate',
    dot: 'bg-estimate',
    counts: false,
    blurb:
      'Nothing in OpenStreetMap matched this name nearby, or the nearest match was a different place and was rejected. The model’s own coordinates were kept and nothing is claimed about them.',
  },
  unchecked: {
    label: 'Not checked',
    icon: CircleHelp,
    chip: 'bg-inset text-muted',
    dot: 'bg-slate-400',
    counts: false,
    blurb: 'Verification did not run for this stop.',
  },
};

export function statusOf(stop) {
  return STATUS[stop?.geo?.status] || STATUS.unchecked;
}

/** The small badge that sits on a stop card and opens the popover. */
export default function ProvenancePopover({ stop, className }) {
  const geo = stop?.geo ?? null;
  const status = statusOf(stop);
  const Icon = status.icon;

  const osmLink =
    Number.isFinite(stop?.lat) && Number.isFinite(stop?.lng)
      ? `https://www.openstreetmap.org/?mlat=${stop.lat}&mlon=${stop.lng}#map=17/${stop.lat}/${stop.lng}`
      : null;

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium',
            'transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
            'hover:ring-1 hover:ring-line-strong',
            status.chip,
            className
          )}
          aria-label={`${status.label}. How this was checked.`}
        >
          <Icon className="size-3" aria-hidden="true" />
          {status.label}
          {geo?.status === 'corrected' && Number.isFinite(geo.movedKm)
            ? ` · ${geo.movedKm < 1 ? `${Math.round(geo.movedKm * 1000)} m` : `${geo.movedKm.toFixed(1)} km`}`
            : ''}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          sideOffset={6}
          collisionPadding={12}
          className={cn(
            'z-[70] w-[min(21rem,calc(100vw-2rem))] rounded-xl border border-line',
            'bg-surface p-4 shadow-raised',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0'
          )}
        >
          <div className="flex items-start gap-2">
            <span className={cn('mt-0.5 flex size-6 items-center justify-center rounded-md', status.chip)}>
              <Icon className="size-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="font-display text-sm font-semibold text-fg">
                {status.label}
              </p>
              <p className="mt-1 text-[13px] leading-snug text-muted">
                {status.blurb}
              </p>
            </div>
          </div>

          <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-[13px]">
            <Row label="Suggested by">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="size-3 text-primary" aria-hidden="true" />
                Language model
              </span>
            </Row>

            <Row label="Checked against">
              {geo?.provider ? (
                <span className="capitalize">{geo.provider}</span>
              ) : (
                <span className="text-subtle">not checked</span>
              )}
            </Row>

            {geo?.matchedName ? (
              <Row label="Matched">
                <span className="break-words">{geo.matchedName}</span>
              </Row>
            ) : null}

            {Number.isFinite(geo?.movedKm) && geo.movedKm > 0 ? (
              <Row label="Moved">
                {geo.movedKm < 1
                  ? `${Math.round(geo.movedKm * 1000)} m`
                  : `${geo.movedKm.toFixed(1)} km`}
              </Row>
            ) : null}

            {geo?.reason ? (
              /*
               * The label depends on the outcome. `geo.reason` is populated
               * for successes as well as failures - on a confirmed stop it
               * explains WHY it matched - so a fixed "Why not" caption put
               * a failure framing on a perfectly good match.
               */
              <Row label={status.counts ? 'Match detail' : 'Why not'}>
                <span className="break-words">{geo.reason}</span>
              </Row>
            ) : null}

            <Row label="Counts towards score">
              <span className={status.counts ? 'text-verified' : 'text-estimate'}>
                {status.counts ? 'Yes' : 'No'}
              </span>
            </Row>
          </dl>

          {osmLink ? (
            <a
              href={osmLink}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-primary underline-offset-4 hover:underline"
            >
              Check it yourself on OpenStreetMap
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          ) : null}

          {/* Opening hours are the thing people assume we check. We do not. */}
          <p className="mt-3 border-t border-line pt-2 text-[11px] text-subtle">
            Opening hours, prices and whether it is still trading are not
            checked.
          </p>

          <Popover.Arrow className="fill-[var(--surface)]" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex gap-3">
      <dt className="w-32 shrink-0 text-subtle">{label}</dt>
      <dd className="min-w-0 flex-1 text-fg">{children}</dd>
    </div>
  );
}
