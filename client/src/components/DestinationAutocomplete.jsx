/**
 * Destination field with suggestions from the same geocoder that later
 * verifies the trip.
 *
 * That shared backend is the point: whatever this box offers is, by
 * construction, something verification will be able to find again. A fuzzier
 * autocomplete would suggest places the planner then reports as unverified.
 *
 * Implemented as a WAI-ARIA combobox: the input keeps focus and owns
 * `aria-activedescendant` while arrow keys move a virtual cursor through the
 * listbox, so a screen reader announces each option without the focus ring
 * leaving the field.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';

import { suggestDestinations } from '../api.js';

const DEBOUNCE_MS = 280;
const MIN_CHARS = 2;

export default function DestinationAutocomplete({
  value,
  onChange,
  onSelect,
  label = 'Where to?',
  placeholder = 'Kyoto, Hallstatt, Lisbon…',
  error,
  autoFocus = false,
  /**
   * `field` renders it as a cell of the landing page's search row: a
   * small caps label over a 26px value, no box of its own, because the
   * row already draws one around all five cells.
   */
  variant = 'default',
}) {
  const asField = variant === 'field';
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cursor, setCursor] = useState(-1);
  /** The chosen suggestion's region line, shown under the field value. */
  const [chosenContext, setChosenContext] = useState('');
  /** Set once a suggestion is taken, so we do not immediately re-query it. */
  const justPicked = useRef(false);

  const baseId = useId();
  const listId = `dest-list-${baseId}`;
  const inputId = `dest-input-${baseId}`;
  const statusId = `dest-status-${baseId}`;

  const wrapRef = useRef(null);
  const abortRef = useRef(null);

  /* ---------------------- debounced lookup ---------------------- */
  useEffect(() => {
    const query = value.trim();

    if (justPicked.current) {
      justPicked.current = false;
      return undefined;
    }

    if (query.length < MIN_CHARS) {
      setSuggestions([]);
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    const timer = setTimeout(async () => {
      // Cancel the previous lookup so a slow early keystroke cannot land
      // after a fast later one and show stale options.
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const data = await suggestDestinations(query, {
          limit: 6,
          signal: controller.signal,
        });
        setSuggestions(data.suggestions ?? []);
        setCursor(-1);
        setOpen(true);
      } catch (err) {
        if (err.name !== 'AbortError') setSuggestions([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [value]);

  /* ------------------- close on outside click ------------------- */
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (!wrapRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const pick = useCallback(
    (suggestion) => {
      justPicked.current = true;
      setChosenContext(suggestion.context || '');
      onChange(suggestion.name);
      onSelect?.(suggestion);
      setOpen(false);
      setCursor(-1);
    },
    [onChange, onSelect]
  );

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      setOpen(false);
      setCursor(-1);
      return;
    }

    if (!open || !suggestions.length) {
      // ArrowDown should be able to re-open a list that was dismissed.
      if (event.key === 'ArrowDown' && suggestions.length) {
        event.preventDefault();
        setOpen(true);
        setCursor(0);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setCursor((c) => (c + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setCursor((c) => (c <= 0 ? suggestions.length - 1 : c - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setCursor(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setCursor(suggestions.length - 1);
    } else if (event.key === 'Enter' && cursor >= 0) {
      // Only intercept Enter when an option is highlighted, so Enter with
      // free text still submits the form.
      event.preventDefault();
      pick(suggestions[cursor]);
    } else if (event.key === 'Tab' && cursor >= 0) {
      pick(suggestions[cursor]);
    }
  }

  const activeId = cursor >= 0 ? `${listId}-opt-${cursor}` : undefined;

  return (
    <div className={asField ? 'dest-field relative' : 'dest-field'} ref={wrapRef}>
      <label
        className={
          asField
            ? 'block text-[12px] font-semibold tracking-wide text-subtle uppercase'
            : 'wui-label'
        }
        htmlFor={inputId}
      >
        {label}
      </label>

      <div
        className={
          asField
            ? 'mt-1'
            : `wui-control has-icon dest-control${error ? ' has-error' : ''}`
        }
      >
        {asField ? null : (
          <Search size={16} className="wui-control-icon" aria-hidden="true" />
        )}
        <input
          id={inputId}
          className={
            asField
              ? 'w-full border-0 bg-transparent p-0 text-[26px] leading-tight font-bold tracking-[-0.01em] text-text placeholder:text-faint focus-visible:outline-none'
              : 'wui-input dest-input'
          }
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded={open && suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          aria-describedby={statusId}
          aria-invalid={error ? 'true' : undefined}
          placeholder={placeholder}
          value={value}
          autoFocus={autoFocus}
          maxLength={120}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => {
            if (suggestions.length) setOpen(true);
          }}
        />
        {loading ? (
          <Loader2 size={15} className="dest-spinner wui-spin" aria-hidden="true" />
        ) : null}
      </div>

      {/* Politely announce how many options appeared, without stealing focus. */}
      <span className="sr-only" id={statusId} role="status" aria-live="polite">
        {open && suggestions.length
          ? `${suggestions.length} place${suggestions.length === 1 ? '' : 's'} found. Use the arrow keys to choose one.`
          : ''}
      </span>

      {open && suggestions.length ? (
        <ul className="dest-list" id={listId} role="listbox" aria-label="Destination suggestions">
          {suggestions.map((suggestion, index) => (
            <li
              key={`${suggestion.name}-${suggestion.lat}-${suggestion.lng}`}
              id={`${listId}-opt-${index}`}
              role="option"
              aria-selected={index === cursor}
              className={index === cursor ? 'dest-option is-active' : 'dest-option'}
              onMouseEnter={() => setCursor(index)}
              onMouseDown={(event) => {
                // mousedown, not click: the input's blur would close the list
                // before a click could land.
                event.preventDefault();
                pick(suggestion);
              }}
            >
              <MapPin size={15} aria-hidden="true" className="dest-option-icon" />
              <span className="dest-option-text">
                <span className="dest-option-name">{suggestion.name}</span>
                {suggestion.context ? (
                  <span className="dest-option-context">{suggestion.context}</span>
                ) : null}
              </span>
              {suggestion.settlement ? (
                <span className="dest-option-kind">{suggestion.kind}</span>
              ) : null}
            </li>
          ))}
          <li className="dest-list-credit" aria-hidden="true">
            Places from OpenStreetMap
          </li>
        </ul>
      ) : null}

      {error ? (
        <p
          className={
            asField
              ? 'mt-0.5 text-[12px] font-medium text-estimate-text'
              : 'wui-error'
          }
          role="alert"
        >
          {error}
        </p>
      ) : (
        asField && (
          <p className="mt-0.5 truncate text-[12px] text-subtle">
            {chosenContext || 'City, region or country'}
          </p>
        )
      )}
    </div>
  );
}
