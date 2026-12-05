/**
 * Plan -> Getting there -> Stay -> Review.
 *
 * A tablist, because that is what it behaves like: four panels, one visible,
 * and arrow keys should move between them. Steps the user cannot reach yet are
 * disabled rather than hidden, so the shape of the journey is visible from the
 * first screen.
 */

import { useRef } from 'react';

export const STEPS = [
  { id: 'plan', label: 'Plan', hint: 'Where and when' },
  { id: 'transport', label: 'Getting there', hint: 'Trains and buses' },
  { id: 'stay', label: 'Stay', hint: 'Hotels and bases' },
  { id: 'review', label: 'Review', hint: 'Costs and bookings' },
];

export default function Stepper({ active, onSelect, enabled }) {
  const refs = useRef([]);

  const reachable = (id) => id === 'plan' || Boolean(enabled);

  function handleKeyDown(event, index) {
    const selectable = STEPS.map((step, i) => (reachable(step.id) ? i : null))
      .filter((i) => i !== null);

    if (!selectable.length) return;

    const position = selectable.indexOf(index);
    let next = null;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      next = selectable[(position + 1) % selectable.length];
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      next = selectable[(position - 1 + selectable.length) % selectable.length];
    } else if (event.key === 'Home') {
      next = selectable[0];
    } else if (event.key === 'End') {
      next = selectable[selectable.length - 1];
    } else {
      return;
    }

    event.preventDefault();
    onSelect(STEPS[next].id);
    refs.current[next]?.focus();
  }

  return (
    <nav className="stepper" aria-label="Trip planning steps">
      <ol role="tablist" className="stepper-list">
        {STEPS.map((step, index) => {
          const isActive = step.id === active;
          const isReachable = reachable(step.id);
          const doneIndex = STEPS.findIndex((s) => s.id === active);
          const isDone = isReachable && index < doneIndex;

          return (
            <li className="stepper-item" key={step.id}>
              <button
                type="button"
                role="tab"
                id={`step-tab-${step.id}`}
                aria-controls={`step-panel-${step.id}`}
                aria-selected={isActive}
                aria-disabled={!isReachable}
                // Only the active tab is in the tab order; arrows do the rest.
                tabIndex={isActive ? 0 : -1}
                ref={(node) => {
                  refs.current[index] = node;
                }}
                className={[
                  'stepper-button',
                  isActive ? 'is-active' : '',
                  isDone ? 'is-done' : '',
                  isReachable ? '' : 'is-locked',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => {
                  if (isReachable) onSelect(step.id);
                }}
                onKeyDown={(event) => handleKeyDown(event, index)}
              >
                <span className="stepper-index" aria-hidden="true">
                  {isDone ? '✓' : index + 1}
                </span>
                <span className="stepper-text">
                  <span className="stepper-label">{step.label}</span>
                  <span className="stepper-hint">{step.hint}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {!enabled ? (
        <p className="stepper-note">Plan a trip first to unlock the other steps.</p>
      ) : null}
    </nav>
  );
}
