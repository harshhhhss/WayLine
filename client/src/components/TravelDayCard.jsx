/**
 * The card that sits between two cities in a multi-city trip.
 *
 * It is not a day of sightseeing, so it deliberately does not look like one:
 * no timeline, no stops, just how to get from here to there and what that is
 * likely to cost. Every figure on it is an estimate from straight-line
 * distance, and it says so.
 */

import { formatDate, formatMinutes, formatMoney } from '../dayColors.js';
import SourceBadge from './SourceBadge.jsx';

const MODE_ICON = { train: '🚆', bus: '🚌', flight: '✈️' };

export default function TravelDayCard({ leg, onSearch, travellers = 1 }) {
  if (!leg) return null;

  const recommended = leg.options.find((o) => o.mode === leg.recommended);
  const alternatives = leg.options.filter((o) => o.mode !== leg.recommended);

  return (
    <section className="card travel-day">
      <header className="travel-day-head">
        <div>
          <h3 className="travel-day-title">
            <span aria-hidden="true">🧳 </span>
            Travel day: {leg.from} → {leg.to}
          </h3>
          <p className="section-hint">
            {leg.straightLineKm} km apart as the crow flies
            {leg.date ? ` · ${formatDate(leg.date)}` : ''}
          </p>
        </div>
        <SourceBadge source={leg.source} basis="distance-based estimate" />
      </header>

      <p className="travel-day-reason">{leg.reason}</p>

      <div className="travel-options">
        {recommended ? (
          <div className="travel-option is-recommended">
            <span className="travel-option-flag">Recommended</span>
            <span className="travel-option-mode">
              <span aria-hidden="true">{MODE_ICON[recommended.mode]} </span>
              {recommended.label}
            </span>
            <span className="travel-option-figures">
              <strong>{formatMinutes(recommended.durationMin)}</strong>
              <span>
                {formatMoney(recommended.pricePerPersonINR)} each
                {travellers > 1
                  ? ` · ${formatMoney(recommended.totalPriceINR)} total`
                  : ''}
              </span>
            </span>
          </div>
        ) : null}

        {alternatives.map((option) => (
          <div className="travel-option" key={option.mode}>
            <span className="travel-option-mode">
              <span aria-hidden="true">{MODE_ICON[option.mode]} </span>
              {option.label}
            </span>
            <span className="travel-option-figures">
              <strong>{formatMinutes(option.durationMin)}</strong>
              <span>
                {formatMoney(option.pricePerPersonINR)} each
                {travellers > 1
                  ? ` · ${formatMoney(option.totalPriceINR)} total`
                  : ''}
              </span>
            </span>
          </div>
        ))}
      </div>

      {onSearch ? (
        <button type="button" className="btn-secondary" onClick={() => onSearch(leg)}>
          Search real services for this leg
        </button>
      ) : null}

      <p className="price-disclaimer">
        <span aria-hidden="true">⚠ </span>
        {leg.disclaimer}
      </p>
    </section>
  );
}
