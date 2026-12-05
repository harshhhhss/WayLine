import { useEffect, useState } from 'react';

/**
 * Track a CSS media query from JS.
 *
 * Needed because the mobile filter sheet has to *mount different markup*, not
 * just restyle it - rendering the filters twice and hiding one copy would
 * duplicate every input id and break every label.
 */
export default function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => {
    // Guard for SSR / non-browser environments.
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;

    const list = window.matchMedia(query);
    const onChange = (event) => setMatches(event.matches);

    // Re-sync in case the viewport changed between render and effect.
    setMatches(list.matches);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}
