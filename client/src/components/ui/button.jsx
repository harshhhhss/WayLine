/**
 * Button.
 *
 * ONE PRIMARY ACTION PER VIEWPORT is the rule this component exists to make
 * easy to follow: `primary` is the only filled, saturated variant, and
 * everything else is an outline, a ghost or a link. If two primaries end up on
 * screen together that is a design bug, not a styling choice.
 *
 * `asChild` renders the caller's element - an `<a>`, usually - with the
 * button's classes, via Radix's Slot. That matters for the deep links out to
 * booking providers: they are navigations and must be real anchors so that
 * middle-click, ctrl-click and "copy link" all work, even though they look
 * like buttons.
 */

import { forwardRef } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';

import { cn } from '../../lib/cn.js';

const button = cva(
  /*
   * Shared base. `select-none` and the disabled rules are here rather than per
   * variant because a disabled ghost button should feel as dead as a disabled
   * primary one.
   */
  [
    'inline-flex items-center justify-center gap-2 whitespace-nowrap',
    'font-medium leading-none select-none',
    'transition-colors duration-150',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
    'disabled:pointer-events-none disabled:opacity-50',
    // Icons passed as children should never be stretched by the flex row.
    '[&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        primary: 'bg-primary text-on-primary hover:bg-primary-strong',
        outline:
          'border border-line bg-surface text-fg hover:bg-sunken hover:border-line-strong',
        ghost: 'text-fg hover:bg-sunken',
        // On a photograph. Terracotta is permitted here and only here; see
        // the note in tokens.css about why it may never carry meaning.
        onPhoto:
          'bg-white/95 text-slate-900 backdrop-blur-sm hover:bg-white shadow-card',
        link: 'text-primary underline underline-offset-4 hover:text-primary-strong',
      },
      size: {
        sm: 'h-8 rounded-md px-3 text-[13px] [&_svg]:size-4',
        md: 'h-10 rounded-md px-4 text-sm [&_svg]:size-4',
        lg: 'h-12 rounded-lg px-6 text-base [&_svg]:size-5',
        icon: 'size-10 rounded-md [&_svg]:size-5',
      },
      fullWidth: {
        true: 'w-full',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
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
       * A <button> inside a <form> submits unless told otherwise, which has
       * surprised enough people that defaulting it is worth the line. Only
       * applied to real buttons: putting `type` on an anchor is meaningless.
       */
      type={asChild ? undefined : type || 'button'}
      className={cn(button({ variant, size, fullWidth }), className)}
      {...props}
    />
  );
});

export { Button, button };
export default Button;
