/**
 * The Wayline mark.
 *
 * An original drawing: a route climbing left to right through three
 * waypoints. The first two are hollow rings — places already passed or
 * merely planned — and the last is solid in the accent colour, the
 * waypoint you are heading for. The line is dashed between the first two
 * and solid into the last, which is the product in one gesture: a plan
 * that firms up as it is verified.
 *
 * Drawn with `currentColor` for the line and rings so it inherits text
 * colour anywhere it is placed, with only the final waypoint taking the
 * accent. No external asset, no font dependency, scales to any size.
 */

export default function Logo({ size = 28, title = 'Wayline', decorative = false }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="wayline-logo"
      role={decorative ? 'presentation' : 'img'}
      aria-hidden={decorative ? 'true' : undefined}
      aria-label={decorative ? undefined : title}
      focusable="false"
    >
      {/* The route: a rising path, dashed where the plan is still soft. */}
      <path
        d="M5.5 24.5C9 24.5 10.5 19 14 19"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeDasharray="0.1 4.2"
        opacity="0.55"
      />
      <path
        d="M14 19c3.6 0 4.2-9.5 12.5-11.5"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
      />

      {/* Waypoint one: start, hollow. */}
      <circle cx="5.5" cy="24.5" r="3.1" stroke="currentColor" strokeWidth="2" />
      {/* Waypoint two: mid-route, hollow. */}
      <circle cx="14" cy="19" r="2.6" stroke="currentColor" strokeWidth="2" />
      {/* Waypoint three: the destination, solid and accented. */}
      <circle cx="26.5" cy="7.5" r="4.2" fill="var(--highlight, #f7ad2e)" />
      <circle
        cx="26.5"
        cy="7.5"
        r="4.2"
        stroke="currentColor"
        strokeWidth="1.5"
        opacity="0.28"
      />
    </svg>
  );
}

/** Mark plus wordmark, for the nav and the landing hero. */
export function Wordmark({ size = 28, tagline = false, as: Tag = 'span' }) {
  return (
    <Tag className="wayline-wordmark">
      <Logo size={size} decorative />
      <span className="wayline-wordmark-text">
        <span className="wayline-name">Wayline</span>
        {tagline ? (
          <span className="wayline-tagline-inline">
            Plan the route. Check the facts.
          </span>
        ) : null}
      </span>
    </Tag>
  );
}
