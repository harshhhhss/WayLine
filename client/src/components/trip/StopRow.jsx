/**
 * One stop in a day, and the travel connector beneath it.
 *
 * The canvas's row is a four-column grid: time, photograph, the stop
 * itself, cost. Fixed widths on the outer three and `minmax(0, 1fr)` in
 * the middle, so a long place name truncates instead of pushing the cost
 * off the card - which is what happens if you let the content size the
 * columns.
 *
 * MAP SYNC. Hovering or focusing a row highlights its pin, and hovering
 * a pin highlights the row. That two-way link is the reason this
 * component takes `active` and `onActivate` rather than owning the
 * state: both ends have to read the same value, so it lives in the page.
 *
 * WHY THE COST SAYS "estimate" EVERY TIME. Wayline has no price feed.
 * The number is a budget-tier guess, and a figure printed next to a real
 * verified place is read as a real price unless it is labelled - so it
 * is labelled on every single row, not once at the top of the page.
 */

import { memo, useEffect, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Lock, LockOpen, Trash2 } from 'lucide-react';

import { cn } from '../../lib/cn.js';
import { fetchPhoto } from '../../api.js';
import Photo from '../Photo.jsx';
import ProvenancePopover from './ProvenancePopover.jsx';

/**
 * Photographs, looked up once per place and cached for the session.
 *
 * Module-level rather than per-component, so switching day tabs does
 * not re-request a picture we already hold.
 */
const photoCache = new Map();

