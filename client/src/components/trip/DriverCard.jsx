/**
 * "Show this to the driver."
 *
 * THE PROBLEM THIS SOLVES
 * You are in a taxi in Kyoto. The driver does not read Latin script, and
 * "Kinkaku-ji" written out is not much help. What works is 金閣寺, large,
 * on a bright screen, with the coordinates underneath as a fallback. That
 * is the entire feature, and it is the single most useful thing in the app
 * once you have actually arrived somewhere.
 *
 * DESIGN CONSTRAINTS, ALL FROM THE SITUATION RATHER THAN TASTE
 *
 * - The local name is the hero, at the largest type anywhere in the
 *   product. A phone held out at arm's length in a moving car is the
 *   viewing condition.
 * - It is always light-on-dark-free: a WHITE card, regardless of theme,
 *   because that is what is legible in daylight through a windscreen and
 *   it is what the driver expects a "show me" screen to look like.
 * - Coordinates are shown in full. If the name fails, a driver with a
 *   phone can still type those in.
 * - There is NO network call. You are in a taxi; assume no signal.
 *
 * Stops with no local name are included but clearly marked, because the
 * Latin name plus the coordinates is still better than nothing.
 */

import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Car, ChevronLeft, ChevronRight, MapPin, X } from 'lucide-react';

import { cn } from '../../lib/cn.js';
import { Button } from '../ui/button.jsx';

export default function DriverCard({ stops, open, onOpenChange }) {
  const [index, setIndex] = useState(0);

  const list = (stops ?? []).filter((s) => s.type === 'stop');
  const stop = list[Math.min(index, Math.max(0, list.length - 1))];

  if (!stop) return null;

  const hasLocal = Boolean(stop.localName && stop.localName !== stop.name);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) setIndex(0);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm" />

        <Dialog.Content
          className="fixed inset-0 z-[90] flex items-center justify-center p-4"
          aria-describedby="driver-help"
          data-testid="driver-card"
        >
          {/*
            Fixed white, not a themed surface. In dark mode a dark card is
            exactly wrong here - this is held up in daylight.
          */}
          <div className="relative flex w-full max-w-lg flex-col rounded-xl bg-white p-6 text-slate-900 shadow-raised sm:p-8">
            <Dialog.Close asChild>
              <button
                type="button"
                className="absolute top-3 right-3 inline-flex size-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-500"
                aria-label="Close"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </Dialog.Close>

            <Dialog.Title className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Please take me to
            </Dialog.Title>

            {/* The hero. Deliberately the largest type in the product. */}
            <p
              className={cn(
                'mt-3 leading-tight font-semibold break-words',
                hasLocal ? 'text-4xl sm:text-5xl' : 'text-2xl sm:text-3xl'
              )}
              lang={hasLocal ? undefined : 'en'}
              data-testid="driver-local-name"
            >
              {hasLocal ? stop.localName : stop.name}
            </p>

            {hasLocal ? (
              <p className="mt-2 text-lg text-slate-600">{stop.name}</p>
            ) : (
              <p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-[13px] text-amber-800">
                No local-language name was found for this stop. The
                coordinates below are the reliable part.
              </p>
            )}

            <p className="mt-5 flex items-center gap-2 border-t border-slate-200 pt-4 font-mono text-base text-slate-700 tabular-nums">
              <MapPin className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
              {stop.lat?.toFixed(5)}, {stop.lng?.toFixed(5)}
            </p>

            <p className="mt-1 text-[12px] text-slate-500">
              {stop.category}
              {stop.startTime ? ` · arriving ${stop.startTime}` : ''}
            </p>

            {/* ------------------------ paging ------------------------ */}
            {list.length > 1 ? (
              <div className="mt-6 flex items-center justify-between gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setIndex((i) => Math.max(0, i - 1))}
                  disabled={index === 0}
                  className="inline-flex h-10 items-center gap-1 rounded-md px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-500"
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                  Previous
                </button>

                <span className="text-sm text-slate-500 tabular-nums">
                  {index + 1} of {list.length}
                </span>

                <button
                  type="button"
                  onClick={() => setIndex((i) => Math.min(list.length - 1, i + 1))}
                  disabled={index >= list.length - 1}
                  className="inline-flex h-10 items-center gap-1 rounded-md px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-500"
                >
                  Next
                  <ChevronRight className="size-4" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            <p id="driver-help" className="mt-4 text-[11px] text-slate-400">
              Works offline. Nothing on this card needs a connection.
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The button that opens it. */
export function DriverCardTrigger({ onClick, disabled }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} disabled={disabled}>
      <Car aria-hidden="true" />
      Show to driver
    </Button>
  );
}
