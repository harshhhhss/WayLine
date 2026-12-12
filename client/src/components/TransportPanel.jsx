/**
 * "Getting there" - search, sort, filter and compare transport.
 *
 * Also serves the travel legs of a multi-city trip: the same search, with the
 * from/to prefilled from the leg.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { searchTransport } from '../api.js';
import { formatMinutes, formatMoney, todayISO } from '../dayColors.js';
import useMediaQuery from '../hooks/useMediaQuery.js';

import OfferCard, { HandoffCard } from './OfferCard.jsx';
import CompareDrawer, { COMPARE_LIMIT } from './CompareDrawer.jsx';
import SourceBadge, { AffiliateNotice, PriceDisclaimer } from './SourceBadge.jsx';
import {
  EmptyState,
  OfferSkeletons,
  ProviderStatus,
  Toast,
} from './Feedback.jsx';
import { FilterShell } from './BottomSheet.jsx';

const MODES = [
  { value: 'train', label: 'Train' },
  { value: 'bus', label: 'Bus' },
  { value: 'flight', label: 'Flight' },
];

const SORTS = [
  { value: 'best', label: 'Best value' },
  { value: 'cheapest', label: 'Cheapest' },
  { value: 'fastest', label: 'Fastest' },
];

const WINDOWS = [
  { value: '', label: 'Any time', from: '', to: '' },
  { value: 'morning', label: 'Morning (05–12)', from: '05:00', to: '12:00' },
  { value: 'afternoon', label: 'Afternoon (12–18)', from: '12:00', to: '18:00' },
  { value: 'evening', label: 'Evening (18–24)', from: '18:00', to: '23:59' },
  { value: 'overnight', label: 'Overnight (20–06)', from: '20:00', to: '06:00' },
];

export default function TransportPanel({
  defaultFrom = '',
  defaultTo = '',
  defaultDate = '',
  passengers = 1,
  fromPoint = null,
  toPoint = null,
  title = 'Getting there',
  subtitle,
  onSelectOffer,
  selectedOfferId,
}) {
  const isMobile = useMediaQuery('(max-width: 860px)');

  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [date, setDate] = useState(defaultDate || todayISO());
  const [modes, setModes] = useState(['train', 'bus']);
  const [sort, setSort] = useState('best');
  const [maxPrice, setMaxPrice] = useState('');
  const [timeWindow, setTimeWindow] = useState('');

  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [compare, setCompare] = useState([]);
  const [touched, setTouched] = useState(false);

  // Keep the form in step when the parent switches to a different leg.
  useEffect(() => {
    setFrom(defaultFrom);
    setTo(defaultTo);
    if (defaultDate) setDate(defaultDate);
    setResult(null);
    setCompare([]);
    setError('');
  }, [defaultFrom, defaultTo, defaultDate]);

  const windowChoice = WINDOWS.find((w) => w.value === timeWindow) ?? WINDOWS[0];

  const canSearch =
    from.trim().length >= 2 &&
    to.trim().length >= 2 &&
    from.trim().toLowerCase() !== to.trim().toLowerCase() &&
    Boolean(date) &&
    modes.length > 0;

  const runSearch = useCallback(
    async (override = {}) => {
      setLoading(true);
      setError('');
      try {
        const payload = {
          from: from.trim(),
          to: to.trim(),
          date,
          modes,
          passengers,
          sort,
          maxPrice: maxPrice === '' ? null : Number(maxPrice),
          departFrom: windowChoice.from,
          departTo: windowChoice.to,
          ...override,
        };

        // Coordinates let the mock provider produce plausible durations and
        // give the user a real straight-line distance.
        if (fromPoint && toPoint) {
          payload.fromLat = fromPoint.lat;
          payload.fromLng = fromPoint.lng;
          payload.toLat = toPoint.lat;
          payload.toLng = toPoint.lng;
        }

        setResult(await searchTransport(payload));
      } catch (err) {
        setError(err.message);
        setResult(null);
      } finally {
        setLoading(false);
      }
    },
    [from, to, date, modes, passengers, sort, maxPrice, windowChoice, fromPoint, toPoint]
  );

  // Re-run when a sort or filter changes, but only after a first search.
  useEffect(() => {
    if (!result && !touched) return;
    if (!canSearch) return;
    runSearch();
    // runSearch already closes over every input we care about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, maxPrice, timeWindow, modes.join(',')]);

  function toggleMode(value) {
    setModes((current) => {
      const next = current.includes(value)
        ? current.filter((m) => m !== value)
        : [...current, value];
      // Never leave zero modes selected - the search would be meaningless.
      return next.length ? next : current;
    });
  }

  function toggleCompare(offer) {
    setCompare((current) => {
      const exists = current.some((item) => item.id === offer.id);
      if (exists) return current.filter((item) => item.id !== offer.id);
      if (current.length >= COMPARE_LIMIT) return current;
      return [...current, offer];
    });
  }

  function handleSubmit(event) {
    event.preventDefault();
    setTouched(true);
    if (canSearch) runSearch();
  }

  const offers = result?.offers ?? [];
  const comparedIds = useMemo(
    () => new Set(compare.map((item) => item.id)),
    [compare]
  );

  const filtersApplied =
    maxPrice !== '' || timeWindow !== '' || modes.length < MODES.length;

  const filterControls = (
    <>
      <fieldset className="field">
        <legend className="field-label">Mode</legend>
        <div className="chips">
          {MODES.map((mode) => {
            const active = modes.includes(mode.value);
            return (
              <button
                key={mode.value}
                type="button"
                className={active ? 'chip is-active' : 'chip'}
                aria-pressed={active}
                onClick={() => toggleMode(mode.value)}
              >
                {mode.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <label className="field" htmlFor="transport-window">
        <span className="field-label">Departure window</span>
        <select
          id="transport-window"
          value={timeWindow}
          onChange={(event) => setTimeWindow(event.target.value)}
        >
          {WINDOWS.map((w) => (
            <option key={w.value} value={w.value}>
              {w.label}
            </option>
          ))}
        </select>
      </label>

      <label className="field" htmlFor="transport-maxprice">
        <span className="field-label">Max price per person (₹)</span>
        <input
          id="transport-maxprice"
          type="number"
          min="0"
          step="100"
          inputMode="numeric"
          placeholder="Any"
          value={maxPrice}
          onChange={(event) => setMaxPrice(event.target.value)}
        />
        <small className="field-hint">
          Services whose fare we do not know are always kept.
        </small>
      </label>
    </>
  );

  return (
    /*
     * `wl-panel` is a scoping hook, not a style in itself.
     *
     * This component's markup uses generic legacy class names - `.panel`,
     * `.field`, `.btn-primary` - that are shared with the stay and review
     * panels. Restyling those globally would silently redesign three
     * screens at once; restyling them under this one class redesigns the
     * one that was asked for. See styles/panel.css.
     *
     * Deliberately the ONLY change to this file: every handler, every
     * piece of state and every existing test is untouched.
     */
    <section className="panel wl-panel" data-testid="transport-panel">
      <header className="panel-head">
        <div>
          <h2 className="section-title">{title}</h2>
          {subtitle ? <p className="section-hint">{subtitle}</p> : null}
        </div>
      </header>

      <form className="card form transport-form" onSubmit={handleSubmit} noValidate>
        <div className="form-row">
          <label className="field field-grow" htmlFor="transport-from">
            <span className="field-label">From</span>
            <input
              id="transport-from"
              type="text"
              placeholder="Delhi"
              value={from}
              autoComplete="off"
              maxLength={120}
              onChange={(event) => setFrom(event.target.value)}
              disabled={loading}
            />
          </label>

          <label className="field field-grow" htmlFor="transport-to">
            <span className="field-label">To</span>
            <input
              id="transport-to"
              type="text"
              placeholder="Jaipur"
              value={to}
              autoComplete="off"
              maxLength={120}
              onChange={(event) => setTo(event.target.value)}
              disabled={loading}
            />
          </label>

          <label className="field field-date" htmlFor="transport-date">
            <span className="field-label">Date</span>
            <input
              id="transport-date"
              type="date"
              value={date}
              min={todayISO()}
              onChange={(event) => setDate(event.target.value)}
              disabled={loading}
            />
          </label>
        </div>

        {touched && !canSearch ? (
          <p className="field-error" role="alert">
            Enter two different places, a date, and at least one mode.
          </p>
        ) : null}

        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={loading || !canSearch}>
            {loading ? (
              <>
                <span className="spinner" aria-hidden="true" />
                Searching…
              </>
            ) : (
              'Search'
            )}
          </button>

          <label className="field field-inline" htmlFor="transport-sort">
            <span className="field-label">Sort by</span>
            <select
              id="transport-sort"
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              disabled={loading}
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
              title={filtersApplied ? 'Filters (on)' : 'Filters'}
              isMobile
              open={sheetOpen}
              onOpen={() => setSheetOpen(true)}
              onClose={() => setSheetOpen(false)}
            >
              {filterControls}
            </FilterShell>
          ) : null}
        </div>
      </form>

      <div className="transport-layout">
        {!isMobile ? (
          <aside className="filter-column" aria-label="Filters">
            {filterControls}
          </aside>
        ) : null}

        <div className="transport-results">
          <Toast message={error} onDismiss={() => setError('')} />

          {loading ? <OfferSkeletons count={4} label="Searching services…" /> : null}

          {!loading && result ? (
            <>
              <div className="result-meta">
                <p>
                  <strong>{result.counts.returned}</strong> of{' '}
                  {result.counts.beforeFilters} option
                  {result.counts.beforeFilters === 1 ? '' : 's'}
                  {result.distanceKm ? ` · about ${result.distanceKm} km apart` : ''}
                </p>
                <div className="source-row">
                  {result.sources.hasLive ? <SourceBadge source="live" size="small" /> : null}
                  {result.sources.hasEstimate ? (
                    <SourceBadge source="estimate" size="small" />
                  ) : null}
                  {result.sources.hasMock ? <SourceBadge source="mock" size="small" /> : null}
                </div>
              </div>

              {!result.sources.hasLive && offers.length ? (
                <p className="degraded-note">
                  No live results — showing{' '}
                  {result.sources.hasMock ? 'sample data' : 'estimates'}. These
                  are not quotes.
                </p>
              ) : null}

              {offers.length ? (
                <div className="offer-list">
                  {offers.map((offer) => (
                    <div
                      key={offer.id}
                      className={
                        selectedOfferId === offer.id
                          ? 'offer-wrap is-selected'
                          : 'offer-wrap'
                      }
                    >
                      <OfferCard
                        offer={offer}
                        compared={comparedIds.has(offer.id)}
                        compareDisabled={compare.length >= COMPARE_LIMIT}
                        onToggleCompare={toggleCompare}
                      />
                      {onSelectOffer ? (
                        <button
                          type="button"
                          className={
                            selectedOfferId === offer.id
                              ? 'btn-secondary btn-small is-active'
                              : 'btn-secondary btn-small'
                          }
                          onClick={() => onSelectOffer(offer)}
                          aria-pressed={selectedOfferId === offer.id}
                        >
                          {selectedOfferId === offer.id
                            ? '✓ Using this for cost estimates'
                            : 'Use this for cost estimates'}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="Nothing matched those filters">
                  {result.counts.beforeFilters > 0
                    ? `${result.counts.beforeFilters} service${
                        result.counts.beforeFilters === 1 ? '' : 's'
                      } were found but filtered out. Try widening the price cap or the departure window.`
                    : 'No provider returned a service for this route and date. You can still search the booking sites directly below.'}
                </EmptyState>
              )}

              {result.links?.length ? (
                <div className="handoff-section">
                  <h3 className="subsection-title">Search the booking sites</h3>
                  <div className="handoff-list">
                    {result.links.map((link) => (
                      <HandoffCard key={link.id} link={link} />
                    ))}
                  </div>
                </div>
              ) : null}

              <PriceDisclaimer />
              <AffiliateNotice show={result.affiliate} />
              <ProviderStatus providers={result.providers} />
            </>
          ) : null}

          {!loading && !result && !error ? (
            <EmptyState title="Search for a way to get there">
              Enter your origin and travel date above. We compare trains and
              buses, then hand you off to the provider to book.
            </EmptyState>
          ) : null}
        </div>
      </div>

      <CompareDrawer
        items={compare}
        kind="transport"
        onRemove={toggleCompare}
        onClear={() => setCompare([])}
      />
    </section>
  );
}

/** Compact summary of a chosen offer, for the review step. */
export function ChosenOffer({ offer, label }) {
  if (!offer) return null;
  return (
    <div className="chosen-offer">
      <span className="chosen-label">{label}</span>
      <strong>{offer.name}</strong>
      <span>
        {offer.operator} · {offer.mode}
        {offer.durationMin ? ` · ${formatMinutes(offer.durationMin)}` : ''}
      </span>
      <span className="chosen-price">
        {Number.isFinite(offer.priceINR) ? formatMoney(offer.priceINR) : '—'}
        <SourceBadge source={offer.source} size="small" />
      </span>
    </div>
  );
}
