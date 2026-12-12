/**
 * Verification badges, and the small bordered chips beside them.
 *
 * THIS FILE IS THE PRODUCT'S VOCABULARY.
 *
 * Wayline's whole claim is that it tells you which places it could
 * actually find. There are exactly four answers, they are defined here,
 * and nothing anywhere else is allowed to invent a fifth or re-colour an
 * existing one. The map pins, the score bar, the stop rows and the API's
 * `verification.status` all read from `STATUSES` below, so they cannot
 * drift apart.
 *
 * The two colours carry meaning and may not be used decoratively:
 *   green  = checked against the map
 *   amber  = estimated, or not confirmed
 *
 * `counts` records whether a status contributes to the verification
 * score, and it is shown to the user rather than left implicit, because
 * "corrected counts as verified" is the thing people assume wrongly in
 * both directions.
 */

import { forwardRef } from 'react';

import { cn } from '../../lib/cn.js';

export const STATUSES = {
  confirmed: {
    label: 'Confirmed',
    tone: 'verified',
    counts: true,
    /** Shown in the stop drawer and the labels table on the landing page. */
    blurb:
      'Found on OpenStreetMap at the position the planner expected. Trust it.',
    /** The map pin's fill. */
    pin: 'var(--color-verified)',
  },
  corrected: {
    label: 'Corrected',
    /*
     * INK, not green - this follows the canvas, and the canvas is right.
     *
     * Corrected still COUNTS towards the score (`counts: true`), but it
     * is not the same event as confirmed: the planner was wrong about
     * where the place was and the pin moved. Colouring it green hides
     * that, and a 27 km "correction" coloured as a clean pass is exactly
     * the failure this product exists to prevent. Three states, three
     * colours.
     */
    tone: 'ink',
    counts: true,
    blurb:
      'Found, but the position moved. The distance moved is shown on the stop, so a large move is visible rather than hidden.',
    pin: 'var(--color-ink)',
  },
  unconfirmed: {
    label: 'Not confirmed',
    tone: 'estimate',
    counts: false,
    blurb:
      'No reliable match. The stop stays in the plan, flagged, so you can check it before you go.',
    pin: 'var(--color-estimate)',
  },
  unchecked: {
    label: 'Not checked',
    tone: 'neutral',
    counts: false,
    blurb: 'The map lookup was unavailable when the trip was built.',
    pin: 'var(--color-faint)',
  },
};

/** The status for a stop, defaulting honestly rather than optimistically. */
export function statusOf(stop) {
  return STATUSES[stop?.geo?.status] || STATUSES.unchecked;
}

/** True only for the two statuses that count towards the score. */
export function isVerified(stop) {
  return statusOf(stop).counts;
}

const TONES = {
  verified: 'bg-verified-bg text-verified-text',
  estimate: 'bg-estimate-bg text-estimate-text',
  neutral: 'bg-surface-alt text-subtle border border-line',
  ink: 'bg-ink-tint text-ink-on-tint',
};

/**
 * A small status badge.
 *
 * Square-ish corners, not a pill: in this design pills mean "chip you
 * can click". A badge is a statement, not a control.
 */
export const Badge = forwardRef(function Badge(
  { tone = 'neutral', as: Tag = 'span', className, children, ...props },
  ref
) {
  return (
    <Tag
      ref={ref}
      className={cn(
        'inline-flex h-[22px] items-center gap-1 rounded-xs px-2',
        'text-[11px] font-semibold whitespace-nowrap',
        TONES[tone] || TONES.neutral,
        className
      )}
      {...props}
    >
      {children}
    </Tag>
  );
});

/**
 * The badge for a stop's verification status.
 *
 * `detail` carries the distance moved on a corrected stop. It is part of
 * the badge rather than a separate line because a 27 km "correction" and
 * a 200 m one mean completely different things, and the number is the
 * only way to tell them apart at a glance.
 */
export const StatusBadge = forwardRef(function StatusBadge(
  { stop, showDetail = true, as, className, ...props },
  ref
) {
  const status = statusOf(stop);
  const moved = stop?.geo?.movedKm;

  const detail =
    showDetail && stop?.geo?.status === 'corrected' && Number.isFinite(moved)
      ? moved < 1
        ? `${Math.round(moved * 1000)} m`
        : `${moved.toFixed(1)} km`
      : null;

  return (
    /*
     * `as` exists for one caller: the provenance popover, whose trigger
     * IS this badge. A badge is a statement and renders as a <span> by
     * default; when it is also the control that opens the receipt behind
     * the statement, it has to be a real <button> or the keyboard cannot
     * reach it.
     */
    <Badge ref={ref} as={as} tone={status.tone} className={className} {...props}>
      {status.label}
      {detail ? <span className="font-normal opacity-80">· {detail}</span> : null}
    </Badge>
  );
});

/**
 * An interest chip. One of the two things allowed to be a pill.
 *
 * Rendered as a real button with `aria-pressed` rather than a styled
 * div: it is a toggle, and a screen reader needs to hear its state.
 */
export const Chip = forwardRef(function Chip(
  { active = false, className, children, ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={active}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-pill border px-3.5',
        'text-[13px] transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
        active
          ? 'border-ink bg-ink-tint font-semibold text-ink-on-tint'
          : 'border-line-strong bg-surface text-muted hover:border-line-strong hover:text-text',
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
});

export default Badge;
