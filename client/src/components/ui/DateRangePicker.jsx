/**
 * A date range in one field.
 *
 * Replaces two native date inputs, which had three problems: they showed
 * "dd-mm-yyyy" placeholders that read as broken, they let the end date fall
 * before the start, and the day count had to be inferred by the user.
 *
 * One trigger shows the whole answer - "12 Dec to 15 Dec · 4 days" - and the
 * popover is a month grid where the range is visible as shading rather than
 * as two numbers you have to compare.
 *
 * KEYBOARD
 * Arrow keys move a day at a time, Up/Down a week, PageUp/PageDown a month,
 * Home/End to the ends of the week. Enter or Space picks. Escape closes and
 * returns focus to the trigger. The focused day is a real roving tabindex so
 * screen readers announce it, and the grid is a `role="grid"` of
 * `role="gridcell"` buttons, which is what AT expect of a calendar.
 *
 * All arithmetic goes through Date.UTC so a day never shifts by timezone -
 * the same reason the rest of Wayline uses naive date strings.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
/** Monday-first, which is what most of the world reads. */
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const MAX_RANGE_DAYS = 10;

/* ------------------------------------------------------------------ *
 * Date helpers - all UTC, all on "YYYY-MM-DD" strings
 * ------------------------------------------------------------------ */

const pad = (n) => String(n).padStart(2, '0');

function toISO(y, m, d) {
  return `${y}-${pad(m + 1)}-${pad(d)}`;
}

function parseISO(iso) {
  if (typeof iso !== 'string') return null;
  const m = iso.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) };
}

function utc(iso) {
  const p = parseISO(iso);
  return p ? Date.UTC(p.y, p.m, p.d) : NaN;
}

function shiftDays(iso, days) {
  const base = utc(iso);
  if (Number.isNaN(base)) return iso;
  const next = new Date(base + days * 86400000);
  return toISO(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate());
}

