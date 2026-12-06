/**
 * The planning screen.
 *
 * Every state here comes from a stage the server actually reported over the
 * NDJSON stream. There are no timers and no fake percentages: if verification
 * sits at "checking 15 places" for forty seconds, that is because the
 * gazetteer is rate limited to one request a second and the work is genuinely
 * taking that long. Showing a smooth fake bar would be lying about progress.
 *
 * Cancelling aborts the fetch, which closes the stream server-side.
 */

import { BadgeCheck, Check, Loader2, Route, Sparkles, X } from 'lucide-react';

import { Button, Card, ErrorState } from './ui/index.jsx';

/** The pipeline, in the order the server reaches it. */
const STAGES = [
  {
    id: 'suggesting',
    icon: Sparkles,
    title: 'Asking for candidate places',
    detail: 'Gemini proposes real places that match your interests.',
  },
  {
    id: 'verifying',
    icon: BadgeCheck,
    title: 'Checking each place against OpenStreetMap',
    detail:
      'One lookup per place, rate limited to stay inside the gazetteer’s usage policy. This is the slow part.',
  },
  {
    id: 'scheduling',
    icon: Route,
    title: 'Grouping by area and timing the days',
    detail: 'The optimizer clusters stops, orders each day and walks the clock.',
  },
];

function stageIndex(stage) {
  const found = STAGES.findIndex((s) => s.id === stage);
  return found === -1 ? -1 : found;
}

export default function PlanProgress({
  destination,
  stage,
  detail,
  error,
  onCancel,
  onRetry,
  onEdit,
}) {
  /* --------------------------- failure --------------------------- */
  if (error) {
    const busy = error.retryable;

    return (
      <div className="wl-progress">
        <ErrorState
          title={
            busy
              ? 'The model is busy right now'
              : 'Wayline could not plan this trip'
          }
          onRetry={onRetry}
          retryLabel={busy ? 'Try again' : 'Retry'}
          action={
            <Button variant="ghost" size="sm" onClick={onEdit}>
              Change the trip
            </Button>
          }
        >
          {busy
            ? 'Google’s capacity comes and goes in bursts, and Wayline already retried three times with a backoff. Waiting a few seconds usually clears it.'
            : error.message}
        </ErrorState>
      </div>
    );
  }

  /* --------------------------- progress -------------------------- */
  const active = stageIndex(stage);

  return (
    <div className="wl-progress">
      <Card className="wl-progress-card">
        <header className="wl-progress-head">
          <Loader2 size={20} className="wui-spin" aria-hidden="true" />
          <div>
            <h2>Planning {destination || 'your trip'}</h2>
            <p>
              This takes under a minute. Verification is deliberately
              unhurried — it asks a free, donated gazetteer one place at a
              time.
            </p>
          </div>
        </header>

        <ol className="wl-progress-steps" aria-live="polite">
          {STAGES.map((item, index) => {
            const done = active > index;
            const current = active === index;
            const state = done ? 'is-done' : current ? 'is-current' : 'is-waiting';

            return (
              <li className={`wl-progress-step ${state}`} key={item.id}>
                <span className="wl-progress-marker" aria-hidden="true">
                  {done ? (
                    <Check size={14} />
                  ) : current ? (
                    <Loader2 size={14} className="wui-spin" />
                  ) : (
                    <item.icon size={14} />
                  )}
                </span>

                <div className="wl-progress-body">
                  <strong>{item.title}</strong>
                  <p>{item.detail}</p>

                  {/* Real counts from the stream, when the server sent them. */}
                  {current && item.id === 'verifying' && detail?.total ? (
                    <p className="wl-progress-count">
                      Checking {detail.total} place
                      {detail.total === 1 ? '' : 's'}…
                    </p>
                  ) : null}
                  {done && item.id === 'verifying' && detail?.verified !== undefined ? (
                    <p className="wl-progress-count">
                      {detail.verified} verified
                    </p>
                  ) : null}
                </div>

                <span className="sr-only">
                  {done ? 'done' : current ? 'in progress' : 'waiting'}
                </span>
              </li>
            );
          })}
        </ol>

        <footer className="wl-progress-foot">
          <Button variant="secondary" icon={X} onClick={onCancel}>
            Cancel
          </Button>
          <span className="wl-progress-note">
            Nothing is saved until the plan is finished.
          </span>
        </footer>
      </Card>
    </div>
  );
}
