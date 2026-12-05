/**
 * The bookings checklist.
 *
 * Each row tracks To book / Booked / Skipped, a confirmation number and notes,
 * and the whole list exports to .ics for departures and check-ins.
 *
 * Persistence: MongoDB when the server has it, localStorage otherwise. The
 * default setup has no Mongo, so localStorage is the normal path, not a
 * fallback bolted on - which is why the status line says plainly where the
 * list lives.
 */

import { useEffect, useMemo, useState } from 'react';

import { downloadCalendar, saveBookings } from '../api.js';
import { formatClock, formatDate, formatMoney } from '../dayColors.js';
import useLocalStorage from '../hooks/useLocalStorage.js';
import { KEYS } from '../storage.js';
import { Toast } from './Feedback.jsx';

const STATUSES = [
  { value: 'to_book', label: 'To book' },
  { value: 'booked', label: 'Booked' },
  { value: 'skipped', label: 'Skipped' },
];

const KIND_ICON = { transport: '🚆', stay: '🏨', activity: '🎟', other: '📌' };

/**
 * Build the checklist the trip implies: the chosen travel options and one
 * check-in per city. Existing rows win, so edits are never overwritten when
 * the trip is re-planned.
 */
function deriveItems(trip, chosen, existing) {
  const byId = new Map((existing ?? []).map((item) => [item.id, item]));
  const items = [];

  const keep = (item) => {
    const prior = byId.get(item.id);
    // Preserve everything the traveller typed; refresh what the trip knows.
    return prior
      ? {
          ...item,
          status: prior.status,
          confirmation: prior.confirmation,
          notes: prior.notes,
        }
      : item;
  };

  // Travel into the trip, plus each intercity leg the user picked an offer for.
  for (const [key, offer] of Object.entries(chosen ?? {})) {
    if (!offer) continue;
    items.push(
      keep({
        id: `transport-${key}`,
        kind: 'transport',
        status: 'to_book',
        title: `${offer.name} (${offer.operator})`,
        provider: offer.provider ?? '',
        confirmation: '',
        notes: '',
        priceINR: Number.isFinite(offer.priceINR) ? offer.priceINR : null,
        start: offer.departTime ?? '',
        end: offer.arriveTime ?? '',
        date: (offer.departTime ?? '').slice(0, 10),
        location: key === 'inbound' ? (trip?.origin ?? '') : '',
        deepLink: offer.deepLink ?? '',
      })
    );
  }

  // One check-in per city, on the day the user arrives there.
  for (const city of trip?.cities ?? []) {
    const stay = chosen?.[`stay-${city.index}`] ?? chosen?.stay;
    items.push(
      keep({
        id: `stay-${city.index}`,
        kind: 'stay',
        status: 'to_book',
        title: stay?.name
          ? `${stay.name} — ${city.name}`
          : `Somewhere to stay in ${city.name}`,
        provider: stay?.provider ?? '',
        confirmation: '',
        notes: '',
        priceINR: Number.isFinite(stay?.pricePerNight) ? stay.pricePerNight : null,
        start: '',
        end: '',
        date: city.startDate ?? '',
        location: city.name,
        deepLink: stay?.deepLink ?? '',
      })
    );
  }

  return items;
}

