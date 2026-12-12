/**
 * The search row's fields, and the card primitives around them.
 *
 * THE SEARCH ROW IS ONE BORDERED BOX, NOT FIVE INPUTS.
 *
 * That is the single most characteristic thing about the design, and
 * copying it from a screenshot usually goes wrong. In the canvas the row
 * is one 1px box divided by 1px rules, each cell showing a small grey
 * caps label above a LARGE 26px value and a quiet hint beneath. It reads
 * as a summary you can edit, not as a form you must fill - which is why
 * Indian booking portals all converge on it.
 *
 * So `Field` renders that cell. It is a button, because tapping anywhere
 * in the cell should open its editor, and the value is display text
 * rather than an `<input>` until that editor opens. The destination is
 * the exception: it is typed directly, so it takes a real input.
 */

import { forwardRef } from 'react';

import { cn } from '../../lib/cn.js';

/*
 * Card, CardHeading and CardSub live in ./card.jsx - one Card in the
 * codebase, not two with the same name in different files.
 */

/* ------------------------------------------------------------------ *
 * The search row
 * ------------------------------------------------------------------ */

/**
 * The container: one border, cells divided by rules.
 *
 * Divider lines are drawn as the cells' own left borders rather than as
 * separate elements, so they cannot drift out of alignment when a cell
 * wraps. On a narrow screen the grid collapses to one column and the
 * dividers become horizontal - handled in `Field`, not here.
 */
export const FieldRow = forwardRef(function FieldRow(
  { className, children, ...props },
  ref
) {
  return (
    <div
      ref={ref}
      className={cn(
        'grid rounded-md border border-line-strong bg-surface',
        'grid-cols-1 md:grid-cols-[1.5fr_1.2fr_1fr_0.8fr_1.3fr]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
});

/**
 * One cell of the search row.
 *
 * @param {string}  label  the small caps label
 * @param {node}    value  the large value line
 * @param {node}    hint   the quiet line beneath
 * @param {boolean} invalid shows the message in `hint` as an error
 */
export const Field = forwardRef(function Field(
  { label, value, hint, invalid = false, className, as: Tag = 'button', ...props },
  ref
) {
  const interactive = Tag === 'button';

  return (
    <Tag
      ref={ref}
      {...(interactive ? { type: 'button' } : {})}
      aria-invalid={invalid || undefined}
      className={cn(
        'min-w-0 px-[18px] py-3.5 text-left',
        // Dividers: horizontal when stacked, vertical once side by side.
        'border-t border-line-strong first:border-t-0',
        'md:border-t-0 md:border-l md:first:border-l-0',
        interactive &&
          'transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink',
        invalid && 'bg-estimate-bg/40',
        className
      )}
      {...props}
    >
      <span className="block text-[12px] font-semibold tracking-wide text-subtle uppercase">
        {label}
      </span>

      {/* 26px/700 is the canvas value. It is what makes the row read as a
          summary rather than as a form. */}
      <span className="mt-1 block truncate text-[26px] leading-tight font-bold tracking-[-0.01em] text-text">
        {value}
      </span>

      {hint ? (
        <span
          className={cn(
            'mt-0.5 block truncate text-[12px]',
            invalid ? 'font-medium text-estimate-text' : 'text-subtle'
          )}
        >
          {hint}
        </span>
      ) : null}
    </Tag>
  );
});

/**
 * A plain labelled input, for forms that are not the search row -
 * sign-in, the demo request, the org admin.
 */
export const TextField = forwardRef(function TextField(
  { label, hint, invalid, id, className, ...props },
  ref
) {
  return (
    <div className={cn('min-w-0', className)}>
      {label ? (
        <label
          htmlFor={id}
          className="mb-1 block text-[12px] font-semibold tracking-wide text-subtle uppercase"
        >
          {label}
        </label>
      ) : null}

      <input
        ref={ref}
        id={id}
        aria-invalid={invalid || undefined}
        aria-describedby={hint && id ? `${id}-hint` : undefined}
        className={cn(
          'h-10 w-full rounded-xs border bg-surface px-3 text-sm text-text',
          'placeholder:text-faint',
          'focus-visible:border-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-ink',
          invalid ? 'border-estimate' : 'border-line-strong'
        )}
        {...props}
      />

      {hint ? (
        <p
          id={id ? `${id}-hint` : undefined}
          className={cn(
            'mt-1 text-[12px]',
            invalid ? 'text-estimate-text' : 'text-subtle'
          )}
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export default Field;
