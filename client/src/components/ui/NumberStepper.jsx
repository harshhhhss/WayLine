/**
 * A minus / value / plus counter.
 *
 * Replaces a bare `<input type="number">` for small bounded counts: the
 * native spinners are tiny, invisible on touch, and let someone type "99"
 * into a field capped at 12.
 *
 * The value stays a real focusable element with `role="spinbutton"` and the
 * aria-value* trio, so a screen reader reads "Travellers, 2" and arrow keys
 * work the way they do on a native number input. Both buttons are 44px, the
 * minimum comfortable tap target.
 *
 * Named NumberStepper rather than Stepper to avoid colliding with the
 * flow stepper (Plan → Getting there → Stay → Review).
 */

import { useId } from 'react';
import { Minus, Plus } from 'lucide-react';

export default function NumberStepper({
  label,
  value,
  onChange,
  min = 1,
  max = 12,
  hint,
  icon: Icon,
}) {
  const id = `nstep-${useId()}`;
  const current = Number(value) || min;

  const clamp = (n) => Math.min(max, Math.max(min, n));
  const set = (n) => onChange(clamp(n));

  function onKeyDown(event) {
    const steps = {
      ArrowUp: 1,
      ArrowRight: 1,
      ArrowDown: -1,
      ArrowLeft: -1,
      PageUp: 2,
      PageDown: -2,
    };

    if (steps[event.key] !== undefined) {
      event.preventDefault();
      set(current + steps[event.key]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      set(min);
    } else if (event.key === 'End') {
      event.preventDefault();
      set(max);
    }
  }

  return (
    <div className="nstep-field">
      <span className="wui-label" id={`${id}-label`}>
        {label}
      </span>

      <div className="nstep">
        <button
          type="button"
          className="nstep-btn"
          onClick={() => set(current - 1)}
          disabled={current <= min}
          aria-label={`Decrease ${label.toLowerCase()}`}
        >
          <Minus size={16} aria-hidden="true" />
        </button>

        <span
          className="nstep-value"
          id={id}
          role="spinbutton"
          tabIndex={0}
          aria-labelledby={`${id}-label`}
          aria-valuenow={current}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuetext={`${current} ${label.toLowerCase()}`}
          onKeyDown={onKeyDown}
        >
          {Icon ? <Icon size={15} aria-hidden="true" /> : null}
          {current}
        </span>

        <button
          type="button"
          className="nstep-btn"
          onClick={() => set(current + 1)}
          disabled={current >= max}
          aria-label={`Increase ${label.toLowerCase()}`}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>

      {hint ? <p className="wui-hint">{hint}</p> : null}
    </div>
  );
}
