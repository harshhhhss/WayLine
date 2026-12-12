/**
 * One stop in a day.
 *
 * Photo-led, but never photo-dependent: the image is decoration and the
 * card is laid out so that it reads identically when every photograph is a
 * colour block. That is not a hypothetical - Wikimedia has no picture for
 * most small restaurants, and the card must not look broken for them.
 *
 * DRAG AND KEYBOARD ARE THE SAME OPERATION. The drag handle is a real
 * button with a listener set from dnd-kit, so it is reachable by Tab and
 * operable with Space and the arrow keys. A drag-and-drop feature that is
 * mouse-only is one most people simply cannot use, and in a product being
 * sold to agencies it is also an accessibility finding in procurement.
 */

import { memo, useEffect, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Clock,
  GripVertical,
  Lock,
  LockOpen,
  MapPin,
  Trash2,
  Footprints,
} from 'lucide-react';

import { cn } from '../../lib/cn.js';
import { fetchPhoto } from '../../api.js';
import Photo from '../Photo.jsx';
import ProvenancePopover from './ProvenancePopover.jsx';

/**
 * Photographs are looked up per stop and cached for the session.
 *
 * Module-level rather than per-component, so switching day tabs does not
 * re-request a picture we already have. The server caches these for a day
 * as well, but a round trip per tab change is still visible.
 */
const photoCache = new Map();

