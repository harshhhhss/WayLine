/**
 * Tabs, over Radix.
 *
 * Used for the search bar's intent row - Trip planner / Stay / Getting there.
 * These switch which fields the bar shows; they do not navigate. Radix is here
 * for the keyboard and ARIA behaviour (arrow keys move between tabs, the
 * panel is associated with its tab, only the active tab is in the tab order),
 * all of which is tedious and easy to get subtly wrong by hand.
 *
 * Visually these are the "underline" kind rather than boxes, because they sit
 * directly on top of the search card and a second box outline there would
 * read as two nested panels.
 */

import { forwardRef } from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';

import { cn } from '../../lib/cn.js';

export const Tabs = TabsPrimitive.Root;

export const TabsList = forwardRef(function TabsList({ className, ...props }, ref) {
  return (
    <TabsPrimitive.List
      ref={ref}
      className={cn('flex items-end gap-1', className)}
      {...props}
    />
  );
});

export const TabsTrigger = forwardRef(function TabsTrigger(
  { className, ...props },
  ref
) {
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        'inline-flex items-center gap-2 rounded-t-md px-4 py-2.5',
        'text-sm font-medium whitespace-nowrap',
        'transition-colors duration-150',
        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary',
        '[&_svg]:size-4 [&_svg]:shrink-0',
        // Inactive tabs sit on the photograph, so they are white-on-scrim.
        'text-white/80 hover:bg-white/15 hover:text-white',
        // The active one becomes the top edge of the card below it: same
        // surface colour, no bottom radius, so the two read as one object.
        'data-[state=active]:bg-surface data-[state=active]:text-fg',
        'data-[state=active]:shadow-[0_-1px_0_rgba(13,17,23,0.04)]',
        className
      )}
      {...props}
    />
  );
});

export const TabsContent = forwardRef(function TabsContent(
  { className, ...props },
  ref
) {
  return (
    <TabsPrimitive.Content
      ref={ref}
      className={cn(
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        className
      )}
      {...props}
    />
  );
});

export default Tabs;
