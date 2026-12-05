/**
 * What the trip costs, per person and in total, with a budget bar.
 *
 * Every bucket shows its own source badge. A total assembled from three
 * estimates and one sample figure is not a price, and this component is built
 * so the user cannot miss that.
 */

import { formatMoney } from '../dayColors.js';
import SourceBadge from './SourceBadge.jsx';

const BUCKET_LABELS = {
  transport: 'Transport',
  stay: 'Stay',
  activities: 'Activities',
  food: 'Food',
};

const BUCKET_COLORS = {
  transport: '#2563eb',
  stay: '#7c3aed',
  activities: '#059669',
  food: '#d97706',
};

export default function CostSummary({ cost, onSetBudget, budgetPerPerson }) {
  if (!cost) return null;

  const { buckets, perPerson, total, travellers, budget } = cost;
  const maxBucket = Math.max(...buckets.map((b) => b.perPerson), 1);

  return (
    <section className="card cost-summary">
      <header className="cost-head">
        <div>
          <h3 className="section-title">Trip cost</h3>
          <p className="section-hint">
            {travellers === 1
              ? 'For one traveller.'
              : `For ${travellers} travellers, ${cost.days} day${
                  cost.days === 1 ? '' : 's'
                }.`}
          </p>
        </div>
        <div className="cost-totals">
          <div className="cost-total-block">
            <span className="cost-total-label">Per person</span>
            <span className="cost-total-value">{formatMoney(perPerson)}</span>
          </div>
          <div className="cost-total-block">
            <span className="cost-total-label">Total</span>
            <span className="cost-total-value is-grand">{formatMoney(total)}</span>
          </div>
          <SourceBadge source={cost.source ?? 'estimate'} />
        </div>
      </header>

      <ul className="cost-buckets">
        {buckets.map((bucket) => (
          <li className="cost-bucket" key={bucket.key}>
            <div className="cost-bucket-head">
              <span className="cost-bucket-name">
                <span
                  className="cost-swatch"
                  style={{ background: BUCKET_COLORS[bucket.key] }}
                  aria-hidden="true"
                />
                {BUCKET_LABELS[bucket.key] ?? bucket.key}
              </span>
              <span className="cost-bucket-figures">
                <strong>{formatMoney(bucket.perPerson)}</strong>
                <span className="cost-bucket-each"> each</span>
                {travellers > 1 ? (
                  <span className="cost-bucket-total">
                    {' '}
                    · {formatMoney(bucket.total)} total
                  </span>
                ) : null}
                {bucket.source ? (
                  <SourceBadge source={bucket.source} size="small" />
                ) : (
                  <span className="tag tag-muted">Not chosen yet</span>
                )}
              </span>
            </div>

            <div
              className="cost-bar"
              role="img"
              aria-label={`${BUCKET_LABELS[bucket.key]}: ${formatMoney(
                bucket.perPerson
              )} per person`}
            >
              <span
                className="cost-bar-fill"
                style={{
                  width: `${(bucket.perPerson / maxBucket) * 100}%`,
                  background: BUCKET_COLORS[bucket.key],
                }}
              />
            </div>

            <p className="cost-bucket-basis">{bucket.basis}</p>
          </li>
        ))}
      </ul>

      {/* ----------------------------- budget ----------------------------- */}
      <div className="budget-block">
        <label className="field" htmlFor="budget-cap">
          <span className="field-label">Your budget per person (₹)</span>
          <input
            id="budget-cap"
            type="number"
            min="0"
            step="1000"
            inputMode="numeric"
            placeholder="No budget set"
            value={budgetPerPerson ?? ''}
            onChange={(event) =>
              onSetBudget(event.target.value === '' ? null : Number(event.target.value))
            }
          />
        </label>

        {budget ? (
          <div className={budget.overBudget ? 'budget-meter is-over' : 'budget-meter'}>
            <div
              className="budget-bar"
              role="progressbar"
              aria-valuenow={Math.min(100, Math.round(budget.usedPercent ?? 0))}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Budget used"
            >
              <span
                className="budget-bar-fill"
                style={{ width: `${Math.min(100, budget.usedPercent ?? 100)}%` }}
              />
              {budget.overBudget ? <span className="budget-bar-over" /> : null}
            </div>

            <p className="budget-text">
              {budget.overBudget ? (
                <strong className="budget-over-text">
                  <span aria-hidden="true">⚠ </span>
                  Over budget by {formatMoney(budget.overBy)} per person
                </strong>
              ) : (
                <>
                  {formatMoney(budget.usedPercent === null ? 0 : budget.usedPerPerson)}{' '}
                  of {formatMoney(budget.perPerson)} used
                  {budget.usedPercent !== null ? ` (${budget.usedPercent}%)` : ''} ·{' '}
                  <strong>{formatMoney(budget.remainingPerPerson)}</strong> left
                </>
              )}
            </p>

            {budget.overBudget ? (
              <p className="budget-advice">
                Try a cheaper transport option, a budget-tier stay, a shorter
                trip, or a relaxed pace with fewer paid attractions.
              </p>
            ) : null}
          </div>
        ) : (
          <p className="section-hint">
            Set a budget to see how this trip measures up against it.
          </p>
        )}
      </div>

      <p className="price-disclaimer">
        <span aria-hidden="true">⚠ </span>
        {cost.disclaimer}
      </p>
    </section>
  );
}
