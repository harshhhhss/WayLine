/**
 * Recently planned trips, kept in localStorage.
 *
 * WHY LOCALSTORAGE: MongoDB is optional in this app and is not connected in the
 * default setup, so the server has nowhere to put these. A list that vanished
 * on reload would be worse than no list, so it is persisted client-side and
 * therefore survives a refresh, a tab close, and a server restart.
 *
 * The whole trip is stored, not just its name, so reopening one is instant and
 * costs no Gemini call.
 */

import { useCallback } from 'react';

import useLocalStorage from '../hooks/useLocalStorage.js';
import { KEYS } from '../storage.js';
import { formatDate, formatMoney } from '../dayColors.js';

const MAX_RECENT = 8;

/**
 * Trim a trip down to what the list needs plus enough to reopen it.
 * Storing the raw response for eight trips can blow past the ~5MB quota.
 */
function toRecord(trip) {
  return {
    id: trip.id ?? null,
    savedAt: new Date().toISOString(),
    destination: trip.destination,
    days: trip.days,
    budget: trip.budget,
    pace: trip.pace,
    interests: trip.interests ?? [],
    travellers: trip.travellers ?? 1,
    startDate: trip.startDate ?? null,
    endDate: trip.endDate ?? null,
    summary: trip.summary,
    cities: trip.cities ?? [],
    itinerary: trip.itinerary,
    travelLegs: trip.travelLegs ?? [],
    cost: trip.cost ?? null,
    meta: trip.meta ?? null,
    origin: trip.origin ?? '',
    budgetPerPerson: trip.budgetPerPerson ?? null,
  };
}

/** A stable identity for de-duplication: same place, same shape of trip. */
function keyOf(record) {
  return [
    record.destination,
    record.days,
    record.pace,
    record.budget,
    record.startDate ?? '',
  ].join('|');
}

/**
 * Hook owning the recent-trips list.
 * Returned separately from the component so App can record a trip the moment
 * it is planned, without the list having to be mounted.
 */
export function useRecentTrips() {
  const [trips, setTrips] = useLocalStorage(KEYS.recentTrips, []);

  const remember = useCallback(
    (trip) => {
      if (!trip?.destination) return;
      const record = toRecord(trip);

      setTrips((current) => {
        const list = Array.isArray(current) ? current : [];
        // Newest first, and never two entries for the same trip.
        const deduped = list.filter((item) => keyOf(item) !== keyOf(record));
        return [record, ...deduped].slice(0, MAX_RECENT);
      });
    },
    [setTrips]
  );

  const forget = useCallback(
    (record) => {
      setTrips((current) =>
        (Array.isArray(current) ? current : []).filter(
          (item) => keyOf(item) !== keyOf(record)
        )
      );
    },
    [setTrips]
  );

  const clear = useCallback(() => setTrips([]), [setTrips]);

  return {
    trips: Array.isArray(trips) ? trips : [],
    remember,
    forget,
    clear,
  };
}

export default function RecentTrips({ trips, onOpen, onForget, onClear }) {
  if (!trips?.length) return null;

  return (
    <section className="card recent-trips">
      <header className="recent-head">
        <div>
          <h3 className="section-title">Recent trips</h3>
          <p className="section-hint">
            Kept in this browser, so they survive a reload. Reopening one costs
            no new model call.
          </p>
        </div>
        <button type="button" className="btn-text" onClick={onClear}>
          Clear all
        </button>
      </header>

      <ul className="recent-list">
        {trips.map((trip) => {
          const geo = trip.meta?.geocoding;
          return (
            <li className="recent-item" key={keyOf(trip)}>
              <button
                type="button"
                className="recent-open"
                onClick={() => onOpen(trip)}
              >
                <strong className="recent-destination">{trip.destination}</strong>
                <span className="recent-meta">
                  {trip.days} day{trip.days === 1 ? '' : 's'}
                  {trip.startDate ? ` · ${formatDate(trip.startDate)}` : ''}
                  {trip.summary?.totalStops
                    ? ` · ${trip.summary.totalStops} stops`
                    : ''}
                  {Number.isFinite(trip.cost?.perPerson)
                    ? ` · ${formatMoney(trip.cost.perPerson)} each`
                    : ''}
                </span>
                {geo?.total ? (
                  <span className="recent-verify">
                    {geo.verified}/{geo.total} places verified
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                className="btn-icon is-danger"
                onClick={() => onForget(trip)}
                aria-label={`Remove ${trip.destination} from recent trips`}
              >
                ✕
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
