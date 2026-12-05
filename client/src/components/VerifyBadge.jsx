/**
 * Whether a place was actually found in the gazetteer.
 *
 * The model invents places that sound real. This badge is the only thing
 * standing between "Gemini said so" and the user believing a temple exists, so
 * it never softens an unconfirmed result into something reassuring.
 */

const VARIANTS = {
  confirmed: {
    label: 'Verified',
    symbol: '✓',
    className: 'verify-badge is-confirmed',
    title: 'Found in OpenStreetMap at the coordinates the model gave.',
  },
  corrected: {
    label: 'Location fixed',
    symbol: '✎',
    className: 'verify-badge is-corrected',
    title:
      'Found in OpenStreetMap, but somewhere else - the coordinates were ' +
      'corrected before the day was planned.',
  },
  unconfirmed: {
    label: 'Unverified',
    symbol: '?',
    className: 'verify-badge is-unconfirmed',
    title:
      'No OpenStreetMap entry matched this name near your destination. It may ' +
      'not exist, or may be named differently. Check before you go.',
  },
  unchecked: {
    label: 'Not checked',
    symbol: '—',
    className: 'verify-badge is-unchecked',
    title:
      'The geocoder could not be reached, so this place was never checked ' +
      'either way.',
  },
};

export default function VerifyBadge({ geo, size = 'normal' }) {
  const status = geo?.status;
  if (!status) return null;

  const variant = VARIANTS[status];
  if (!variant) return null;

  // Spell out the correction distance - "fixed by 24.6 km" is a different
  // claim from "fixed by 200 m", and the user deserves to see which.
  const detail =
    status === 'corrected' && Number.isFinite(geo.movedKm)
      ? ` Moved ${geo.movedKm} km.`
      : '';

  const matched =
    geo.matchedName && geo.matchedName !== ''
      ? ` Matched "${geo.matchedName}".`
      : '';

  return (
    <span
      className={`${variant.className}${size === 'small' ? ' is-small' : ''}`}
      title={`${variant.title}${detail}${matched}`}
    >
      <span aria-hidden="true">{variant.symbol}</span> {variant.label}
    </span>
  );
}

/**
 * The trip-wide tally, so "how much of this is real?" has a visible answer
 * rather than needing a per-stop audit.
 */
export function VerifySummary({ stats }) {
  if (!stats?.total) return null;

  const { total, confirmed, corrected, unconfirmed, unchecked, verified } = stats;
  const allGood = verified === total;

  return (
    <div className={allGood ? 'verify-summary' : 'verify-summary has-gaps'}>
      <strong>
        {verified} of {total} places verified
      </strong>
      <span className="verify-breakdown">
        {confirmed} confirmed
        {corrected ? ` · ${corrected} location-corrected` : ''}
        {unconfirmed ? ` · ${unconfirmed} unverified` : ''}
        {unchecked ? ` · ${unchecked} not checked` : ''}
      </span>
      {unconfirmed > 0 ? (
        <span className="verify-warning">
          Unverified places could not be found in OpenStreetMap. Check they
          exist before relying on them.
        </span>
      ) : null}
      {unchecked > 0 ? (
        <span className="verify-warning">
          Some places were never checked because the geocoder could not be
          reached. That is not the same as them being wrong — or right.
        </span>
      ) : null}
    </div>
  );
}
