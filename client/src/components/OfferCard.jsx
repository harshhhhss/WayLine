/**
 * One transport offer.
 *
 * Layout: times on the left, service in the middle, price on the right, with
 * the source badge next to the price - because the badge qualifies the price,
 * and putting them anywhere else invites the user to read one without the
 * other.
 */

import {
  formatClock,
  formatMinutes,
  formatMoney,
  isNextDay,
} from '../dayColors.js';
import SourceBadge from './SourceBadge.jsx';

/** A stand-in for an operator logo we do not have rights to ship. */
function OperatorMark({ operator, mode }) {
  const initials = (operator || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();

  const icon = { train: '🚆', bus: '🚌', flight: '✈️' }[mode] ?? '🎫';

  return (
    <span className="operator-mark" aria-hidden="true" title={operator}>
      <span className="operator-mark-icon">{icon}</span>
      <span className="operator-mark-initials">{initials}</span>
    </span>
  );
}

export default function OfferCard({
  offer,
  compared,
  onToggleCompare,
  compareDisabled,
}) {
  const overnight = isNextDay(offer.departTime, offer.arriveTime);
  const checkboxId = `compare-${offer.id}`;

  return (
    <article className="offer-card">
      <div className="offer-times">
        <span className="offer-depart">{formatClock(offer.departTime) || '—'}</span>
        <span className="offer-duration" aria-hidden="true">
          <span className="offer-duration-line" />
          {offer.durationMin ? formatMinutes(offer.durationMin) : ''}
        </span>
        <span className="offer-arrive">
          {formatClock(offer.arriveTime) || '—'}
          {overnight ? (
            <abbr className="offer-nextday" title="Arrives the next day">
              +1
            </abbr>
          ) : null}
        </span>
        {offer.durationMin ? (
          <span className="sr-only">
            Departs {formatClock(offer.departTime)}, arrives{' '}
            {formatClock(offer.arriveTime)}
            {overnight ? ' the next day' : ''}, journey{' '}
            {formatMinutes(offer.durationMin)}
          </span>
        ) : null}
      </div>

      <div className="offer-body">
        <div className="offer-head">
          <OperatorMark operator={offer.operator} mode={offer.mode} />
          <div>
            <h4 className="offer-name">{offer.name}</h4>
            <p className="offer-operator">
              {offer.operator}
              {offer.class ? ` · ${offer.class}` : ''}
            </p>
          </div>
        </div>

        <div className="offer-tags">
          <span className="tag tag-muted">{offer.mode}</span>
          {Number.isFinite(offer.seatsLeft) ? (
            <span className="tag tag-muted">{offer.seatsLeft} seats left</span>
          ) : null}
          {offer.runsOn ? (
            <span className="tag tag-muted">Runs {offer.runsOn}</span>
          ) : null}
        </div>

        {offer.verifyNote ? (
          <p className="offer-verify">{offer.verifyNote}</p>
        ) : null}
      </div>

      <div className="offer-aside">
        <div className="offer-price-block">
          <span className="offer-price">
            {Number.isFinite(offer.priceINR) ? formatMoney(offer.priceINR) : '—'}
          </span>
          <span className="offer-price-note">
            {Number.isFinite(offer.priceINR) ? 'per person' : 'fare unknown'}
          </span>
          <SourceBadge
            source={offer.source}
            basis={offer.priceBasis}
            size="small"
          />
        </div>

        <a
          className="btn-primary btn-book"
          href={offer.deepLink || '#'}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Book ${offer.name} on the provider site (opens in a new tab)`}
        >
          Book on {providerLabel(offer)}
          <span aria-hidden="true"> ↗</span>
        </a>

        <div className="offer-compare">
          <input
            type="checkbox"
            id={checkboxId}
            checked={Boolean(compared)}
            onChange={() => onToggleCompare(offer)}
            disabled={!compared && compareDisabled}
          />
          <label htmlFor={checkboxId}>
            Compare
            {!compared && compareDisabled ? (
              <span className="sr-only"> (limit of 3 reached)</span>
            ) : null}
          </label>
        </div>
      </div>
    </article>
  );
}

/** Which site the Book button actually opens. */
function providerLabel(offer) {
  const link = offer.deepLink ?? '';
  if (link.includes('irctc')) return 'IRCTC';
  if (link.includes('redbus')) return 'redBus';
  if (link.includes('makemytrip')) return 'MakeMyTrip';
  if (link.includes('goibibo')) return 'Goibibo';
  if (link.includes('booking.com')) return 'Booking.com';
  if (link.includes('agoda')) return 'Agoda';
  return 'provider';
}

/**
 * A "search on <site>" handoff. Not an offer - it has no price and no times -
 * so it gets a visibly different, quieter treatment.
 */
export function HandoffCard({ link }) {
  return (
    <a
      className="handoff-card"
      href={link.deepLink}
      target="_blank"
      rel="noopener noreferrer"
    >
      <span className="handoff-name">{link.name}</span>
      <span className="handoff-note">
        {link.prefilled
          ? 'Opens their search with your route and date filled in'
          : 'Opens their site — you will need to enter the route yourself'}
        <span aria-hidden="true"> ↗</span>
      </span>
    </a>
  );
}
