import { useState } from 'react';

import { todayISO } from '../dayColors.js';

const INTERESTS = [
  'History',
  'Food',
  'Nature',
  'Art & Museums',
  'Nightlife',
  'Shopping',
  'Adventure',
  'Photography',
];

const BUDGETS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const PACES = [
  { value: 'relaxed', label: 'Relaxed', hint: '3 stops / day' },
  { value: 'balanced', label: 'Balanced', hint: '4 stops / day' },
  { value: 'packed', label: 'Packed', hint: '6 stops / day' },
];

const MAX_CITIES = 6;
const MAX_TOTAL_DAYS = 20;

let cityKeySeed = 0;
const nextKey = () => {
  cityKeySeed += 1;
  return `city-${cityKeySeed}`;
};

export default function TripForm({ onSubmit, loading }) {
  // A stable key per row so React does not reuse inputs when rows are removed.
  const [cities, setCities] = useState([{ key: nextKey(), name: '', days: 3 }]);
  const [budget, setBudget] = useState('medium');
  const [pace, setPace] = useState('balanced');
  const [interests, setInterests] = useState(['History', 'Food']);
  const [origin, setOrigin] = useState('');
  const [startDate, setStartDate] = useState('');
  const [travellers, setTravellers] = useState(2);
  const [budgetPerPerson, setBudgetPerPerson] = useState('');
  const [touched, setTouched] = useState(false);

  const totalDays = cities.reduce((sum, city) => sum + (Number(city.days) || 0), 0);

  const namedCities = cities.filter((city) => city.name.trim().length >= 2);
  const firstError =
    namedCities.length === 0
      ? 'Enter at least one destination (2 characters or more).'
      : totalDays > MAX_TOTAL_DAYS
        ? `That is ${totalDays} days. Keep the whole trip to ${MAX_TOTAL_DAYS} days or fewer.`
        : totalDays < 1
          ? 'Each city needs at least one day.'
          : '';

  function updateCity(key, patch) {
    setCities((current) =>
      current.map((city) => (city.key === key ? { ...city, ...patch } : city))
    );
  }

  function addCity() {
    setCities((current) =>
      current.length >= MAX_CITIES
        ? current
        : [...current, { key: nextKey(), name: '', days: 2 }]
    );
  }

  function removeCity(key) {
    setCities((current) =>
      current.length === 1 ? current : current.filter((city) => city.key !== key)
    );
  }

  function moveCity(index, direction) {
    setCities((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function toggleInterest(interest) {
    setInterests((current) =>
      current.includes(interest)
        ? current.filter((item) => item !== interest)
        : [...current, interest]
    );
  }

  function handleSubmit(event) {
    event.preventDefault();
    setTouched(true);
    if (firstError) return;

    onSubmit({
      cities: namedCities.map((city) => ({
        name: city.name.trim(),
        days: Number(city.days),
      })),
      budget,
      pace,
      interests,
      origin: origin.trim(),
      startDate: startDate || '',
      travellers: Number(travellers) || 1,
      budgetPerPerson: budgetPerPerson === '' ? null : Number(budgetPerPerson),
    });
  }

  return (
    <form className="card form" onSubmit={handleSubmit} noValidate>
      <fieldset className="field" disabled={loading}>
        <legend className="field-label">
          Destinations
          {cities.length > 1 ? (
            <span className="field-label-note"> · in the order you will visit</span>
          ) : null}
        </legend>

        <ul className="city-list">
          {cities.map((city, index) => (
            <li className="city-row" key={city.key}>
              <span className="city-index" aria-hidden="true">
                {index + 1}
              </span>

              <label className="field field-grow" htmlFor={`city-name-${city.key}`}>
                <span className="sr-only">City {index + 1} name</span>
                <input
                  id={`city-name-${city.key}`}
                  type="text"
                  placeholder={index === 0 ? 'Jaipur, India' : 'Add another city'}
                  value={city.name}
                  autoComplete="off"
                  maxLength={120}
                  onChange={(event) => updateCity(city.key, { name: event.target.value })}
                  onBlur={() => setTouched(true)}
                />
              </label>

              <label className="field field-days" htmlFor={`city-days-${city.key}`}>
                <span className="sr-only">Days in city {index + 1}</span>
                <input
                  id={`city-days-${city.key}`}
                  type="number"
                  min="1"
                  max="10"
                  value={city.days}
                  onChange={(event) => updateCity(city.key, { days: event.target.value })}
                />
                <span className="field-suffix" aria-hidden="true">
                  days
                </span>
              </label>

              <span className="city-row-actions">
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => moveCity(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${city.name || `city ${index + 1}`} earlier`}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => moveCity(index, 1)}
                  disabled={index === cities.length - 1}
                  aria-label={`Move ${city.name || `city ${index + 1}`} later`}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="btn-icon is-danger"
                  onClick={() => removeCity(city.key)}
                  disabled={cities.length === 1}
                  aria-label={`Remove ${city.name || `city ${index + 1}`}`}
                >
                  ✕
                </button>
              </span>
            </li>
          ))}
        </ul>

        <div className="city-list-foot">
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={addCity}
            disabled={cities.length >= MAX_CITIES}
          >
            + Add a city
          </button>
          <span className="city-total">
            {totalDays} day{totalDays === 1 ? '' : 's'} total
            {cities.length > 1 ? ` across ${cities.length} cities` : ''}
          </span>
        </div>
      </fieldset>

      {touched && firstError ? (
        <p className="field-error" role="alert">
          {firstError}
        </p>
      ) : null}

      <div className="form-row">
        <label className="field field-grow" htmlFor="origin">
          <span className="field-label">
            Travelling from <span className="field-optional">(optional)</span>
          </span>
          <input
            id="origin"
            type="text"
            placeholder="Delhi"
            value={origin}
            autoComplete="off"
            maxLength={120}
            onChange={(event) => setOrigin(event.target.value)}
            disabled={loading}
          />
          <small className="field-hint">Used to search trains and buses there.</small>
        </label>

        <label className="field field-date" htmlFor="start-date">
          <span className="field-label">
            Start date <span className="field-optional">(optional)</span>
          </span>
          <input
            id="start-date"
            type="date"
            value={startDate}
            min={todayISO()}
            onChange={(event) => setStartDate(event.target.value)}
            disabled={loading}
          />
        </label>

        <label className="field field-days" htmlFor="travellers">
          <span className="field-label">Travellers</span>
          <input
            id="travellers"
            type="number"
            min="1"
            max="12"
            value={travellers}
            onChange={(event) => setTravellers(event.target.value)}
            disabled={loading}
          />
        </label>
      </div>

      <div className="form-row">
        <fieldset className="field field-grow" disabled={loading}>
          <legend className="field-label">Budget style</legend>
          <div className="segmented">
            {BUDGETS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={budget === option.value ? 'segment is-active' : 'segment'}
                onClick={() => setBudget(option.value)}
                aria-pressed={budget === option.value}
              >
                {option.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="field field-grow" disabled={loading}>
          <legend className="field-label">Pace</legend>
          <div className="segmented">
            {PACES.map((option) => (
              <button
                key={option.value}
                type="button"
                className={pace === option.value ? 'segment is-active' : 'segment'}
                onClick={() => setPace(option.value)}
                aria-pressed={pace === option.value}
                title={option.hint}
              >
                {option.label}
                <small>{option.hint}</small>
              </button>
            ))}
          </div>
        </fieldset>

        <label className="field field-cap" htmlFor="budget-per-person">
          <span className="field-label">
            Budget cap <span className="field-optional">(₹ / person)</span>
          </span>
          <input
            id="budget-per-person"
            type="number"
            min="0"
            step="1000"
            inputMode="numeric"
            placeholder="None"
            value={budgetPerPerson}
            onChange={(event) => setBudgetPerPerson(event.target.value)}
            disabled={loading}
          />
        </label>
      </div>

      <fieldset className="field" disabled={loading}>
        <legend className="field-label">Interests</legend>
        <div className="chips">
          {INTERESTS.map((interest) => {
            const active = interests.includes(interest);
            return (
              <button
                key={interest}
                type="button"
                className={active ? 'chip is-active' : 'chip'}
                onClick={() => toggleInterest(interest)}
                aria-pressed={active}
              >
                {interest}
              </button>
            );
          })}
        </div>
      </fieldset>

      <button type="submit" className="btn-primary" disabled={loading}>
        {loading ? (
          <>
            <span className="spinner" aria-hidden="true" />
            Planning your trip…
          </>
        ) : (
          'Plan my trip'
        )}
      </button>
    </form>
  );
}
