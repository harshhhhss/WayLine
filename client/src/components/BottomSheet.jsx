/**
 * Filters in a bottom sheet on small screens, inline on large ones.
 *
 * On a phone a filter panel that pushes the results off-screen is useless, so
 * below the breakpoint the same children are rendered into a modal sheet. The
 * sheet is a real dialog: focus is trapped, Escape closes it, and the page
 * behind it does not scroll.
 */

import { useEffect, useRef } from 'react';

export default function BottomSheet({ open, title, onClose, children }) {
  const sheetRef = useRef(null);
  const previouslyFocused = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    previouslyFocused.current = document.activeElement;

    // Stop the page behind the sheet from scrolling under it.
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    const sheet = sheetRef.current;
    const focusables = () =>
      Array.from(
        sheet?.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((node) => !node.disabled && node.offsetParent !== null);

    focusables()[0]?.focus();

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      // Trap focus inside the sheet.
      const nodes = focusables();
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = overflow;
      // Return focus to whatever opened the sheet.
      if (previouslyFocused.current instanceof HTMLElement) {
        previouslyFocused.current.focus();
      }
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={sheetRef}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sheet-head">
          <h3>{title}</h3>
          <button
            type="button"
            className="sheet-close"
            onClick={onClose}
            aria-label="Close filters"
          >
            ✕
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        <div className="sheet-foot">
          <button type="button" className="btn-primary" onClick={onClose}>
            Show results
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Wraps a filter panel: inline on desktop, behind a button on mobile.
 * Rendering the children twice would duplicate ids, so only one is mounted -
 * CSS alone cannot do this correctly.
 */
export function FilterShell({ title, open, onOpen, onClose, isMobile, children }) {
  if (isMobile) {
    return (
      <>
        <button type="button" className="btn-secondary filter-trigger" onClick={onOpen}>
          <span aria-hidden="true">⚙ </span>
          {title}
        </button>
        <BottomSheet open={open} title={title} onClose={onClose}>
          {children}
        </BottomSheet>
      </>
    );
  }

  return <div className="filter-panel">{children}</div>;
}
