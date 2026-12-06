/**
 * The Wayline shell: top nav, page slot, footer.
 *
 * THE NAV IS OPAQUE, DELIBERATELY. It used to be translucent with a
 * `backdrop-filter: blur()`, which smeared the hero's glow into a teal
 * hairline across the top of the page. It also now sits ON the hero
 * photograph, where a blur would turn the logo into mud. Flat surface
 * colour, one hairline border, no blur.
 *
 * THE FOOTER IS NOT BOILERPLATE. Wayline's whole pitch is that it tells you
 * how much of a plan was actually checked, so the data sources, the image
 * credits and the honesty note live there permanently rather than being
 * buried in an About page nobody opens. The ODbL requires the OpenStreetMap
 * credit; the photographs are CC BY and CC BY-SA, which requires naming
 * Commons. Neither is optional, so neither is behind a link.
 */

import { Compass, Map, Sparkles } from 'lucide-react';

import Logo from './Logo.jsx';
import ThemeToggle from './ThemeToggle.jsx';

export const NAV_ITEMS = [
  { id: 'plan', label: 'Plan', icon: Sparkles },
  { id: 'trips', label: 'My trips', icon: Map },
];

const SOURCES = [
  {
    label: 'OpenStreetMap (ODbL)',
    href: 'https://www.openstreetmap.org/copyright',
  },
  {
    label: 'Nominatim geocoder',
    href: 'https://nominatim.openstreetmap.org/',
  },
  { label: 'Photon geocoder', href: 'https://photon.komoot.io/' },
  { label: 'Wikimedia Commons (photographs)', href: 'https://commons.wikimedia.org/' },
  { label: 'Google Gemini (suggestions)', href: 'https://ai.google.dev/' },
];

export function TopNav({ view, onNavigate }) {
  return (
    <header className="sticky top-0 z-50 border-b border-line bg-surface">
      <div className="mx-auto flex h-15 w-full max-w-(--container-content) items-center justify-between gap-4 px-4 sm:px-6">
        <button
          type="button"
          className="flex items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          onClick={() => onNavigate('home')}
          aria-label="Wayline home"
        >
          <Logo size={26} decorative />
          {/* No tagline here: the hero headline is the tagline, and
              repeating it twice on one screen reads as a mistake. */}
          {/* `wayline-name` is kept as a stable hook for the brand check in
              the UI harness; the styling is all in the utilities beside it. */}
          <span className="wayline-name font-display text-lg font-bold tracking-[-0.02em] text-fg">
            Wayline
          </span>
        </button>

        <nav className="flex items-center gap-1" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium text-muted transition-colors hover:bg-sunken hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-[current=page]:bg-primary-soft aria-[current=page]:text-primary-soft-fg"
              aria-current={view === item.id ? 'page' : undefined}
              onClick={() => onNavigate(item.id)}
            >
              <item.icon className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{item.label}</span>
            </button>
          ))}

          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line bg-surface">
      <div className="mx-auto w-full max-w-(--container-content) px-4 py-10 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Logo size={24} decorative />
            <p className="mt-3 max-w-xs text-[13px] text-muted">
              Wayline plans a day-by-day route, then checks every place against
              OpenStreetMap so you know what is real before you go.
            </p>
          </div>

          <div>
            <h3 className="font-display text-xs font-semibold tracking-wide text-fg uppercase">
              Data sources
            </h3>
            <ul className="mt-3 space-y-1.5">
              {SOURCES.map((source) => (
                <li key={source.href}>
                  <a
                    href={source.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[13px] text-muted underline-offset-4 hover:text-primary hover:underline"
                  >
                    {source.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="font-display text-xs font-semibold tracking-wide text-fg uppercase">
              How it works
            </h3>
            <ul className="mt-3 space-y-1.5 text-[13px] text-muted">
              <li>Gemini suggests candidate places</li>
              <li>Every one is checked against OpenStreetMap</li>
              <li>A deterministic optimizer schedules them</li>
            </ul>
          </div>

          <div className="flex gap-3 rounded-xl border border-line bg-sunken p-4">
            <Compass
              className="size-5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <div className="min-w-0 text-[13px] text-muted">
              <strong className="block text-fg">Honesty</strong>
              Wayline shows you how much of a plan it could actually verify, and
              says so when it could not. Times, distances and costs are
              estimates, never quotes. Opening hours are not checked. We never
              scrape a booking site: hotel, train and bus links hand you to the
              provider, and Wayline never takes a payment or issues a ticket.
            </div>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-1.5 border-t border-line pt-5 text-xs text-subtle sm:flex-row sm:items-center sm:justify-between">
          <span>
            Map and place data © OpenStreetMap contributors, ODbL. Photographs
            from Wikimedia Commons, credited individually.
          </span>
          <span>Planned with Wayline.</span>
        </div>
      </div>
    </footer>
  );
}

export default function AppShell({ view, onNavigate, children }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <a
        className="wl-skip"
        href="#main"
      >
        Skip to content
      </a>
      <TopNav view={view} onNavigate={onNavigate} />
      <main id="main" tabIndex={-1} className="flex-1">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
