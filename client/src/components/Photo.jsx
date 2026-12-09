/**
 * A Wikimedia photograph, with its credit attached.
 *
 * ATTRIBUTION IS NOT OPTIONAL. Every photograph here is CC BY or CC BY-SA,
 * which obliges us to name the author and the licence wherever we publish the
 * image. So the credit is rendered by this component rather than left to each
 * caller to remember - a page cannot show one of these pictures without also
 * showing who took it. `Attribution` is exported separately only for the case
 * where the credit has to sit outside the image's own stacking context; it is
 * never a way to opt out.
 *
 * THE FALLBACK MATTERS MORE THAN THE PHOTOGRAPH. Wikimedia is a free service
 * we are a guest of, there is no photograph for every place, and some files
 * are non-free and get rejected upstream. So "no image" is a normal state,
 * not an error: it renders a flat brand-coloured block of exactly the same
 * shape, and the layout does not move. The page has to look deliberate with
 * every single image missing.
 *
 * LAYOUT STABILITY. The width and height from the manifest are set as
 * attributes and the box carries an explicit aspect ratio, so the space is
 * reserved before the bytes arrive. Without that, every lazy image below the
 * fold shoves the page around as it loads.
 */

import { useState } from 'react';

import { cn } from '../lib/cn.js';

/**
 * The credit line: author, licence, and a link to the file on Commons.
 *
 * Rendered as text, never as HTML - Commons returns the author as markup and
 * the server already flattens it to a plain string.
 */
export function Attribution({ photo, className, onPhoto = false }) {
  if (!photo) return null;

  const tone = onPhoto
    ? 'text-white/75 [text-shadow:0_1px_2px_rgba(0,0,0,0.6)] hover:text-white'
    : 'text-subtle hover:text-muted';

  return (
    <span className={cn('text-[11px] leading-tight', tone, className)}>
      {photo.descriptionUrl ? (
        <a
          href={photo.descriptionUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-dotted underline-offset-2"
        >
          {photo.author}
        </a>
      ) : (
        photo.author
      )}
      {' · '}
      {photo.licenceUrl ? (
        <a
          href={photo.licenceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-dotted underline-offset-2"
        >
          {photo.licence}
        </a>
      ) : (
        photo.licence
      )}
    </span>
  );
}

/**
 * @param {object}  props
 * @param {object?} props.photo    A manifest entry, or null for the fallback.
 * @param {string}  props.alt      Required. Describes the place, not the file.
 * @param {boolean} props.priority True for an above-the-fold image: loads
 *   eagerly and at high priority. Everything else lazy-loads.
 * @param {string}  props.ratio    A Tailwind aspect-ratio class.
 * @param {'corner'|'none'} props.credit Where to put the attribution.
 */
export default function Photo({
  photo,
  alt,
  priority = false,
  ratio = 'aspect-[3/2]',
  className,
  imgClassName,
  credit = 'corner',
  children,
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  // Either we have no photo, or the browser could not fetch the one we had.
  const showFallback = !photo || failed;

  return (
    <div
      className={cn(
        'relative overflow-hidden',
        ratio,
        // The fallback colour is also the backdrop while the image decodes, so
        // the box is never a bright white flash on a dark hero.
        'bg-ink-800',
        className
      )}
    >
      {showFallback ? (
        /*
         * The plain colour block. A faint diagonal sheen keeps it from
         * reading as a broken image, without pretending to be a picture.
         */
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-linear-to-br from-ink-700 to-ink-900"
        />
      ) : (
        <img
          src={photo.url}
          alt={alt}
          width={photo.width || undefined}
          height={photo.height || undefined}
          loading={priority ? 'eager' : 'lazy'}
          decoding={priority ? 'sync' : 'async'}
          /*
           * THIS PAIR IS A PRIVACY CONTROL, NOT A PERFORMANCE TWEAK.
           *
           * Fetching an image from thumb.wikimedia.org normally lets
           * Wikimedia set cookies on the visitor. Observed on a plain
           * request: `WMF-Uniq`, a per-browser identifier with a TWO-YEAR
           * expiry, plus a `GeoIP` cookie carrying city-level location.
           * For a product resold to travel agencies that means every one
           * of their end users picks up a persistent third-party
           * identifier just for looking at a photograph - which is a
           * consent problem the customer inherits and did not ask for.
           *
           * `crossorigin="anonymous"` makes the request a CORS request
           * with credentials omitted, so no cookie is sent and none is
           * stored. It is safe here because Wikimedia returns
           * `access-control-allow-origin: *` on these URLs (verified); on
           * a host that did not, the image would fail to load and fall
           * back to the colour block rather than breaking the page.
           *
           * `referrerpolicy="no-referrer"` stops the tenant's own URL
           * leaking to Wikimedia alongside it.
           */
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          /*
           * Lowercase, deliberately. React 19 added `fetchPriority` as a
           * camelCase prop, but this app is on React 18, where that spelling
           * is an unknown prop: it warns on every render and does not reach
           * the DOM. The lowercase attribute is passed straight through.
           */
          fetchpriority={priority ? 'high' : 'auto'}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={cn(
            'absolute inset-0 size-full object-cover',
            // Fade in once decoded. The fallback colour sits underneath, so
            // there is no flash of white and no layout movement.
            'transition-opacity duration-500',
            loaded ? 'opacity-100' : 'opacity-0',
            imgClassName
          )}
        />
      )}

      {children}

      {credit === 'corner' && !showFallback ? (
        /*
         * A scrim behind the credit, not just a text-shadow on it.
         *
         * The licence requires the attribution to be legible, and a shadow
         * alone is not enough over a bright sky or a pale building - it was
         * genuinely hard to read on the Kyoto and Jaipur cards. This band is
         * the smallest thing that guarantees contrast whatever the photo
         * underneath happens to be.
         */
        <div className="absolute inset-x-0 bottom-0 z-10 flex justify-end bg-linear-to-t from-black/55 to-transparent px-2 pt-6 pb-1">
          <Attribution
            photo={photo}
            onPhoto
            className="max-w-full truncate text-right"
          />
        </div>
      ) : null}
    </div>
  );
}
