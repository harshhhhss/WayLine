/**
 * The badge that says how much a number is worth.
 *
 * This is the most important component in the app. Every price and time the
 * user sees sits next to one of these, because the difference between a live
 * quote and invented sample data is the difference between a useful tool and a
 * misleading one.
 */

const VARIANTS = {
  live: {
    label: 'Live',
    title: 'A real quote from the provider, fetched just now.',
    className: 'source-badge is-live',
  },
  estimate: {
    label: 'Estimate',
    title:
      'Our own estimate, not a quote from the provider. Confirm the real price before booking.',
    className: 'source-badge is-estimate',
  },
  mock: {
    label: 'Sample data',
    title:
      'Invented sample data - this is not a real service or a real price. Configure a provider to see real results.',
    className: 'source-badge is-mock',
  },
};

export default function SourceBadge({ source, basis, size = 'normal' }) {
  const variant = VARIANTS[source] ?? VARIANTS.estimate;
  const title = basis ? `${variant.title} (${basis})` : variant.title;

  return (
    <span
      className={`${variant.className}${size === 'small' ? ' is-small' : ''}`}
      title={title}
    >
      {variant.label}
    </span>
  );
}

/**
 * The standing warning that belongs under any list of offers. Every offer card
 * carries its own badge; this says the thing that is true of all of them.
 */
export function PriceDisclaimer({ children }) {
  return (
    <p className="price-disclaimer">
      <span aria-hidden="true">⚠ </span>
      {children ??
        'Prices and availability may change. Confirm on the provider site before you pay.'}
    </p>
  );
}

/** Shown when an affiliate id is configured. */
export function AffiliateNotice({ show }) {
  if (!show) return null;
  return (
    <p className="affiliate-notice">
      Some links are affiliate links — we may earn a commission if you book
      through them. It costs you nothing extra and does not affect the ranking
      above.
    </p>
  );
}
