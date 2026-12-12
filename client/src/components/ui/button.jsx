/**
 * Button.
 *
 * Shapes taken from the design canvas, which is a dense booking portal
 * rather than a SaaS landing page. Two consequences worth stating,
 * because both look like mistakes if you do not know the source:
 *
 * 1. CORNERS ARE 4px, NOT ROUNDED. The only pill in the entire design is
 *    the primary call to action ("PLAN TRIP") and the interest chips.
 *    That is why `cta` is a separate variant rather than `primary` with
 *    a radius prop - a pill anywhere else is a bug, and making it
 *    awkward to produce is the point.
 *
 * 2. THE CTA IS SET IN 800 WITH LETTER-SPACING. Indian travel portals
 *    shout their primary action; it is the convention the design is
 *    modelled on, and it is what makes the page read as a booking tool.
 *
 * `asChild` renders the caller's element - an `<a>`, usually - with the
 * button's classes, via Radix's Slot. That matters for the partner deep
 * links: they are navigations and must be real anchors so middle-click,
 * ctrl-click and "copy link" all work, even though they look like
 * buttons.
 */

import { forwardRef } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';

import { cn } from '../../lib/cn.js';

const button = cva(
  [
    'inline-flex items-center justify-center gap-2 whitespace-nowrap',
    'font-medium leading-none select-none',
    'transition-colors duration-150',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
    'disabled:pointer-events-none disabled:opacity-50',
    '[&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        /** The one pill. Hero search, and nothing else. */
        cta: [
          'rounded-pill bg-ink text-on-ink',
          'font-extrabold tracking-[0.04em]',
          'hover:bg-ink-dark',
        ],
        primary: 'rounded-xs bg-ink text-on-ink font-semibold hover:bg-ink-dark',
        /** The canvas's "Log in or sign up": outlined, never filled. */
        outline: [
          'rounded-xs border border-ink bg-surface text-ink font-semibold',
          'hover:bg-ink-tint',
        ],
        /** A quiet bordered action: Share, Print, Add to calendar. */
        secondary: [
          'rounded-xs border border-line bg-surface text-text',
          'hover:border-line-strong hover:bg-surface-alt',
        ],
        ghost: 'rounded-xs text-muted hover:bg-surface-alt hover:text-text',
        link: 'text-ink underline-offset-2 hover:underline',
      },
      size: {
        sm: 'h-8 px-3 text-[13px] [&_svg]:size-4',
        md: 'h-10 px-4 text-sm [&_svg]:size-4',
        lg: 'h-12 px-6 text-base [&_svg]:size-5',
        /** The hero CTA: 260x50, per the canvas. */
        cta: 'h-[50px] px-8 text-[18px] [&_svg]:size-5',
        icon: 'size-10 [&_svg]:size-5',
      },
      fullWidth: { true: 'w-full' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  }
);

const Button = forwardRef(function Button(
  { className, variant, size, fullWidth, asChild = false, type, ...props },
  ref
) {
  const Component = asChild ? Slot : 'button';

  return (
    <Component
      ref={ref}
      /*
       * A <button> inside a <form> submits unless told otherwise, which
       * has surprised enough people that defaulting it is worth the line.
       * Only applied to real buttons: `type` on an anchor is meaningless.
       */
      type={asChild ? undefined : type || 'button'}
      className={cn(button({ variant, size, fullWidth }), className)}
      {...props}
    />
  );
});

/**
 * A link that leaves Wayline for a partner site.
 *
 * Exists as its own component because three things must be true of every
 * one of them and must not depend on anyone remembering:
 *
 *   - `rel="noopener noreferrer"`, so the opened page cannot reach back
 *     through `window.opener`;
 *   - a visible "Opens partner site" affordance, because the user is
 *     about to leave and the design says to tell them;
 *   - no price. Wayline has no licensed fare data, so a number here
 *     would be invented.
 */
export const PartnerLink = forwardRef(function PartnerLink(
  { href, children, className, note = 'Opens partner site', ...props },
  ref
) {
  return (
    <a
      ref={ref}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'group inline-flex items-center gap-2 rounded-xs border border-line',
        'bg-surface px-3 py-2 text-sm text-text transition-colors',
        'hover:border-ink hover:bg-ink-tint',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
        className
      )}
      {...props}
    >
      {children}
      <span className="ml-auto text-[11px] text-subtle">{note}</span>
    </a>
  );
});

export { Button, button };
export default Button;
