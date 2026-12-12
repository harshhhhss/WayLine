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
import { STATUSES, StatusBadge, statusOf as baseStatusOf } from '../ui/badge.jsx';

/**
 * The extra detail each state gets HERE, and nothing more.
 *
 * The label, the colour and whether a state counts towards the score are
 * NOT defined in this file. They live in ui/badge.jsx, which is the
 * product's vocabulary, and are read from it below. This file used to
 * carry its own copy, and the copies had already drifted: `corrected`
 * was green here and ink there - which is exactly the distinction the
 * canvas introduced on purpose, because a pin that moved is not the same
 * event as a clean match.
 *
 * What belongs here is the longer explanation and the icon, because
 * neither of those fits inside a 22px badge.
 */
const DETAIL = {
  confirmed: {
    icon: BadgeCheck,
    blurb:
      'Found in OpenStreetMap close to where the model placed it. The coordinates are the gazetteer’s.',
  },
  corrected: {
    icon: PencilLine,
    blurb:
      'Found in OpenStreetMap, but somewhere else. The pin was moved to the real coordinates and the day was scheduled from there.',
  },
  unconfirmed: {
    icon: ShieldQuestion,
    blurb:
      'Nothing in OpenStreetMap matched this name nearby, or the nearest match was a different place and was rejected. The model’s own coordinates were kept and nothing is claimed about them.',
  },
  unchecked: {
    icon: CircleHelp,
    blurb: 'Verification did not run for this stop.',
  },
};

/** The canonical status, with this file's icon and long blurb attached. */
export function statusOf(stop) {
  const key = STATUSES[stop?.geo?.status] ? stop.geo.status : 'unchecked';
  return { ...baseStatusOf(stop), ...DETAIL[key] };
}

/** Badge tone -> chip classes, for the popover's own header block. */
const CHIPS = {
  verified: 'bg-verified-bg text-verified-text',
  estimate: 'bg-estimate-bg text-estimate-text',
  ink: 'bg-ink-tint text-ink-on-tint',
  neutral: 'bg-surface-alt text-subtle',
};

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
      {/*
        * THE TRIGGER IS THE BADGE ITSELF.
        *
        * Not a badge with a question mark bolted on beside it: the thing
        * making the claim is the thing you press to see the receipt, so
        * there is nothing to discover. It renders through `StatusBadge`,
        * the one definition of how a status looks, so a row and its
        * popover cannot disagree about what colour "corrected" is.
        */}
      <Popover.Trigger asChild>
        <StatusBadge
          as="button"
          stop={stop}
          type="button"
          className={cn(
            'cursor-pointer transition-shadow',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
            'hover:ring-1 hover:ring-line-strong',
            className
          )}
          aria-label={`${status.label}. How this was checked.`}
        />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          sideOffset={6}
          collisionPadding={12}
          className={cn(
            'z-[70] w-[min(21rem,calc(100vw-2rem))] rounded-sm border border-line',
            'bg-surface p-4 shadow-sm',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0'
          )}
        >
          <div className="flex items-start gap-2">
            <span
              className={cn(
                'mt-0.5 flex size-6 items-center justify-center rounded-xs',
                CHIPS[status.tone] || CHIPS.neutral
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text">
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
                <Sparkles className="size-3 text-ink" aria-hidden="true" />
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
              <span
                className={status.counts ? 'text-verified-text' : 'text-estimate-text'}
              >
                {status.counts ? 'Yes' : 'No'}
              </span>
            </Row>
          </dl>

          {osmLink ? (
            <a
              href={osmLink}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-ink underline-offset-4 hover:underline"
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

          <Popover.Arrow className="fill-[var(--color-surface)]" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex gap-3">
      <dt className="w-32 shrink-0 text-subtle">{label}</dt>
      <dd className="min-w-0 flex-1 text-text">{children}</dd>
    </div>
  );
}
