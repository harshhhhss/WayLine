/**
 * One stay.
 *
 * The honesty problem this card solves: the *place* may be real (it came from
 * OpenStreetMap) while the *price* is entirely our own guess. So the price gets
 * its own badge, and the provenance of the place is stated separately.
 */

import { formatMoney } from '../dayColors.js';
import SourceBadge from './SourceBadge.jsx';

function Stars({ value }) {
  if (!Number.isFinite(value)) {
    return <span className="hotel-stars is-unrated">Unrated</span>;
  }
  return (
    <span className="hotel-stars" aria-label={`${value} star`}>
      {'★'.repeat(Math.round(value))}
      <span className="hotel-stars-dim">{'★'.repeat(5 - Math.round(value))}</span>
    </span>
  );
}

const KIND_LABEL = {
  hotel: 'Hotel',
  guest_house: 'Guest house',
  hostel: 'Hostel',
  apartment: 'Apartment',
};

export default function HotelCard({
  hotel,
  compared,
  onToggleCompare,
  compareDisabled,
  isBestBase,
  onFocusMap,
}) {
  const checkboxId = `compare-hotel-${hotel.id}`;

  return (
    <article className={isBestBase ? 'hotel-card is-best' : 'hotel-card'}>
      {isBestBase ? (
        <p className="best-base-flag">
          <span aria-hidden="true">📍 </span>
          Best base for this stretch
        </p>
      ) : null}

      <div className="hotel-main">
        <div className="hotel-head">
          <h4 className="hotel-name">{hotel.name}</h4>
          <Stars value={hotel.stars} />
        </div>

        <p className="hotel-meta">
          {KIND_LABEL[hotel.kind] ?? 'Stay'}
          {hotel.address ? ` · ${hotel.address}` : ''}
        </p>

        {Number.isFinite(hotel.commuteKm) ? (
          <p className="hotel-commute">
            {hotel.avgKm} km from your stops on average
            {Number.isFinite(hotel.farthestKm)
              ? ` · furthest ${hotel.farthestKm} km`
              : ''}
          </p>
        ) : null}

        {hotel.amenities?.length ? (
          <ul className="hotel-amenities">
            {hotel.amenities.slice(0, 5).map((amenity) => (
              <li key={amenity}>{amenity}</li>
            ))}
          </ul>
        ) : null}

        {hotel.placeSource ? (
          <p className="hotel-provenance">
            Place data from {hotel.placeSource}. Nightly rate is our estimate,
            not a quote.
          </p>
        ) : null}

        <div className="hotel-links">
          {hotel.website ? (
            <a href={hotel.website} target="_blank" rel="noopener noreferrer">
              Their own site<span aria-hidden="true"> ↗</span>
            </a>
          ) : null}
          {hotel.phone ? <span className="hotel-phone">{hotel.phone}</span> : null}
          {onFocusMap ? (
            <button type="button" className="btn-text" onClick={() => onFocusMap(hotel)}>
              Show on map
            </button>
          ) : null}
        </div>
      </div>

      <div className="hotel-aside">
        <div className="hotel-price-block">
          <span className="hotel-price">
            {Number.isFinite(hotel.pricePerNight)
              ? formatMoney(hotel.pricePerNight)
              : '—'}
          </span>
          <span className="hotel-price-note">
            {Number.isFinite(hotel.pricePerNight) ? 'per night' : 'rate unknown'}
          </span>
          <SourceBadge
            source={hotel.source}
            basis={hotel.priceBasis}
            size="small"
          />
        </div>

        <a
          className="btn-primary btn-book"
          href={hotel.deepLink || '#'}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Check availability for ${hotel.name} (opens in a new tab)`}
        >
          Check price
          <span aria-hidden="true"> ↗</span>
        </a>

        <div className="offer-compare">
          <input
            type="checkbox"
            id={checkboxId}
            checked={Boolean(compared)}
            onChange={() => onToggleCompare(hotel)}
            disabled={!compared && compareDisabled}
          />
          <label htmlFor={checkboxId}>Compare</label>
        </div>
      </div>
    </article>
  );
}
