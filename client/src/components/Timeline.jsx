import { formatMinutes, formatMoney, localNameToShow } from '../dayColors.js';
import VerifyBadge from './VerifyBadge.jsx';

function StopRow({ item, color, onRemove }) {
  return (
    <li className="timeline-item">
      <div className="timeline-time">
        <span className="time-start">{item.startTime}</span>
        <span className="time-end">{item.endTime}</span>
      </div>

      <div className="timeline-marker" aria-hidden="true">
        <span className="timeline-dot" style={{ background: color }}>
          {item.order}
        </span>
      </div>

      <div className="timeline-body">
        {item.travelFromPrevMin > 0 ? (
          <p className="travel-note">
            <span aria-hidden="true">→ </span>
            {formatMinutes(item.travelFromPrevMin)} travel from the previous stop
          </p>
        ) : null}

        <div className="stop-card">
          <div className="stop-head">
            <h4 className="stop-name">
              {item.name}
              {localNameToShow(item) ? (
                <span className="local-name" lang="und" title="The name used locally and in OpenStreetMap">
                  {localNameToShow(item)}
                </span>
              ) : null}
            </h4>
            <span className="stop-head-right">
              <span className="stop-cost">{formatMoney(item.estCost)}</span>
              {onRemove ? (
                <button
                  type="button"
                  className="btn-icon is-danger stop-remove"
                  onClick={() => onRemove(item)}
                  aria-label={`Remove ${item.name} from day ${item.dayNumber ?? ''}`.trim()}
                  title="Remove this stop and re-time the day"
                >
                  ✕
                </button>
              ) : null}
            </span>
          </div>

          {item.description ? (
            <p className="stop-description">{item.description}</p>
          ) : null}

          <div className="stop-tags">
            <span className="tag" style={{ borderColor: color, color }}>
              {item.category}
            </span>
            <span className="tag tag-muted">
              {formatMinutes(item.durationMin)}
            </span>
            <span className="tag tag-muted" title="Recommendation strength">
              Priority {item.priority}/5
            </span>
            {item.servesLunch ? (
              <span className="tag tag-muted" title="This stop covers lunch">
                🍽 Lunch here
              </span>
            ) : null}
            <VerifyBadge geo={item.geo} size="small" />
          </div>
        </div>
      </div>
    </li>
  );
}

function LunchRow({ item }) {
  return (
    <li className="timeline-item is-lunch">
      <div className="timeline-time">
        <span className="time-start">{item.startTime}</span>
        <span className="time-end">{item.endTime}</span>
      </div>

      <div className="timeline-marker" aria-hidden="true">
        <span className="timeline-dot timeline-dot-lunch">🍽</span>
      </div>

      <div className="timeline-body">
        <div className="lunch-card">
          <strong>Lunch break</strong>
          <span>{formatMinutes(item.durationMin)}</span>
        </div>
      </div>
    </li>
  );
}

export default function Timeline({ day, color, onRemoveStop }) {
  if (!day.stops.length) {
    return (
      <p className="empty-note">
        Nothing scheduled for day {day.day} — there were not enough good
        candidate places to fill it. Enjoy a free day, or try a faster pace.
      </p>
    );
  }

  return (
    <ol className="timeline">
      {day.stops.map((item, index) =>
        item.type === 'lunch' ? (
          <LunchRow key={`lunch-${index}`} item={item} />
        ) : (
          <StopRow
            key={`${item.name}-${index}`}
            item={{ ...item, dayNumber: day.day }}
            color={color}
            onRemove={onRemoveStop}
          />
        )
      )}

      <li className="timeline-item is-end">
        <div className="timeline-time">
          <span className="time-start">{day.endTime}</span>
        </div>
        <div className="timeline-marker" aria-hidden="true">
          <span className="timeline-dot timeline-dot-end" />
        </div>
        <div className="timeline-body">
          <p className="end-note">
            Day {day.day} wraps up at {day.endTime}
            {day.lunch?.servedBy ? ` · lunch at ${day.lunch.servedBy}` : ''}
          </p>
        </div>
      </li>
    </ol>
  );
}
