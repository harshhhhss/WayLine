/**
 * Wayline UI primitives.
 *
 * Deliberately small and unopinionated: each one is a thin, accessible
 * wrapper over a real HTML element, styled by `ui-kit.css` through the
 * design tokens. No CSS-in-JS, no component framework.
 *
 * Accessibility is the reason these exist at all rather than ad-hoc markup:
 * every interactive primitive here gets the right element, the right ARIA
 * and a visible focus ring without the caller having to remember.
 *
 * Skeleton, EmptyState, Toast and the bottom-sheet Drawer already existed
 * and are re-exported from here so there is one import site.
 */

import { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Check, Loader2, X } from 'lucide-react';

export {
  Skeleton,
  OfferSkeletons,
  EmptyState,
  Toast,
  ToastStack,
  ProviderStatus,
} from '../Feedback.jsx';
export { default as Drawer, FilterShell } from '../BottomSheet.jsx';

/* ------------------------------------------------------------------ *
 * Button
 * ------------------------------------------------------------------ */

const VARIANTS = {
  primary: 'wui-btn--primary',
  secondary: 'wui-btn--secondary',
  ghost: 'wui-btn--ghost',
  danger: 'wui-btn--danger',
};

const SIZES = { sm: 'wui-btn--sm', md: '', lg: 'wui-btn--lg' };

/**
 * `as="a"` renders an anchor, because a link that navigates must be a
 * link - a button with an onClick is not keyboard- or screen-reader
 * equivalent, and cannot be opened in a new tab.
 */
