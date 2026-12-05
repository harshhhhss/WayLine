/**
 * Loading, empty and error states.
 *
 * Kept together because they are the three halves of the same job: telling the
 * user what is going on when there is nothing to show yet.
 */

import { useEffect, useRef } from 'react';

/* ------------------------------------------------------------------ *
 * Skeletons
 * ------------------------------------------------------------------ */

/**
 * A placeholder shaped like the thing that is coming.
 * `aria-hidden` because a screen reader should hear the live region that
 * accompanies it, not a row of empty boxes.
 */
export function Skeleton({ lines = 3, className = '' }) {
  return (
    <div className={`skeleton ${className}`} aria-hidden="true">
      {Array.from({ length: lines }, (_unused, i) => (
        <div className="skeleton-line" key={i} />
      ))}
    </div>
  );
}

/** Offer-card-shaped skeletons, so the layout does not jump on arrival. */
export function OfferSkeletons({ count = 3, label = 'Searching…' }) {
  return (
    <div className="offer-list">
      <p className="sr-only" role="status" aria-live="polite">
        {label}
      </p>
      {Array.from({ length: count }, (_unused, i) => (
        <div className="offer-card is-skeleton" key={i} aria-hidden="true">
          <div className="skeleton-line skeleton-time" />
          <div className="skeleton-body">
            <div className="skeleton-line" />
            <div className="skeleton-line skeleton-short" />
          </div>
          <div className="skeleton-line skeleton-price" />
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Empty state
 * ------------------------------------------------------------------ */

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty-state" role="status">
      <strong>{title}</strong>
      {children ? <p>{children}</p> : null}
      {action ?? null}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Toasts
 * ------------------------------------------------------------------ */

/**
 * One error toast, dismissible, announced assertively.
 *
 * Auto-dismiss is deliberately *not* implemented for errors: a message that
 * vanishes before it is read is worse than no message.
 */
export function Toast({ message, onDismiss, tone = 'error' }) {
  const closeRef = useRef(null);

  useEffect(() => {
    // Move focus to the dismiss button so a keyboard user can clear it at once.
    if (message && closeRef.current) closeRef.current.focus();
  }, [message]);

  if (!message) return null;

  return (
    <div className={`toast is-${tone}`} role="alert" aria-live="assertive">
      <span className="toast-message">{message}</span>
      <button
        type="button"
        ref={closeRef}
        className="toast-dismiss"
        onClick={onDismiss}
        aria-label="Dismiss this message"
      >
        ✕
      </button>
    </div>
  );
}

/** A stack of toasts, newest last. */
export function ToastStack({ toasts, onDismiss }) {
  if (!toasts?.length) return null;
  return (
    <div className="toast-stack">
      {toasts.map((toast) => (
        <Toast
          key={toast.id}
          message={toast.message}
          tone={toast.tone}
          onDismiss={() => onDismiss(toast.id)}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Provider diagnostics
 * ------------------------------------------------------------------ */

/**
 * Which providers answered and which did not.
 *
 * Collapsed by default - it is diagnostic detail, not something a traveller
 * needs - but present, because "why are there no trains?" deserves an answer.
 */
export function ProviderStatus({ providers }) {
  const failed = (providers ?? []).filter((p) => p.status !== 'ok');
  if (!failed.length) return null;

  return (
    <details className="provider-status">
      <summary>
        {failed.length} data source{failed.length === 1 ? '' : 's'} did not
        respond
      </summary>
      <ul>
        {failed.map((provider, i) => (
          <li key={`${provider.name}-${provider.mode ?? ''}-${i}`}>
            <code>{provider.name}</code>
            {provider.mode ? ` (${provider.mode})` : ''} — {provider.status}
            {provider.error ? `: ${provider.error}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}
