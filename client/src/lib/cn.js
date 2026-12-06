/**
 * Class name joining, the shadcn way.
 *
 * `clsx` flattens conditionals into a string; `tailwind-merge` then resolves
 * conflicts within that string by Tailwind's own grouping rules, keeping the
 * last of each group. That second step is what makes a component's classes
 * overridable from outside:
 *
 *   cn('px-4 py-2', 'px-6')        -> 'py-2 px-6'
 *   clsx('px-4 py-2', 'px-6')      -> 'px-4 py-2 px-6'   (px-4 may win)
 *
 * Without the merge, whether a caller's `px-6` beat the component's `px-4`
 * would come down to the order the two rules happened to land in the
 * stylesheet, which is not something a caller can reason about.
 */

import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export default cn;
