/**
 * Drawer — a panel that slides in from the right, over Radix Dialog.
 *
 * Used for the stop detail panel in Phase C. It is a Dialog rather than
 * a positioned div because the behaviour a drawer needs is exactly the
 * behaviour Dialog already implements correctly, and all of it is
 * tedious to get right by hand: focus moves in on open and returns to
 * the trigger on close, focus is trapped while open, Escape closes,
 * everything behind it is hidden from assistive technology, and the page
 * underneath does not scroll.
 *
 * On a phone it becomes a bottom sheet, because a 400px-wide side panel
 * on a 390px screen is just a worse full-screen dialog.
 */

import { forwardRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

import { cn } from '../../lib/cn.js';

export const DrawerRoot = Dialog.Root;
export const DrawerTrigger = Dialog.Trigger;
export const DrawerClose = Dialog.Close;

export const Drawer = forwardRef(function Drawer(
  { title, description, children, footer, className, ...props },
  ref
) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay
        className={cn(
          'fixed inset-0 z-[80] bg-[rgba(14,24,38,0.42)]',
          'data-[state=open]:animate-in data-[state=open]:fade-in-0'
        )}
      />

      <Dialog.Content
        ref={ref}
        className={cn(
          'fixed z-[90] flex flex-col bg-surface shadow-widget',
          // Phone: a bottom sheet, capped so the trip stays visible behind.
          'inset-x-0 bottom-0 max-h-[85vh] rounded-t-md border-t border-line',
          // Desktop: a right-hand panel, full height.
          'sm:inset-y-0 sm:right-0 sm:left-auto sm:max-h-none sm:w-[420px]',
          'sm:rounded-none sm:border-t-0 sm:border-l',
          className
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <Dialog.Title className="truncate text-base font-bold text-text">
              {title}
            </Dialog.Title>
            {description ? (
              <Dialog.Description className="mt-0.5 text-[13px] text-subtle">
                {description}
              </Dialog.Description>
            ) : (
              /*
               * Radix warns when a Dialog has no description. An empty
               * one that is hidden from everyone satisfies the wiring
               * without putting an empty line on screen.
               */
              <Dialog.Description className="sr-only">
                {title}
              </Dialog.Description>
            )}
          </div>

          <Dialog.Close
            className={cn(
              'inline-flex size-9 shrink-0 items-center justify-center rounded-xs',
              'text-subtle transition-colors hover:bg-surface-alt hover:text-text',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink'
            )}
            aria-label="Close"
          >
            <X className="size-4" aria-hidden="true" />
          </Dialog.Close>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer ? (
          <div className="border-t border-line bg-surface-alt px-5 py-3">{footer}</div>
        ) : null}
      </Dialog.Content>
    </Dialog.Portal>
  );
});

export default Drawer;
