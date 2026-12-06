/**
 * Card, and the pieces that go inside one.
 *
 * The fixed internal order - media, then title, then one line of structured
 * metadata, then prose, then at most one action - is the thing that makes a
 * grid of these scannable. Scanning is comparison, and comparison needs the
 * same field in the same place on every card, so a card that reorders its
 * parts costs the whole grid its legibility.
 */

import { forwardRef } from 'react';

import { cn } from '../../lib/cn.js';

export const Card = forwardRef(function Card({ className, ...props }, ref) {
  return (
    <div
      ref={ref}
      className={cn(
        'rounded-xl border border-line bg-surface shadow-card',
        className
      )}
      {...props}
    />
  );
});

export const CardBody = forwardRef(function CardBody({ className, ...props }, ref) {
  return <div ref={ref} className={cn('p-4', className)} {...props} />;
});

export const CardTitle = forwardRef(function CardTitle(
  { className, as: Component = 'h3', ...props },
  ref
) {
  return (
    <Component
      ref={ref}
      className={cn('font-display text-base font-semibold text-fg', className)}
      {...props}
    />
  );
});

/** The one line of structured metadata. Separated by middots by convention. */
export const CardMeta = forwardRef(function CardMeta({ className, ...props }, ref) {
  return (
    <p
      ref={ref}
      className={cn('mt-1 text-[13px] text-muted tabular', className)}
      {...props}
    />
  );
});

export const CardText = forwardRef(function CardText({ className, ...props }, ref) {
  return (
    <p ref={ref} className={cn('mt-2 text-sm text-muted', className)} {...props} />
  );
});

export default Card;
