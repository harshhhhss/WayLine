/**
 * The Wayline shell: utility strip, nav, page slot, footer.
 *
 * THE HEADER IS TWO BARS, AND THE ORDER MATTERS.
 *
 * The design canvas opens with a 32px dark utility strip (Help centre,
 * For travel businesses, currency, language) and only then a 64px white
 * nav. That stacking is the single clearest signal that this is a travel
 * portal rather than a product landing page, and getting it the wrong way
 * round - or putting the strip inside the page instead of the shell -
 * undoes it.
 *
 * THE FOOTER IS NOT BOILERPLATE. Wayline's pitch is that it tells you how
 * much of a plan was actually checked, so the data sources and the
 * honesty note live there permanently rather than behind an About link.
 * The OpenStreetMap credit is an ODbL obligation and the Wikimedia credit
 * a CC BY-SA one; neither is optional, so neither is hidden.
 */

import { Bookmark, Map as MapIcon } from 'lucide-react';

import Logo from './Logo.jsx';
import ThemeToggle from './ThemeToggle.jsx';

export const NAV_ITEMS = [
  { id: 'trips', label: 'My trips', icon: MapIcon },
  { id: 'saved', label: 'Saved', icon: Bookmark },
];

const SOURCES = [
  { label: 'OpenStreetMap (ODbL)', href: 'https://www.openstreetmap.org/copyright' },
  { label: 'Nominatim geocoder', href: 'https://nominatim.openstreetmap.org/' },
  { label: 'Photon geocoder', href: 'https://photon.komoot.io/' },
  { label: 'Wikimedia Commons', href: 'https://commons.wikimedia.org/' },
  { label: 'Google Gemini', href: 'https://ai.google.dev/' },
];

const PRODUCT = [
  { label: 'Trip planner', href: '#plan' },
  { label: 'Share a trip', href: '#plan' },
  { label: 'Export to calendar', href: '#plan' },
  { label: 'Print or save as PDF', href: '#plan' },
];

const BUSINESS = [
  { label: 'API documentation', href: '/docs' },
  { label: 'Request a demo', href: '/business' },
  { label: 'Terms of use', href: '/legal/terms' },
  { label: 'Privacy policy', href: '/legal/privacy' },
];

export function TopNav({ view, onNavigate }) {
  return (
    <header>
      {/* ------------------ dark utility strip ------------------ */}
      <div className="bg-footer text-on-dark">
        <div className="mx-auto flex h-8 w-full max-w-(--container-page) items-center justify-end gap-6 px-4 text-[12px] sm:px-6">
          <a href="#labels" className="hover:underline">
            Help centre
          </a>
          <a href="/business" className="hover:underline">
            For travel businesses
          </a>
          <span>INR ₹</span>
          <span className="hidden sm:inline">English</span>
        </div>
      </div>

      {/* ---------------------- white nav ----------------------- */}
      <div className="border-b border-line bg-surface">
        <div className="mx-auto flex h-16 w-full max-w-(--container-page) items-center justify-between gap-4 px-4 sm:px-6">
          <button
            type="button"
            className="flex items-center gap-2.5 rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            onClick={() => onNavigate('home')}
            aria-label="Wayline home"
          >
            <Logo size={28} decorative />
            {/* `wayline-name` is a stable hook for the brand check in the
                UI harness; the styling is all in the utilities beside it. */}
            <span className="wayline-name text-[22px] font-extrabold tracking-[-0.02em] text-text">
              Wayline
            </span>
          </button>

          <nav className="flex items-center gap-5 text-sm sm:gap-7" aria-label="Main">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="inline-flex items-center gap-1.5 rounded-xs font-medium text-text transition-colors hover:text-ink-on-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink aria-[current=page]:text-ink-on-tint"
                aria-current={view === item.id ? 'page' : undefined}
                onClick={() => onNavigate(item.id)}
              >
                <item.icon className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            ))}

            <a
              href="/account"
              className="inline-flex h-10 items-center rounded-xs border border-ink px-4 text-sm font-semibold text-ink transition-colors hover:bg-ink-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              <span className="hidden sm:inline">Log in or sign up</span>
              <span className="sm:hidden">Log in</span>
            </a>

            {/*
              Hidden below `sm`. The canvas has no theme switch at all,
              and at 390px its three buttons were 107px of a 390px bar -
              enough to push the nav into horizontal overflow. On a phone
              the theme still follows the system preference; this only
              removes the manual override.
            */}
            <span className="hidden sm:inline-flex">
              <ThemeToggle />
            </span>
          </nav>
        </div>
      </div>
    </header>
  );
}

function FooterColumn({ title, links }) {
  return (
    <div>
      <h3 className="text-[12px] font-semibold tracking-wide text-white uppercase">
        {title}
      </h3>
      <ul className="mt-3 space-y-2">
        {links.map((link) => (
          <li key={link.label}>
            <a
              href={link.href}
              {...(link.href.startsWith('http')
                ? { target: '_blank', rel: 'noopener noreferrer' }
                : {})}
              className="text-[13px] text-on-dark underline-offset-4 hover:text-white hover:underline"
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-auto bg-footer">
      <div className="mx-auto w-full max-w-(--container-page) px-4 py-10 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Logo size={26} decorative />
              <span className="text-lg font-extrabold tracking-[-0.02em] text-white">
                Wayline
              </span>
            </div>
            <p className="mt-3 max-w-xs text-[13px] leading-relaxed text-on-dark">
              Plan the route. Check the facts. Every place is looked up on
              OpenStreetMap before it reaches you.
            </p>
          </div>

          <FooterColumn title="Product" links={PRODUCT} />
          <FooterColumn title="For business" links={BUSINESS} />
          <FooterColumn title="Data sources" links={SOURCES} />
        </div>

        {/* ------------------- the honesty note ------------------- */}
        <div className="mt-8 border-t border-white/10 pt-5">
          <p className="max-w-[80ch] text-[12px] leading-relaxed text-on-dark">
            <strong className="font-semibold text-white">What we do not claim.</strong>{' '}
            Times, distances and costs are estimates, never quotes. Opening
            hours and availability are not checked. Hotel, train, bus and cab
            links hand you to the partner&rsquo;s own site — Wayline never
            takes a payment and never issues a ticket.
          </p>

          <p className="mt-3 text-[12px] text-on-dark/80">
            Map and place data © OpenStreetMap contributors, ODbL.
            Photographs from Wikimedia Commons, credited individually.
          </p>
        </div>
      </div>
    </footer>
  );
}

export default function AppShell({ view, onNavigate, children }) {
  return (
    <div className="flex min-h-dvh flex-col bg-page">
      <a className="wl-skip" href="#main">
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