export const Button = forwardRef(function Button(
  {
    children,
    variant = 'primary',
    size = 'md',
    icon: Icon,
    iconAfter: IconAfter,
    loading = false,
    fullWidth = false,
    className = '',
    as: Tag = 'button',
    ...rest
  },
  ref
) {
  const classes = [
    'wui-btn',
    VARIANTS[variant] ?? VARIANTS.primary,
    SIZES[size] ?? '',
    fullWidth ? 'wui-btn--block' : '',
    loading ? 'is-loading' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const isButton = Tag === 'button';

  return (
    <Tag
      ref={ref}
      className={classes}
      {...(isButton ? { type: rest.type ?? 'button' } : {})}
      {...(loading ? { 'aria-busy': 'true' } : {})}
      {...rest}
    >
      {loading ? (
        <Loader2 size={16} className="wui-spin" aria-hidden="true" />
      ) : Icon ? (
        <Icon size={16} aria-hidden="true" />
      ) : null}
      {children ? <span className="wui-btn-label">{children}</span> : null}
      {IconAfter && !loading ? <IconAfter size={16} aria-hidden="true" /> : null}
    </Tag>
  );
});

/**
 * An icon-only control. `label` is required and becomes the accessible
 * name - an icon button without one is invisible to a screen reader.
 */
export const IconButton = forwardRef(function IconButton(
  { icon: Icon, label, variant = 'ghost', size = 18, className = '', ...rest },
  ref
) {
  if (!label) {
    // Loud in development rather than silently inaccessible.
    throw new Error('IconButton requires a `label` for its accessible name');
  }

  return (
    <button
      ref={ref}
      type={rest.type ?? 'button'}
      className={['wui-iconbtn', `wui-iconbtn--${variant}`, className]
        .filter(Boolean)
        .join(' ')}
      aria-label={label}
      title={label}
      {...rest}
    >
      <Icon size={size} aria-hidden="true" />
    </button>
  );
});

/* ------------------------------------------------------------------ *
 * Input and Select
 * ------------------------------------------------------------------ */

/** A labelled text field. The label is always rendered, never a placeholder. */
export const Input = forwardRef(function Input(
  {
    label,
    hint,
    error,
    icon: Icon,
    id: providedId,
    className = '',
    srOnlyLabel = false,
    ...rest
  },
  ref
) {
  const autoId = useId();
  const id = providedId ?? `wui-input-${autoId}`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;

  return (
    <div className={['wui-field', className].filter(Boolean).join(' ')}>
      <label className={srOnlyLabel ? 'sr-only' : 'wui-label'} htmlFor={id}>
        {label}
      </label>

      <div className={`wui-control${Icon ? ' has-icon' : ''}`}>
        {Icon ? <Icon size={16} className="wui-control-icon" aria-hidden="true" /> : null}
        <input
          ref={ref}
          id={id}
          className="wui-input"
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
          {...rest}
        />
      </div>

      {error ? (
        <p className="wui-error" id={errorId} role="alert">
          <AlertTriangle size={13} aria-hidden="true" /> {error}
        </p>
      ) : hint ? (
        <p className="wui-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export const Select = forwardRef(function Select(
  { label, hint, children, id: providedId, className = '', srOnlyLabel = false, ...rest },
  ref
) {
  const autoId = useId();
  const id = providedId ?? `wui-select-${autoId}`;
  const hintId = hint ? `${id}-hint` : undefined;

  return (
    <div className={['wui-field', className].filter(Boolean).join(' ')}>
      <label className={srOnlyLabel ? 'sr-only' : 'wui-label'} htmlFor={id}>
        {label}
      </label>
      <select
        ref={ref}
        id={id}
        className="wui-select"
        aria-describedby={hintId}
        {...rest}
      >
        {children}
      </select>
      {hint ? (
        <p className="wui-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
});

/* ------------------------------------------------------------------ *
 * SegmentedControl
 * ------------------------------------------------------------------ */

/**
 * A single-choice control. Implemented as a radiogroup rather than a row
 * of buttons, so arrow keys move between options and a screen reader
 * announces "2 of 3" - which a set of toggle buttons does not.
 */
export function SegmentedControl({ label, value, onChange, options, name, className = '' }) {
  const autoId = useId();
  const groupName = name ?? `wui-seg-${autoId}`;

  return (
    <div
      className={['wui-segmented', className].filter(Boolean).join(' ')}
      role="radiogroup"
      aria-label={label}
    >
      {options.map((option) => {
        const id = `${groupName}-${option.value}`;
        const active = option.value === value;
        return (
          <span className={active ? 'wui-seg is-active' : 'wui-seg'} key={option.value}>
            <input
              type="radio"
              id={id}
              name={groupName}
              value={option.value}
              checked={active}
              onChange={() => onChange(option.value)}
            />
            <label htmlFor={id}>
              <span className="wui-seg-label">{option.label}</span>
              {option.hint ? <small>{option.hint}</small> : null}
            </label>
          </span>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Chip
 * ------------------------------------------------------------------ */

/**
 * A toggleable filter chip. `aria-pressed` carries the state; the tick is
 * decorative, so the control is not relying on colour alone.
 */
export function Chip({ children, icon: Icon, active = false, onClick, className = '', ...rest }) {
  return (
    <button
      type="button"
      className={['wui-chip', active ? 'is-active' : '', className].filter(Boolean).join(' ')}
      aria-pressed={active}
      onClick={onClick}
      {...rest}
    >
      {active ? (
        <Check size={14} aria-hidden="true" />
      ) : Icon ? (
        <Icon size={14} aria-hidden="true" />
      ) : null}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * Card, Badge
 * ------------------------------------------------------------------ */

export function Card({ children, as: Tag = 'div', padded = true, className = '', ...rest }) {
  return (
    <Tag
      className={['wui-card', padded ? '' : 'wui-card--flush', className]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {children}
    </Tag>
  );
}

const BADGE_TONES = ['neutral', 'success', 'warn', 'danger', 'info', 'accent'];

export function Badge({ children, tone = 'neutral', icon: Icon, className = '', ...rest }) {
  const safeTone = BADGE_TONES.includes(tone) ? tone : 'neutral';
  return (
    <span
      className={['wui-badge', `wui-badge--${safeTone}`, className].filter(Boolean).join(' ')}
      {...rest}
    >
      {Icon ? <Icon size={12} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ *
 * Tabs
 * ------------------------------------------------------------------ */

/**
 * A real tablist: arrow keys move, Home/End jump, and only the active tab
 * is in the tab order. `panelId` lets the caller own the panel markup.
 */
export function Tabs({ label, value, onChange, tabs, className = '' }) {
  const refs = useRef([]);

  function onKeyDown(event, index) {
    const last = tabs.length - 1;
    let next = null;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = index === last ? 0 : index + 1;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = index === 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;

    event.preventDefault();
    onChange(tabs[next].value);
    refs.current[next]?.focus();
  }

  return (
    <div className={['wui-tabs', className].filter(Boolean).join(' ')} role="tablist" aria-label={label}>
      {tabs.map((tab, index) => {
        const active = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            id={`wui-tab-${tab.value}`}
            aria-selected={active}
            aria-controls={tab.panelId}
            tabIndex={active ? 0 : -1}
            ref={(node) => {
              refs.current[index] = node;
            }}
            className={active ? 'wui-tab is-active' : 'wui-tab'}
            onClick={() => onChange(tab.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.icon ? <tab.icon size={15} aria-hidden="true" /> : null}
            {tab.label}
            {tab.count !== undefined ? <span className="wui-tab-count">{tab.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Tooltip
 * ------------------------------------------------------------------ */

/**
 * A hover/focus tooltip that is also reachable by keyboard and dismissible
 * with Escape, per WCAG 1.4.13. Content is in the DOM and linked by
 * `aria-describedby` rather than being a `title` attribute, which screen
 * readers treat inconsistently and touch users never see.
 */
export function Tooltip({ children, content, placement = 'top' }) {
  const [open, setOpen] = useState(false);
  const id = `wui-tip-${useId()}`;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <span
      className="wui-tooltip-wrap"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <span aria-describedby={open ? id : undefined}>{children}</span>
      {open ? (
        <span role="tooltip" id={id} className={`wui-tooltip wui-tooltip--${placement}`}>
          {content}
        </span>
      ) : null}
    </span>
  );
}

/* ------------------------------------------------------------------ *
 * Modal
 * ------------------------------------------------------------------ */

/**
 * A focus-trapped dialog. Escape closes, the backdrop closes, focus
 * returns to whatever opened it, and the page behind does not scroll.
 */
export function Modal({ open, title, onClose, children, footer, size = 'md' }) {
  const panelRef = useRef(null);
  const previous = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    previous.current = document.activeElement;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    const focusables = () =>
      Array.from(
        panelRef.current?.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((node) => !node.disabled && node.offsetParent !== null);

    focusables()[0]?.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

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

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      if (previous.current instanceof HTMLElement) previous.current.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="wui-modal-backdrop" onClick={onClose}>
      <div
        className={`wui-modal wui-modal--${size}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={panelRef}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="wui-modal-head">
          <h2>{title}</h2>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </header>
        <div className="wui-modal-body">{children}</div>
        {footer ? <footer className="wui-modal-foot">{footer}</footer> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * ErrorState
 * ------------------------------------------------------------------ */

/**
 * A failure the user can act on. Always says what went wrong and offers a
 * way forward - a dead end with a red icon is not an error state.
 */
export function ErrorState({ title, children, onRetry, retryLabel = 'Try again', action }) {
  return (
    <div className="wui-errorstate" role="alert">
      <AlertTriangle size={22} className="wui-errorstate-icon" aria-hidden="true" />
      <div className="wui-errorstate-body">
        <strong>{title}</strong>
        {children ? <p>{children}</p> : null}
        <div className="wui-errorstate-actions">
          {onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : null}
          {action ?? null}
        </div>
      </div>
    </div>
  );
}
