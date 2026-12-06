/**
 * Segmented control and chip row, both over Radix ToggleGroup.
 *
 * `Segmented` is single-select (budget, pace); `ChipGroup` is multi-select
 * (interests). They are in one file because they are the same primitive with
 * `type` flipped, and keeping them together makes it obvious that the only
 * real difference is whether `value` is a string or an array.
 *
 * TWO THINGS THE OLD HAND-ROLLED VERSION GOT WRONG, both fixed here:
 *
 * "High" used to clip, and Pace used to overflow its card. Cause: fixed
 * column ratios on a control whose labels vary in width. Fix: `flex-1
 * basis-0` with `min-w-0`, so the segments share the space and the text
 * decides how much each needs rather than the grid deciding for it.
 *
 * Radix will NOT let a single-select group be emptied by clicking the active
 * item, which is right for these - there is no such thing as "no pace" - but
 * it means `onValueChange` fires with '' on deselect. Hence the guard in
 * `Segmented`: an empty value is dropped rather than written to state.
 */

import { forwardRef } from 'react';
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';

import { cn } from '../../lib/cn.js';

const ITEM = [
  'inline-flex items-center justify-center gap-1.5',
  'text-sm font-medium whitespace-nowrap',
  'transition-colors duration-150',
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary',
  '[&_svg]:size-4 [&_svg]:shrink-0',
];

/* ------------------------------------------------------------------ *
 * Segmented: one of n
 * ------------------------------------------------------------------ */

export const Segmented = forwardRef(function Segmented(
  { options, value, onChange, label, className, ...props },
  ref
) {
  return (
    <ToggleGroupPrimitive.Root
      ref={ref}
      type="single"
      value={value}
      onValueChange={(next) => {
        // See the note above: Radix reports a deselect as ''.
        if (next) onChange(next);
      }}
      aria-label={label}
      className={cn(
        'flex w-full max-w-full rounded-md border border-line bg-sunken p-0.5',
        className
      )}
      {...props}
    >
      {options.map((option) => (
        <ToggleGroupPrimitive.Item
          key={option.value}
          value={option.value}
          className={cn(
            ITEM,
            // The fix for the clipped label: equal shares, but each segment
            // may shrink below its content width rather than pushing the
            // control wider than its container.
            'min-w-0 flex-1 basis-0 flex-col rounded-[5px] px-2 py-1.5',
            'text-muted hover:text-fg',
            'data-[state=on]:bg-surface data-[state=on]:text-fg',
            'data-[state=on]:shadow-card'
          )}
        >
          <span className="truncate">{option.label}</span>
          {option.hint ? (
            <span className="text-[11px] font-normal text-subtle">
              {option.hint}
            </span>
          ) : null}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  );
});

/* ------------------------------------------------------------------ *
 * ChipGroup: any of n
 * ------------------------------------------------------------------ */

export const ChipGroup = forwardRef(function ChipGroup(
  { options, value, onChange, label, className, ...props },
  ref
) {
  return (
    <ToggleGroupPrimitive.Root
      ref={ref}
      type="multiple"
      value={value}
      onValueChange={onChange}
      aria-label={label}
      className={cn('flex flex-wrap gap-2', className)}
      {...props}
    >
      {options.map((option) => (
        <ToggleGroupPrimitive.Item
          key={option.value}
          value={option.value}
          className={cn(
            ITEM,
            'h-8 rounded-full border border-line bg-surface px-3',
            'text-muted hover:border-line-strong hover:text-fg',
            // Soft fill rather than full saturation: a row of eight
            // saturated chips would compete with the submit button.
            'data-[state=on]:border-primary data-[state=on]:bg-primary-soft',
            'data-[state=on]:text-primary-soft-fg'
          )}
        >
          {option.icon ? <option.icon aria-hidden="true" /> : null}
          {option.label || option.value}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  );
});

export default Segmented;
