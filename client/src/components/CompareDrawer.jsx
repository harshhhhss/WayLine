/**
 * Side-by-side comparison of up to three picks.
 *
 * A drawer rather than a modal: the user is still choosing, so the list must
 * stay visible and scrollable behind it. It only exists while something is
 * selected, and announces itself politely when it appears.
 */

import {
  formatClock,
  formatMinutes,
  formatMoney,
  isNextDay,
} from '../dayColors.js';
import SourceBadge from './SourceBadge.jsx';

export const COMPARE_LIMIT = 3;

/** Mark the best (lowest) value in a row, when there is a clear winner. */
function bestIndex(values) {
  const numeric = values.map((v) => (Number.isFinite(v) ? v : Infinity));
  const min = Math.min(...numeric);
  if (!Number.isFinite(min)) return -1;
  // No winner if several share the minimum.
  return numeric.filter((v) => v === min).length === 1
    ? numeric.indexOf(min)
    : -1;
}

function Row({ label, values, render, highlight = false }) {
  const winner = highlight ? bestIndex(values) : -1;

  return (
    <tr>
      <th scope="row">{label}</th>
      {values.map((value, i) => (
        <td key={i} className={i === winner ? 'is-best' : undefined}>
          {render ? render(value) : (value ?? '—')}
          {i === winner ? (
            <span className="best-flag" title="Best of the compared options">
              {' '}
              ✓
            </span>
          ) : null}
        </td>
      ))}
    </tr>
  );
}

export default function CompareDrawer({ items, kind, onRemove, onClear }) {
  if (!items?.length) return null;

  const isTransport = kind === 'transport';

  return (
    <aside className="compare-drawer" role="region" aria-label="Comparison">
      <div className="compare-head">
        <h3>
          Comparing {items.length} of {COMPARE_LIMIT}
        </h3>
        <button type="button" className="btn-text" onClick={onClear}>
          Clear all
        </button>
      </div>

      <div className="compare-scroll">
        <table className="compare-table">
          <caption className="sr-only">
            {isTransport ? 'Transport options' : 'Stays'} compared side by side
          </caption>
          <thead>
            <tr>
              <td />
              {items.map((item) => (
                <th scope="col" key={item.id}>
                  <span className="compare-title">{item.name}</span>
                  <button
                    type="button"
                    className="compare-remove"
                    onClick={() => onRemove(item)}
                    aria-label={`Remove ${item.name} from the comparison`}
                  >
                    ✕
                  </button>
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {isTransport ? (
              <>
                <Row
                  label="Price (per person)"
                  values={items.map((i) => i.priceINR)}
                  render={(v) => (Number.isFinite(v) ? formatMoney(v) : 'Unknown')}
                  highlight
                />
                <Row
                  label="Journey time"
                  values={items.map((i) => i.durationMin)}
                  render={(v) => (Number.isFinite(v) ? formatMinutes(v) : '—')}
                  highlight
                />
                <Row
                  label="Departs"
                  values={items.map((i) => i.departTime)}
                  render={(v) => formatClock(v) || '—'}
                />
                <Row
                  label="Arrives"
                  values={items.map((i) => i)}
                  render={(i) =>
                    `${formatClock(i.arriveTime) || '—'}${
                      isNextDay(i.departTime, i.arriveTime) ? ' (+1 day)' : ''
                    }`
                  }
                />
                <Row label="Mode" values={items.map((i) => i.mode)} />
                <Row label="Class" values={items.map((i) => i.class)} />
                <Row
                  label="Seats left"
                  values={items.map((i) => i.seatsLeft)}
                  render={(v) => (Number.isFinite(v) ? String(v) : 'Not reported')}
                />
              </>
            ) : (
              <>
                <Row
                  label="Per night"
                  values={items.map((i) => i.pricePerNight)}
                  render={(v) => (Number.isFinite(v) ? formatMoney(v) : 'Unknown')}
                  highlight
                />
                <Row
                  label="Travel to stops"
                  values={items.map((i) => i.commuteKm)}
                  render={(v) => (Number.isFinite(v) ? `${v} km` : '—')}
                  highlight
                />
                <Row
                  label="Stars"
                  values={items.map((i) => i.stars)}
                  render={(v) => (Number.isFinite(v) ? `${v}★` : 'Unrated')}
                />
                <Row
                  label="Average distance"
                  values={items.map((i) => i.avgKm)}
                  render={(v) => (Number.isFinite(v) ? `${v} km` : '—')}
                />
                <Row
                  label="Amenities"
                  values={items.map((i) => i.amenities)}
                  render={(v) => (v?.length ? v.join(', ') : 'None listed')}
                />
              </>
            )}

            <Row
              label="Data source"
              values={items.map((i) => i)}
              render={(i) => <SourceBadge source={i.source} size="small" />}
            />

            <tr>
              <th scope="row">Book</th>
              {items.map((item) => (
                <td key={item.id}>
                  <a
                    className="btn-secondary btn-small"
                    href={item.deepLink || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open
                    <span aria-hidden="true"> ↗</span>
                  </a>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <p className="compare-note">
        A ✓ marks the best of the options you selected, not the best available.
        Estimated figures are not quotes.
      </p>
    </aside>
  );
}
