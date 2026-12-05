/**
 * "Where to stay" - stays near each day's cluster, on a map and in a list,
 * with the base that minimises travel to that day's stops.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { searchHotels } from '../api.js';
import { addDays, formatMoney, todayISO } from '../dayColors.js';
import useMediaQuery from '../hooks/useMediaQuery.js';

import HotelCard from './HotelCard.jsx';
import StayMap from './StayMap.jsx';
import CompareDrawer, { COMPARE_LIMIT } from './CompareDrawer.jsx';
import SourceBadge, { AffiliateNotice, PriceDisclaimer } from './SourceBadge.jsx';
import { EmptyState, OfferSkeletons, ProviderStatus, Toast } from './Feedback.jsx';
import { FilterShell } from './BottomSheet.jsx';

const SORTS = [
  { value: 'best', label: 'Best base' },
  { value: 'cheapest', label: 'Cheapest' },
  { value: 'stars', label: 'Most stars' },
  { value: 'closest', label: 'Closest to stops' },
];

const TIERS = [
  { value: 'low', label: 'Budget' },
  { value: 'medium', label: 'Mid-range' },
  { value: 'high', label: 'Premium' },
];

/** Mean position of a day's stops - where to centre the hotel search. */
function clusterCentre(stops) {
  const mappable = stops.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)
  );
  if (!mappable.length) return null;
  return {
    lat: mappable.reduce((sum, s) => sum + s.lat, 0) / mappable.length,
    lng: mappable.reduce((sum, s) => sum + s.lng, 0) / mappable.length,
  };
}