function usePlacePhoto(name) {
  const [photo, setPhoto] = useState(() => photoCache.get(name) ?? null);

  useEffect(() => {
    if (!name) return undefined;
    if (photoCache.has(name)) {
      setPhoto(photoCache.get(name));
      return undefined;
    }

    let cancelled = false;
    const controller = new AbortController();

    fetchPhoto(name, { width: 330, signal: controller.signal }).then((result) => {
      photoCache.set(name, result);
      if (!cancelled) setPhoto(result);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [name]);

  return photo;
}

/** "1 h 15", "45 min" — the canvas's wording. */
export function duration(minutes) {
  const n = Math.round(Number(minutes) || 0);
  if (n < 60) return `${n} min`;
  const hours = Math.floor(n / 60);
  const rest = n % 60;
  return rest ? `${hours} h ${rest}` : `${hours} h`;
}

/** Costs are estimates, so they are rounded and prefixed. */
function cost(amount) {
  const n = Math.round(Number(amount) || 0);
  if (n <= 0) return 'free';
  return `about ₹${n.toLocaleString('en-IN')}`;
}

function StopRow({
  stop,
  index,
  locked = false,
  active = false,
  sortable = true,
  onActivate,
  onOpen,
  onToggleLock,
  onRemove,
}) {
  const photo = usePlacePhoto(stop.name);

  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: stop.name, disabled: !sortable || locked });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid="stop-row"
      data-stop={stop.name}
      data-locked={locked ? 'true' : 'false'}
      onMouseEnter={() => onActivate?.(stop.name)}
      onMouseLeave={() => onActivate?.(null)}
      onFocus={() => onActivate?.(stop.name)}
      className={cn(
        'grid items-center gap-4 rounded-md border bg-surface p-3.5',
        'grid-cols-[52px_minmax(0,1fr)] sm:grid-cols-[64px_128px_minmax(0,1fr)_132px]',
        'transition-colors',
        active ? 'border-ink' : 'border-line',
        isDragging && 'z-50 border-ink opacity-90'
      )}
    >
      {/* ------------------------- time ------------------------- */}
      <div className="text-[14px] font-bold text-text tabular">
        <span data-testid="stop-start">{stop.startTime}</span>
        <span className="block text-[12px] font-normal text-subtle">
          to {stop.endTime}
        </span>
      </div>

      {/* ------------------------ photo ------------------------- */}
      <Photo
        photo={photo}
        alt={stop.name}
        ratio=""
        credit="none"
        className="hidden h-[88px] w-32 rounded-xs sm:block"
      />

      {/* ------------------------- body ------------------------- */}
      <div className="col-start-2 min-w-0 sm:col-start-3">
        <h4 className="text-[17px] leading-tight font-bold text-text">
          <span className="mr-1.5 font-semibold text-subtle">{index + 1}.</span>
          <button
            type="button"
            onClick={() => onOpen?.(stop)}
            data-testid="stop-open"
            className="text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            <span data-testid="stop-name">{stop.name}</span>
          </button>
          {stop.localName && stop.localName !== stop.name ? (
            <span
              className="ml-1.5 text-[14px] font-normal text-muted"
              data-testid="local-name"
            >
              {stop.localName}
            </span>
          ) : null}
        </h4>

        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <span>
            {stop.category} · {duration(stop.durationMin)}
          </span>
          {stop.servesLunch ? (
            <span className="rounded-xs bg-surface-alt px-2 py-0.5 text-[12px] font-semibold text-muted">
              Lunch here
            </span>
          ) : null}
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {/*
            * The badge, and the receipt behind it, are the same control.
            * "Confirmed" is a claim; pressing it says which gazetteer
            * answered, what name it matched, how far the pin moved, and
            * what is NOT checked. A score nobody can audit is a tick
            * with a number next to it.
            */}
          <ProvenancePopover stop={stop} />
        </div>
      </div>

      {/* ------------------- cost and controls ------------------ */}
      <div className="col-span-2 flex items-center justify-between gap-2 sm:col-span-1 sm:block sm:text-right">
        <div>
          <div className="text-[16px] font-bold text-text tabular">
            {cost(stop.estCost)}
          </div>
          {/* Said on EVERY row. See the note at the top of the file. */}
          <div className="text-[12px] text-subtle">estimate, per person</div>
        </div>

        <div className="flex items-center gap-0.5 sm:mt-2 sm:justify-end">
          <button
            type="button"
            onClick={() => onToggleLock?.(stop)}
            aria-pressed={locked}
            aria-label={
              locked
                ? `Unlock ${stop.name}, so regenerating may move it`
                : `Lock ${stop.name}, so regenerating keeps it`
            }
            data-testid="lock-toggle"
            className={cn(
              'inline-flex size-8 items-center justify-center rounded-xs transition-colors',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
              locked
                ? 'bg-ink-tint text-ink-on-tint'
                : 'text-subtle hover:bg-surface-alt hover:text-text'
            )}
          >
            {locked ? (
              <Lock className="size-3.5" aria-hidden="true" />
            ) : (
              <LockOpen className="size-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onRemove?.(stop)}
            aria-label={`Remove ${stop.name} from the plan`}
            data-testid="stop-remove"
            className="inline-flex size-8 items-center justify-center rounded-xs text-subtle transition-colors hover:bg-estimate-bg hover:text-estimate-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
          </button>

          {sortable ? (
            <button
              type="button"
              ref={setActivatorNodeRef}
              {...attributes}
              {...listeners}
              disabled={locked}
              aria-label={
                locked
                  ? `${stop.name} is locked and cannot be moved`
                  : `Move ${stop.name}. Press space, then use the arrow keys.`
              }
              title={
                locked
                  ? 'Locked — unlock it to move it'
                  : 'Drag to reorder, or onto another day'
              }
              data-testid="drag-handle"
              className={cn(
                'inline-flex size-8 cursor-grab items-center justify-center rounded-xs',
                'text-subtle transition-colors hover:bg-surface-alt hover:text-text',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
                'disabled:cursor-not-allowed disabled:opacity-40 active:cursor-grabbing'
              )}
            >
              <GripVertical className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * The dotted connector between two stops.
 *
 * It carries the travel time, and it says "(estimate)" because that is
 * what it is: straight-line distance over an assumed speed unless a
 * routing provider is configured. `mode` lets a real routing answer say
 * "by taxi" or "on foot" once one exists.
 */
export function TravelConnector({ minutes, mode = null }) {
  if (!minutes || minutes <= 0) return null;

  return (
    <li
      aria-hidden="true"
      className="flex h-[30px] items-center gap-2.5 pl-[26px] text-[12px] text-subtle sm:pl-[92px]"
    >
      <span className="h-[30px] border-l-2 border-dotted border-faint" />
      {duration(minutes)}
      {mode ? ` by ${mode}` : ''} (estimate)
    </li>
  );
}

export default memo(StopRow);