function usePlacePhoto(name, enabled) {
  const [photo, setPhoto] = useState(() => photoCache.get(name) ?? null);

  useEffect(() => {
    if (!enabled || !name) return undefined;
    if (photoCache.has(name)) {
      setPhoto(photoCache.get(name));
      return undefined;
    }

    let cancelled = false;
    const controller = new AbortController();

    fetchPhoto(name, { width: 500, signal: controller.signal }).then((result) => {
      photoCache.set(name, result);
      if (!cancelled) setPhoto(result);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [name, enabled]);

  return photo;
}

function minutesLabel(minutes) {
  const n = Math.round(Number(minutes) || 0);
  if (n < 60) return `${n} min`;
  const hours = Math.floor(n / 60);
  const rest = n % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function StopCard({
  stop,
  index,
  locked = false,
  onToggleLock,
  onRemove,
  showPhoto = true,
  sortable = true,
}) {
  const photo = usePlacePhoto(stop.name, showPhoto);

  const {
    attributes,
    listeners,
    setNodeRef,
    /*
     * The ACTIVATOR ref, which is separate from the node ref on purpose.
     * `setNodeRef` marks the element that moves; this marks the element you
     * grab. Putting setNodeRef on both - as is easy to do - makes dnd-kit
     * measure the handle instead of the card, and the drag preview collapses
     * to a 28px square.
     */
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: stop.name,
    // A locked stop is not draggable at all. Allowing the drag and then
    // snapping it back would read as a bug rather than as a lock.
    disabled: !sortable || locked,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        'group relative flex gap-3 rounded-xl border border-line bg-surface p-3',
        'transition-shadow',
        isDragging && 'z-50 shadow-raised ring-2 ring-primary',
        locked && 'border-dashed'
      )}
      data-testid="stop-card"
      data-locked={locked ? 'true' : 'false'}
    >
      {/* ---------------------------- time ---------------------------- */}
      <div className="flex w-10 shrink-0 flex-col items-end pt-0.5 text-right sm:w-12">
        <span
          className="text-sm font-semibold text-fg tabular"
          data-testid="stop-start"
        >
          {stop.startTime}
        </span>
        <span className="text-[11px] text-subtle tabular">{stop.endTime}</span>
      </div>

      {/* --------------------------- photo ---------------------------- */}
      {showPhoto ? (
        <Photo
          photo={photo}
          alt={stop.name}
          ratio="aspect-square"
          credit="none"
          className="size-12 shrink-0 rounded-lg sm:size-20"
        />
      ) : null}

      {/* --------------------------- body ----------------------------- */}
      <div className="min-w-0 flex-1">
        {/*
          * Wraps on a narrow screen.
          *
          * At 390px the time column, the thumbnail and three icon buttons
          * left the place name about 150px, so "Arashiyama Bamboo Grove"
          * broke across three lines. Letting the action buttons drop to
          * their own line gives the name the full width of the card, which
          * is what someone is actually reading.
          */}
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <div className="min-w-0 flex-1 basis-[60%]">
            <h4 className="text-sm font-semibold text-fg">
              <span className="align-middle" data-testid="stop-name">
                {stop.name}
              </span>
              {stop.localName && stop.localName !== stop.name ? (
                // Shown beside the name, quieter: it is the string that
                // actually resolved the place, and the one to show a driver.
                <span
                  /*
                   * Genuinely smaller than the name beside it, not merely
                   * a different colour. Measured: at text-[13px] this came
                   * out the same computed size as its parent heading, so
                   * "small muted text" was true of the colour and false of
                   * the size.
                   */
                  className="ml-1.5 align-middle text-xs font-normal text-muted"
                  data-testid="local-name"
                >
                  {stop.localName}
                </span>
              ) : null}
            </h4>

            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
              <span>{stop.category}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 tabular">
                <Clock className="size-3" aria-hidden="true" />
                {minutesLabel(stop.durationMin)}
              </span>
              {stop.travelFromPrevMin > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 tabular">
                    <Footprints className="size-3" aria-hidden="true" />
                    {minutesLabel(stop.travelFromPrevMin)} to get here
                  </span>
                </>
              ) : null}
            </p>
          </div>

          <span className="flex shrink-0 items-center gap-0.5 self-start">
            {/* Lock. Explicitly labelled rather than icon-only, because
                "what does the padlock do" is a question nobody should have
                to open a tooltip to answer. */}
            <button
              type="button"
              onClick={() => onToggleLock?.(stop)}
              aria-pressed={locked}
              aria-label={
                locked
                  ? `Unlock ${stop.name}, so regenerating may move it`
                  : `Lock ${stop.name}, so regenerating keeps it where it is`
              }
              title={locked ? 'Locked — regenerate will keep this' : 'Lock this stop'}
              data-testid="lock-toggle"
              className={cn(
                'inline-flex size-7 items-center justify-center rounded-md transition-colors',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                locked
                  ? 'bg-primary-soft text-primary-soft-fg'
                  : 'text-subtle hover:bg-sunken hover:text-fg'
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
              className="inline-flex size-7 items-center justify-center rounded-md text-subtle transition-colors hover:bg-flag-soft hover:text-flag focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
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
                    : `Move ${stop.name} to another day. Press space, then use ` +
                      `the arrow keys. The order within a day is chosen by the ` +
                      `optimizer, not by dragging.`
                }
                title={
                  locked
                    ? 'Locked — unlock it to move it'
                    : 'Drag to another DAY. Order within a day is set by the optimizer to shorten the route — see “Why this order”.'
                }
                data-testid="drag-handle"
                className={cn(
                  'inline-flex size-7 cursor-grab items-center justify-center rounded-md',
                  'text-subtle transition-colors hover:bg-sunken hover:text-fg',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                  'disabled:cursor-not-allowed disabled:opacity-40',
                  'active:cursor-grabbing'
                )}
              >
                <GripVertical className="size-4" aria-hidden="true" />
              </button>
            ) : null}
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <ProvenancePopover stop={stop} />

          <span className="inline-flex items-center gap-1 text-[11px] text-subtle">
            <MapPin className="size-3" aria-hidden="true" />
            <span className="tabular">
              {stop.lat?.toFixed(4)}, {stop.lng?.toFixed(4)}
            </span>
          </span>
        </div>
      </div>

      <span className="sr-only">Stop {index + 1}</span>
    </li>
  );
}

export default memo(StopCard);