function daysBetween(a, b) {
  const x = utc(a);
  const y = utc(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return null;
  return Math.round((y - x) / 86400000);
}

function todayISO() {
  const now = new Date();
  return toISO(now.getFullYear(), now.getMonth(), now.getDate());
}

/** "2026-12-12" -> "12 Dec" */
function short(iso) {
  const p = parseISO(iso);
  return p ? `${p.d} ${MONTHS_SHORT[p.m]}` : '';
}

/** Zero-indexed Monday-first weekday of the 1st of a month. */
function firstWeekdayOffset(year, month) {
  const jsDay = new Date(Date.UTC(year, month, 1)).getUTCDay(); // 0 = Sunday
  return (jsDay + 6) % 7;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** The full grid for a month, padded with nulls to whole weeks. */
function monthGrid(year, month) {
  const cells = Array(firstWeekdayOffset(year, month)).fill(null);
  const count = daysInMonth(year, month);
  for (let d = 1; d <= count; d += 1) cells.push(toISO(year, month, d));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/* ------------------------------------------------------------------ */

export default function DateRangePicker({
  start,
  end,
  onChange,
  label = 'Dates',
  minDate = todayISO(),
  maxRangeDays = MAX_RANGE_DAYS,
}) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => start || minDate);
  const [viewMonth, setViewMonth] = useState(() => {
    const p = parseISO(start || minDate);
    return { y: p.y, m: p.m };
  });

  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const gridRef = useRef(null);

  const baseId = useId();
  const popoverId = `drp-${baseId}`;

  const nights = start && end ? daysBetween(start, end) : null;
  const dayCount = nights === null ? null : nights + 1;

  /* ------------------------- open / close ------------------------- */

  const close = useCallback(
    (refocus = true) => {
      setOpen(false);
      if (refocus) triggerRef.current?.focus();
    },
    []
  );

  useEffect(() => {
    if (!open) return undefined;

    const onDown = (event) => {
      if (!wrapRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };

    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  // Move real focus onto the cursor day whenever it changes while open, so
  // the roving tabindex and the screen reader stay in step.
  useEffect(() => {
    if (!open) return;
    const node = gridRef.current?.querySelector(`[data-date="${cursor}"]`);
    node?.focus();
  }, [open, cursor, viewMonth]);

  /* --------------------------- selection -------------------------- */

  const isDisabled = useCallback(
    (iso) => {
      if (!iso) return true;
      if (minDate && iso < minDate) return true;
      // While picking an end date, cap the trip length.
      if (start && !end && maxRangeDays) {
        const span = daysBetween(start, iso);
        if (span !== null && span > maxRangeDays - 1) return true;
      }
      return false;
    },
    [minDate, start, end, maxRangeDays]
  );

  function pick(iso) {
    if (isDisabled(iso)) return;

    // No start yet, or a complete range already: begin a new one.
    if (!start || (start && end)) {
      onChange({ start: iso, end: '' });
      return;
    }

    // Picking before the start re-anchors rather than producing an
    // inverted range, which is what the two native inputs allowed.
    if (iso < start) {
      onChange({ start: iso, end: '' });
      return;
    }

    onChange({ start, end: iso });
    close();
  }

  function onGridKeyDown(event) {
    const moves = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };

    if (moves[event.key] !== undefined) {
      event.preventDefault();
      const next = shiftDays(cursor, moves[event.key]);
      setCursor(next);
      const p = parseISO(next);
      if (p && (p.y !== viewMonth.y || p.m !== viewMonth.m)) {
        setViewMonth({ y: p.y, m: p.m });
      }
      return;
    }

    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      const delta = event.key === 'PageUp' ? -1 : 1;
      const p = parseISO(cursor);
      const target = new Date(Date.UTC(p.y, p.m + delta, 1));
      const y = target.getUTCFullYear();
      const m = target.getUTCMonth();
      const d = Math.min(p.d, daysInMonth(y, m));
      setCursor(toISO(y, m, d));
      setViewMonth({ y, m });
      return;
    }

    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const p = parseISO(cursor);
      const offset = (new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay() + 6) % 7;
      setCursor(shiftDays(cursor, event.key === 'Home' ? -offset : 6 - offset));
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(cursor);
    }
  }

  function shiftMonth(delta) {
    const target = new Date(Date.UTC(viewMonth.y, viewMonth.m + delta, 1));
    setViewMonth({ y: target.getUTCFullYear(), m: target.getUTCMonth() });
  }

  /* ---------------------------- render ---------------------------- */

  const grid = useMemo(
    () => monthGrid(viewMonth.y, viewMonth.m),
    [viewMonth.y, viewMonth.m]
  );

  const summary = start
    ? end
      ? `${short(start)} to ${short(end)} · ${dayCount} day${dayCount === 1 ? '' : 's'}`
      : `${short(start)} — pick an end date`
    : '';

  const monthLabel = `${MONTHS[viewMonth.m]} ${viewMonth.y}`;

  return (
    <div className="drp" ref={wrapRef}>
      <span className="wui-label" id={`${popoverId}-label`}>
        {label}
      </span>

      <button
        type="button"
        ref={triggerRef}
        className={`drp-trigger${start ? ' has-value' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-labelledby={`${popoverId}-label ${popoverId}-value`}
        onClick={() => {
          setOpen((v) => !v);
          setCursor(start || minDate);
          const p = parseISO(start || minDate);
          setViewMonth({ y: p.y, m: p.m });
        }}
      >
        <CalendarDays size={16} aria-hidden="true" />
        <span className="drp-value" id={`${popoverId}-value`}>
          {summary || 'Add dates'}
        </span>
        {start ? (
          <span
            className="drp-clear"
            role="button"
            tabIndex={0}
            aria-label="Clear dates"
            onClick={(event) => {
              event.stopPropagation();
              onChange({ start: '', end: '' });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                onChange({ start: '', end: '' });
              }
            }}
          >
            <X size={14} aria-hidden="true" />
          </span>
        ) : (
          <span className="drp-optional">Optional</span>
        )}
      </button>

      {open ? (
        <div
          className="drp-popover"
          id={popoverId}
          role="dialog"
          aria-modal="false"
          aria-label="Choose your travel dates"
        >
          <div className="drp-head">
            <button
              type="button"
              className="drp-nav"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <strong aria-live="polite">{monthLabel}</strong>
            <button
              type="button"
              className="drp-nav"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="drp-weekdays" aria-hidden="true">
            {WEEKDAYS.map((day) => (
              <span key={day}>{day.slice(0, 2)}</span>
            ))}
          </div>

          <div
            className="drp-grid"
            role="grid"
            aria-label={monthLabel}
            ref={gridRef}
            onKeyDown={onGridKeyDown}
          >
            {grid.map((iso, index) => {
              if (!iso) {
                return <span className="drp-day is-blank" key={`b${index}`} role="presentation" />;
              }

              const disabled = isDisabled(iso);
              const isStart = iso === start;
              const isEnd = iso === end;
              const inRange = start && end && iso > start && iso < end;
              const p = parseISO(iso);

              const classes = [
                'drp-day',
                isStart ? 'is-start' : '',
                isEnd ? 'is-end' : '',
                inRange ? 'is-inrange' : '',
                disabled ? 'is-disabled' : '',
                iso === todayISO() ? 'is-today' : '',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <button
                  type="button"
                  key={iso}
                  data-date={iso}
                  role="gridcell"
                  className={classes}
                  // Roving tabindex: exactly one day is tabbable.
                  tabIndex={iso === cursor ? 0 : -1}
                  aria-selected={isStart || isEnd}
                  aria-disabled={disabled}
                  aria-label={`${p.d} ${MONTHS[p.m]} ${p.y}${
                    isStart ? ', start of trip' : isEnd ? ', end of trip' : ''
                  }`}
                  onClick={() => pick(iso)}
                  onFocus={() => setCursor(iso)}
                >
                  {p.d}
                </button>
              );
            })}
          </div>

          <div className="drp-foot">
            <span className="drp-foot-count">
              {dayCount
                ? `${dayCount} day${dayCount === 1 ? '' : 's'}`
                : start
                  ? 'Pick an end date'
                  : 'Pick a start date'}
            </span>
            <span className="drp-foot-actions">
              <button
                type="button"
                className="drp-link"
                onClick={() => onChange({ start: '', end: '' })}
              >
                Clear
              </button>
              <button type="button" className="drp-link is-primary" onClick={() => close()}>
                Done
              </button>
            </span>
          </div>

          <p className="drp-hint">
            Dates are optional. Without them Wayline still plans the days, it
            just cannot label them or check the weather.
          </p>
        </div>
      ) : null}
    </div>
  );
}