export default function StayPanel({ trip, onSelectStay, selectedStay }) {
  const isMobile = useMediaQuery('(max-width: 860px)');

  const days = trip?.itinerary?.days ?? [];

  // "Whole trip" plus one entry per day that actually has stops.
  const scopes = useMemo(() => {
    const dayScopes = days
      .filter((day) => day.stops.some((s) => s.type === 'stop'))
      .map((day) => ({
        value: String(day.day),
        label: `Day ${day.day}${day.city ? ` · ${day.city}` : ''}`,
        day,
      }));
    return [{ value: 'trip', label: 'Whole trip', day: null }, ...dayScopes];
  }, [days]);

  const [scope, setScope] = useState('trip');
  const [sort, setSort] = useState('best');
  const [tiers, setTiers] = useState([]);
  const [minStars, setMinStars] = useState('');
  const [radiusKm, setRadiusKm] = useState(5);
  const [guests, setGuests] = useState(trip?.travellers ?? 2);
  const [rooms, setRooms] = useState(1);

  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [compare, setCompare] = useState([]);
  const [focused, setFocused] = useState(null);

  const activeScope = scopes.find((s) => s.value === scope) ?? scopes[0];

  /** Centre, stops and dates for the current scope. */
  const target = useMemo(() => {
    const allStops = days.flatMap((day) =>
      day.stops.filter((s) => s.type === 'stop')
    );

    if (activeScope?.day) {
      const stops = activeScope.day.stops.filter((s) => s.type === 'stop');
      const checkIn = activeScope.day.date || trip?.startDate || todayISO();
      return {
        centre: clusterCentre(stops),
        stops,
        city: activeScope.day.city || trip?.destination || '',
        checkIn,
        checkOut: addDays(checkIn, 1),
        dayNumber: activeScope.day.day,
      };
    }

    const checkIn = trip?.startDate || todayISO();
    return {
      centre: clusterCentre(allStops),
      stops: allStops,
      city: trip?.cities?.[0]?.name || trip?.destination || '',
      checkIn,
      checkOut: addDays(checkIn, Math.max(1, (trip?.days ?? 2) - 1)),
      dayNumber: null,
    };
  }, [activeScope, days, trip]);

  const runSearch = useCallback(async () => {
    if (!target.centre) {
      setError('This day has no mapped stops, so there is nowhere to search near.');
      return;
    }

    setLoading(true);
    setError('');
    try {
      setResult(
        await searchHotels({
          lat: target.centre.lat,
          lng: target.centre.lng,
          city: target.city,
          checkIn: target.checkIn,
          checkOut: target.checkOut,
          guests: Number(guests) || 2,
          rooms: Number(rooms) || 1,
          budget: trip?.budget ?? 'medium',
          sort,
          minStars: minStars === '' ? null : Number(minStars),
          tiers: tiers.length ? tiers : null,
          radiusKm: Number(radiusKm),
          dayNumber: target.dayNumber,
          // The server scores the best base against these.
          days: days.map((day) => ({
            day: day.day,
            stops: day.stops
              .filter((s) => s.type === 'stop')
              .map((s) => ({ type: 'stop', name: s.name, lat: s.lat, lng: s.lng })),
          })),
        })
      );
    } catch (err) {
      setError(err.message);
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [target, guests, rooms, trip, sort, minStars, tiers, radiusKm, days]);

  // Search on mount and whenever the scope or any filter changes.
  useEffect(() => {
    if (target.centre) runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, sort, minStars, radiusKm, guests, rooms, tiers.join(',')]);

  function toggleTier(value) {
    setTiers((current) =>
      current.includes(value)
        ? current.filter((t) => t !== value)
        : [...current, value]
    );
  }

  function toggleCompare(hotel) {
    setCompare((current) => {
      const exists = current.some((item) => item.id === hotel.id);
      if (exists) return current.filter((item) => item.id !== hotel.id);
      if (current.length >= COMPARE_LIMIT) return current;
      return [...current, hotel];
    });
  }

  const hotels = result?.hotels ?? [];
  const comparedIds = useMemo(() => new Set(compare.map((i) => i.id)), [compare]);
  const bestBaseId = result?.bestBase?.id ?? null;

  const filterControls = (
    <>
      <fieldset className="field">
        <legend className="field-label">Budget tier</legend>
        <div className="chips">
          {TIERS.map((tier) => {
            const active = tiers.includes(tier.value);
            return (
              <button
                key={tier.value}
                type="button"
                className={active ? 'chip is-active' : 'chip'}
                aria-pressed={active}
                onClick={() => toggleTier(tier.value)}
              >
                {tier.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <label className="field" htmlFor="stay-stars">
        <span className="field-label">Minimum stars</span>
        <select
          id="stay-stars"
          value={minStars}
          onChange={(event) => setMinStars(event.target.value)}
        >
          <option value="">Any</option>
          <option value="3">3★ and up</option>
          <option value="4">4★ and up</option>
          <option value="5">5★ only</option>
        </select>
        <small className="field-hint">
          Unrated places are kept — most OpenStreetMap entries have no stars.
        </small>
      </label>

      <label className="field" htmlFor="stay-radius">
        <span className="field-label">Search radius: {radiusKm} km</span>
        <input
          id="stay-radius"
          type="range"
          min="1"
          max="15"
          step="1"
          value={radiusKm}
          onChange={(event) => setRadiusKm(Number(event.target.value))}
        />
      </label>

      <div className="form-row">
        <label className="field" htmlFor="stay-guests">
          <span className="field-label">Guests</span>
          <input
            id="stay-guests"
            type="number"
            min="1"
            max="16"
            value={guests}
            onChange={(event) => setGuests(event.target.value)}
          />
        </label>
        <label className="field" htmlFor="stay-rooms">
          <span className="field-label">Rooms</span>
          <input
            id="stay-rooms"
            type="number"
            min="1"
            max="8"
            value={rooms}
            onChange={(event) => setRooms(event.target.value)}
          />
        </label>
      </div>
    </>
  );

  return (
    <section className="panel">
      <header className="panel-head">
        <div>
          <h2 className="section-title">Where to stay</h2>
          <p className="section-hint">
            Stays near each day&rsquo;s cluster of stops. The &ldquo;best
            base&rdquo; is whichever one leaves you the least travelling to the
            places you are actually visiting.
          </p>
        </div>
      </header>

      <div className="card stay-controls">
        <div className="form-row">
          <label className="field field-grow" htmlFor="stay-scope">
            <span className="field-label">Staying for</span>
            <select
              id="stay-scope"
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            >
              {scopes.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field field-inline" htmlFor="stay-sort">
            <span className="field-label">Sort by</span>
            <select
              id="stay-sort"
              value={sort}
              onChange={(event) => setSort(event.target.value)}
            >
              {SORTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          {isMobile ? (
            <FilterShell
              title="Filters"
              isMobile
              open={sheetOpen}
              onOpen={() => setSheetOpen(true)}
              onClose={() => setSheetOpen(false)}
            >
              {filterControls}
            </FilterShell>
          ) : null}
        </div>

        <p className="stay-dates">
          {target.checkIn} → {target.checkOut}
          {result?.nights ? ` · ${result.nights} night${result.nights === 1 ? '' : 's'}` : ''}
        </p>
      </div>

      <Toast message={error} onDismiss={() => setError('')} />

      {result?.bestBase ? (
        <div className="card best-base-card">
          <h3 className="subsection-title">
            <span aria-hidden="true">📍 </span>
            Best base: {result.bestBase.name}
          </h3>
          <p>{result.bestBase.reasonText}</p>
          <div className="best-base-stats">
            <span>
              <strong>
                {Number.isFinite(result.bestBase.pricePerNight)
                  ? formatMoney(result.bestBase.pricePerNight)
                  : '—'}
              </strong>{' '}
              per night
            </span>
            <span>
              <strong>{result.bestBase.commuteKm} km</strong> total travel to stops
            </span>
            <SourceBadge
              source={result.bestBase.source}
              basis={result.bestBase.priceBasis}
              size="small"
            />
          </div>
          {onSelectStay ? (
            <button
              type="button"
              className={
                selectedStay?.id === result.bestBase.id
                  ? 'btn-secondary is-active'
                  : 'btn-secondary'
              }
              onClick={() => onSelectStay(result.bestBase)}
              aria-pressed={selectedStay?.id === result.bestBase.id}
            >
              {selectedStay?.id === result.bestBase.id
                ? '✓ Using this for cost estimates'
                : 'Use this for cost estimates'}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="stay-layout">
        {!isMobile ? (
          <aside className="filter-column" aria-label="Stay filters">
            {filterControls}
          </aside>
        ) : null}

        <div className="stay-results">
          <div className="card stay-map-card">
            <StayMap
              hotels={hotels}
              stops={target.stops}
              bestBaseId={bestBaseId}
              focused={focused}
            />
          </div>

          {loading ? <OfferSkeletons count={4} label="Finding stays…" /> : null}

          {!loading && result ? (
            <>
              <div className="result-meta">
                <p>
                  <strong>{result.counts.returned}</strong> of{' '}
                  {result.counts.beforeFilters} stay
                  {result.counts.beforeFilters === 1 ? '' : 's'} within{' '}
                  {radiusKm} km
                </p>
                <div className="source-row">
                  {result.sources.hasMock ? <SourceBadge source="mock" size="small" /> : null}
                  {result.sources.hasEstimate ? (
                    <SourceBadge source="estimate" size="small" />
                  ) : null}
                </div>
              </div>

              <p className="degraded-note">{result.disclaimer}</p>

              {hotels.length ? (
                <div className="hotel-list">
                  {hotels.map((hotel) => (
                    <div className="hotel-wrap" key={hotel.id}>
                      <HotelCard
                        hotel={hotel}
                        isBestBase={hotel.id === bestBaseId}
                        compared={comparedIds.has(hotel.id)}
                        compareDisabled={compare.length >= COMPARE_LIMIT}
                        onToggleCompare={toggleCompare}
                        onFocusMap={setFocused}
                      />
                      {onSelectStay ? (
                        <button
                          type="button"
                          className={
                            selectedStay?.id === hotel.id
                              ? 'btn-secondary btn-small is-active'
                              : 'btn-secondary btn-small'
                          }
                          onClick={() => onSelectStay(hotel)}
                          aria-pressed={selectedStay?.id === hotel.id}
                        >
                          {selectedStay?.id === hotel.id
                            ? '✓ Using this for cost estimates'
                            : 'Use this for cost estimates'}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="No stays matched">
                  {result.counts.beforeFilters > 0
                    ? 'Some were found but filtered out. Try relaxing the star or tier filters.'
                    : 'Nothing was found in this area. Try a wider search radius, or search the booking sites directly.'}
                </EmptyState>
              )}

              {result.links?.length ? (
                <div className="handoff-section">
                  <h3 className="subsection-title">Search the booking sites</h3>
                  <div className="handoff-list">
                    {result.links.map((link) => (
                      <a
                        key={link.id}
                        className="handoff-card"
                        href={link.deepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span className="handoff-name">{link.label}</span>
                        <span className="handoff-note">
                          {link.prefilled
                            ? 'Dates and place pre-filled'
                            : 'Their home page'}
                          <span aria-hidden="true"> ↗</span>
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              ) : null}

              <PriceDisclaimer>
                Nightly rates here are estimates, never quotes. Check the real
                price on the provider site.
              </PriceDisclaimer>
              <AffiliateNotice show={result.affiliate} />
              <ProviderStatus providers={result.providers} />
            </>
          ) : null}
        </div>
      </div>

      <CompareDrawer
        items={compare}
        kind="hotel"
        onRemove={toggleCompare}
        onClear={() => setCompare([])}
      />
    </section>
  );
}
