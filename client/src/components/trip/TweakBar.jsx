/**
 * Change the plan by describing the change.
 *
 * THE RULE THIS COMPONENT ENFORCES: nothing is kept until it is seen.
 *
 * A model editing a plan the user has invested time in is the highest-risk
 * interaction in the product. So the result arrives as a DIFF - every stop
 * added, removed, moved or retimed, enumerated - and the plan on screen
 * does not change until "Keep" is pressed. "Discard" is the default-weight
 * action, not the destructive one.
 *
 * Undo exists on top of that and is purely local: the previous itinerary
 * is held in memory, so undoing costs no network call and cannot itself
 * fail. An undo that needs the server is an undo that stops working at the
 * exact moment you need it.
 *
 * The server does the equivalent work: the model may only emit operations
 * against stops that exist, and anything it adds goes through the same
 * geocoder as every other stop. See services/tweak.js.
 */

import { useState } from 'react';
import {
  ArrowRight,
  Check,
  CornerUpLeft,
  Loader2,
  Minus,
  Plus,
  Sparkles,
  TriangleAlert,
  Wand2,
  X,
} from 'lucide-react';

import { cn } from '../../lib/cn.js';
import { Button } from '../ui/button.jsx';

const EXAMPLES = [
  'make day 2 lighter',
  'add Nishiki Market to day 1',
  'drop the castle',
  'give me more time at the bamboo grove',
];

function DiffRow({ icon: Icon, tone, children }) {
  return (
    <li className={cn('flex items-start gap-2 text-[13px]', tone)}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

export default function TweakBar({
  onTweak,
  onKeep,
  onDiscard,
  onUndo,
  canUndo,
  pending,
  result,
  error,
}) {
  const [instruction, setInstruction] = useState('');

  const diff = result?.diff;
  const changes =
    (diff?.added?.length ?? 0) +
    (diff?.removed?.length ?? 0) +
    (diff?.moved?.length ?? 0) +
    (diff?.retimed?.length ?? 0);

  function submit(event) {
    event.preventDefault();
    const text = instruction.trim();
    if (text.length < 3 || pending) return;
    onTweak(text);
  }

  return (
    <section
      className="rounded-xl border border-line bg-surface p-4"
      data-testid="tweak-bar"
    >
      <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-fg">
        <Wand2 className="size-4 text-primary" aria-hidden="true" />
        Change it in words
      </h3>

      <form onSubmit={submit} className="mt-2.5">
        <label className="sr-only" htmlFor="tweak-input">
          Describe the change you want
        </label>

        <div className="flex gap-2">
          <input
            id="tweak-input"
            type="text"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="make day 2 lighter"
            maxLength={400}
            disabled={pending}
            data-testid="tweak-input"
            className="h-10 min-w-0 flex-1 rounded-md border border-line bg-surface px-3 text-sm text-fg placeholder:text-subtle focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:opacity-60"
          />
          <Button
            type="submit"
            size="md"
            disabled={pending || instruction.trim().length < 3}
            data-testid="tweak-submit"
          >
            {pending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            {pending ? 'Working' : 'Preview'}
          </Button>
        </div>
      </form>

      {!result && !pending ? (
        <ul className="mt-2.5 flex flex-wrap gap-1.5">
          {EXAMPLES.map((example) => (
            <li key={example}>
              <button
                type="button"
                onClick={() => setInstruction(example)}
                className="rounded-full border border-line px-2.5 py-1 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-flag-soft px-3 py-2 text-[13px] text-flag">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}

      {/* ---------------------- refusal ---------------------- */}
      {result?.refusal ? (
        <div className="mt-3 rounded-lg border border-line bg-sunken p-3">
          <p className="text-[13px] text-muted">{result.refusal}</p>
          <Button variant="ghost" size="sm" className="mt-2" onClick={onDiscard}>
            Close
          </Button>
        </div>
      ) : null}

      {/* ------------------------ diff ------------------------ */}
      {diff ? (
        <div
          className="mt-3 rounded-lg border border-primary/40 bg-primary-soft/30 p-3"
          data-testid="tweak-diff"
        >
          {result.summary ? (
            <p className="text-[13px] font-medium text-fg">{result.summary}</p>
          ) : null}

          {diff.empty ? (
            // A real outcome, and worth naming: an empty diff that looks
            // like a failure is worse than being told nothing changed.
            <p className="mt-1 text-[13px] text-muted">
              That would not change anything about this plan.
            </p>
          ) : (
            <ul className="mt-2 space-y-1">
              {diff.added.map((item) => (
                <DiffRow key={`a-${item.name}`} icon={Plus} tone="text-verified">
                  Add <strong>{item.name}</strong> to day {item.day}
                </DiffRow>
              ))}
              {diff.removed.map((item) => (
                <DiffRow key={`r-${item.name}`} icon={Minus} tone="text-flag">
                  Remove <strong>{item.name}</strong> from day {item.day}
                </DiffRow>
              ))}
              {diff.moved.map((item) => (
                <DiffRow key={`m-${item.name}`} icon={ArrowRight} tone="text-fg">
                  Move <strong>{item.name}</strong> from day {item.fromDay} to
                  day {item.toDay}
                </DiffRow>
              ))}
              {diff.retimed.slice(0, 4).map((item) => (
                <DiffRow key={`t-${item.name}`} icon={ArrowRight} tone="text-muted">
                  <strong>{item.name}</strong> now starts {item.to} (was{' '}
                  {item.from})
                </DiffRow>
              ))}
              {diff.retimed.length > 4 ? (
                <li className="pl-5 text-[12px] text-subtle">
                  …and {diff.retimed.length - 4} more time changes
                </li>
              ) : null}
            </ul>
          )}

          {/* Anything the model asked for that could not be done. */}
          {result.skipped?.length ? (
            <ul className="mt-2 space-y-1 border-t border-line pt-2">
              {result.skipped.map((item, i) => (
                <DiffRow key={`s-${i}`} icon={TriangleAlert} tone="text-estimate">
                  {item.reason}
                </DiffRow>
              ))}
            </ul>
          ) : null}

          {/* A newly added stop's verification status, stated up front. */}
          {result.additions?.length ? (
            <ul className="mt-2 space-y-1 border-t border-line pt-2">
              {result.additions.map((item) => (
                <li key={item.name} className="text-[12px] text-muted">
                  <strong>{item.name}</strong> was looked up and came back{' '}
                  <span
                    className={
                      item.status === 'confirmed' || item.status === 'corrected'
                        ? 'text-verified'
                        : 'text-estimate'
                    }
                  >
                    {item.status}
                  </span>
                  .
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={onKeep}
              disabled={diff.empty}
              data-testid="tweak-keep"
            >
              <Check aria-hidden="true" />
              Keep {changes > 0 ? `${changes} change${changes === 1 ? '' : 's'}` : ''}
            </Button>
            <Button variant="ghost" size="sm" onClick={onDiscard}>
              <X aria-hidden="true" />
              Discard
            </Button>
          </div>
        </div>
      ) : null}

      {canUndo ? (
        <Button
          variant="ghost"
          size="sm"
          className="mt-3"
          onClick={onUndo}
          data-testid="tweak-undo"
        >
          <CornerUpLeft aria-hidden="true" />
          Undo the last change
        </Button>
      ) : null}

      <p className="mt-3 text-[11px] text-subtle">
        The model only proposes changes — it never writes times or
        coordinates. Anything it adds is checked against OpenStreetMap like
        every other stop, and nothing is applied until you keep it.
      </p>
    </section>
  );
}
