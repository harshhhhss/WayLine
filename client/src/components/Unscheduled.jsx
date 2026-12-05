import { formatMinutes, formatMoney, localNameToShow } from '../dayColors.js';
import VerifyBadge from './VerifyBadge.jsx';

export default function Unscheduled({ places, days = [], onAddToDay }) {
  if (!places || !places.length) return null;

  return (
    <section className="card unscheduled">
      <h3 className="section-title">
        Didn&rsquo;t fit
        <span className="badge">{places.length}</span>
      </h3>
      <p className="section-hint">
        These places were worth suggesting, but no day had enough time left for
        them. Add a day, pick a packed pace, or drop one into a day below — the
        day is re-timed when you do.
      </p>

      <ul className="unscheduled-list">
        {places.map((place, index) => (
          <li key={`${place.name}-${index}`}>
            <div className="unscheduled-head">
              <strong>
                {place.name}
                {localNameToShow(place) ? (
                  <span className="local-name" lang="und" title="The name used locally and in OpenStreetMap">
                    {localNameToShow(place)}
                  </span>
                ) : null}
              </strong>
              <span className="stop-cost">{formatMoney(place.estCost)}</span>
            </div>
            {place.description ? <p>{place.description}</p> : null}
            <div className="stop-tags">
              <span className="tag tag-muted">{place.category}</span>
              <span className="tag tag-muted">
                {formatMinutes(place.durationMin)}
              </span>
              <span className="tag tag-muted">Priority {place.priority}/5</span>
              <VerifyBadge geo={place.geo} size="small" />
            </div>

            {place.reason ? (
              <p className="unscheduled-reason">{place.reason}</p>
            ) : null}

            {onAddToDay && days.length ? (
              <div className="unscheduled-actions">
                <span className="unscheduled-actions-label">Add to:</span>
                {days.map((day) => (
                  <button
                    key={day.day}
                    type="button"
                    className="btn-secondary btn-small"
                    onClick={() => onAddToDay(place, day.day)}
                    title={`Add ${place.name} to day ${day.day} and re-time that day`}
                  >
                    Day {day.day}
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