export default function BookingsChecklist({ trip, chosen }) {
  const storageKey = KEYS.bookings(trip?.id ?? trip?.destination ?? 'draft');
  const [stored, setStored] = useLocalStorage(storageKey, []);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState('');

  const canPersistServerSide = Boolean(trip?.id && trip?.meta?.saved);

  // Re-derive when the trip or the chosen offers change, keeping user edits.
  useEffect(() => {
    setStored((current) => deriveItems(trip, chosen, current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.id, trip?.destination, JSON.stringify(Object.keys(chosen ?? {}))]);

  const items = Array.isArray(stored) ? stored : [];

  const counts = useMemo(
    () => ({
      to_book: items.filter((i) => i.status === 'to_book').length,
      booked: items.filter((i) => i.status === 'booked').length,
      skipped: items.filter((i) => i.status === 'skipped').length,
    }),
    [items]
  );

  function update(id, patch) {
    setStored((current) =>
      (current ?? []).map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
    setSavedNote('');
  }

  async function handleSave() {
    if (!canPersistServerSide) return;
    setSaving(true);
    setError('');
    try {
      await saveBookings(trip.id, items);
      setSavedNote('Saved to the server.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleExport() {
    setError('');
    try {
      await downloadCalendar(trip?.destination ?? 'Trip', items);
    } catch (err) {
      setError(err.message);
    }
  }

  const exportable = items.filter(
    (item) => item.status !== 'skipped' && (item.start || item.date)
  ).length;

  if (!items.length) {
    return (
      <section className="card">
        <h3 className="section-title">Bookings checklist</h3>
        <p className="section-hint">
          Pick a transport option and a stay, and they will appear here to track.
        </p>
      </section>
    );
  }

  return (
    <section className="card bookings">
      <header className="bookings-head">
        <div>
          <h3 className="section-title">Bookings checklist</h3>
          <p className="section-hint">
            {counts.booked} booked · {counts.to_book} to book
            {counts.skipped ? ` · ${counts.skipped} skipped` : ''}
          </p>
        </div>

        <div className="bookings-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={handleExport}
            disabled={!exportable}
            title={
              exportable
                ? 'Download departures and check-ins as a calendar file'
                : 'Checklist items need a time or date before they can be exported'
            }
          >
            <span aria-hidden="true">📅 </span>
            Export .ics
          </button>

          {canPersistServerSide ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={handleSave}
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Save to server'}
            </button>
          ) : null}
        </div>
      </header>

      <p className="persist-note">
        {canPersistServerSide
          ? 'Saved in this browser. Use “Save to server” to store it with the trip.'
          : 'Saved in this browser only — MongoDB is not connected, so there is nowhere else to put it.'}
        {savedNote ? ` ${savedNote}` : ''}
      </p>

      <Toast message={error} onDismiss={() => setError('')} />

      <ul className="booking-list">
        {items.map((item) => (
          <li
            className={`booking-item is-${item.status}`}
            key={item.id}
          >
            <div className="booking-main">
              <span className="booking-icon" aria-hidden="true">
                {KIND_ICON[item.kind] ?? '📌'}
              </span>

              <div className="booking-detail">
                <strong className="booking-title">{item.title}</strong>
                <p className="booking-when">
                  {item.start ? (
                    <>
                      {formatDate(item.start)} at {formatClock(item.start)}
                      {item.end ? ` → ${formatClock(item.end)}` : ''}
                    </>
                  ) : item.date ? (
                    <>Check in {formatDate(item.date)}</>
                  ) : (
                    <span className="booking-nodate">No date yet</span>
                  )}
                  {Number.isFinite(item.priceINR)
                    ? ` · about ${formatMoney(item.priceINR)}`
                    : ''}
                </p>

                {item.deepLink ? (
                  <a
                    className="booking-link"
                    href={item.deepLink}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open the booking site<span aria-hidden="true"> ↗</span>
                  </a>
                ) : null}
              </div>
            </div>

            <div className="booking-controls">
              <fieldset className="booking-status">
                <legend className="sr-only">Status for {item.title}</legend>
                {STATUSES.map((status) => {
                  const id = `${item.id}-${status.value}`;
                  return (
                    <span className="booking-radio" key={status.value}>
                      <input
                        type="radio"
                        id={id}
                        name={`status-${item.id}`}
                        value={status.value}
                        checked={item.status === status.value}
                        onChange={() => update(item.id, { status: status.value })}
                      />
                      <label htmlFor={id}>{status.label}</label>
                    </span>
                  );
                })}
              </fieldset>

              <label className="field" htmlFor={`${item.id}-confirmation`}>
                <span className="field-label">Confirmation number</span>
                <input
                  id={`${item.id}-confirmation`}
                  type="text"
                  placeholder="PNR / booking reference"
                  maxLength={120}
                  value={item.confirmation ?? ''}
                  onChange={(event) =>
                    update(item.id, { confirmation: event.target.value })
                  }
                />
              </label>

              <label className="field" htmlFor={`${item.id}-notes`}>
                <span className="field-label">Notes</span>
                <textarea
                  id={`${item.id}-notes`}
                  rows={2}
                  maxLength={2000}
                  placeholder="Platform, coach, who booked it…"
                  value={item.notes ?? ''}
                  onChange={(event) => update(item.id, { notes: event.target.value })}
                />
              </label>
            </div>
          </li>
        ))}
      </ul>

      <p className="price-disclaimer">
        <span aria-hidden="true">⚠ </span>
        Exported times come from estimated schedules unless you have confirmed
        them with the provider. Check your ticket.
      </p>
    </section>
  );
}
