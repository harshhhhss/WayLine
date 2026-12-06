# Design notes

## Status of this document

**These notes are not derived from the reference screenshots.** At the time of
writing, `design-reference/` contained no image files — I checked the folder,
then searched the whole repository for `.png`, `.jpg`, `.jpeg`, `.webp`,
`.avif` and `.gif` outside `node_modules`/`dist` and found zero. The
screenshots were probably saved somewhere outside the repo.

So what follows is written from the *public, widely-copied layout conventions*
of the products named in the brief — MakeMyTrip, Booking.com, Wanderlog and
Airbnb — as general category patterns. It describes structure and behaviour
only. No copy, colour, icon, logo, image or specific visual treatment is taken
from any of them; Wayline's own brand carries all of it.

When the screenshots land, re-read this file against them and correct anything
that disagrees.

---

## The patterns, in my own words

### 1. The search form is the product, so it sits on top of the hero

Every one of these products puts a wide, horizontally-segmented search control
across the hero, usually overlapping the bottom edge of a photograph. The
segments are *one* control with internal dividers, not four separate cards:
destination | dates | guests | a single coloured submit button at the right
edge.

Why it works: it answers "what is this for?" and "what do I do?" in the same
glance, and the overlap ties the photograph (aspiration) to the form (action)
so the fold is one unit rather than a banner stacked on a widget.

**Adopting it.** Our search card currently sits *beside* the hero copy in a
two-column split, which reads like a generic SaaS landing page rather than a
travel product. Moving it to a full-width overlapping bar is the single
highest-leverage change in Phase A.

### 2. A tab row above the search bar, switching intent not page

A short row of tabs sits directly on top of the search control — Flights /
Hotels / Trains on MakeMyTrip, Stays / Experiences on Airbnb. Selecting one
swaps the *fields inside the bar*; it does not navigate.

Why it works: it advertises breadth without a nav menu, and it keeps one
visual object on screen instead of three competing entry points.

**Adopting it,** with the brief's three: Trip planner / Stay / Getting there.
Trip planner is the default and the only one that submits a plan; the other two
map onto search-and-hand-off that the server already does. This is presentation
only — no logic changes, the same endpoints.

### 3. Real photography, used as a surface rather than as decoration

Photographs are full-bleed and behind content, with a dark scrim so white text
stays legible. Where a card represents a place, the photo *is* the card's top
half. Nobody uses abstract gradient blobs or 3D illustrations.

Why it works: a destination is a visual purchase. A plain card for "Kyoto"
tells you nothing a line of text didn't already.

**Adopting it** via Wikimedia Commons only, with author and licence stored per
image and shown as attribution, lazy loading, and a flat brand colour block as
the fallback when a lookup fails. Hotlinked from nowhere else. The fallback
matters more than the photo: the page must look deliberate with every image
missing.

### 4. Cards in a responsive grid, with the metadata in a fixed order

Result and inspiration cards are a consistent rectangle: image, then title,
then one line of structured metadata, then one line of prose, then at most one
action. The *order never varies between cards*, which is what makes a grid
scannable — the eye learns the shape once.

Why it works: scanning is comparison, and comparison requires the same field in
the same place on every card.

**Adopting it** for the example trips, which are currently a coloured bar plus
three stacked text lines. Same data, same click behaviour, card shape instead.

### 5. Trust is a labelled section, not an adjective

These products dedicate real space to why you should believe them — a review
score with its basis, a free-cancellation badge, a verification mark — and
state the *mechanism*, not a claim of quality.

Why it works: a specific, checkable mechanism is credible in a way that
"trusted by millions" is not.

**Adopting it, and it is the most important pattern for us,** because Wayline's
differentiator is literally the verification score. A "Why you can trust the
plan" section that explains confirmed / corrected / unconfirmed earns the
headline. This is the one place where we are not following a convention but
using it for something the category does not have.

### 6. Dense, quiet chrome on a light surface

Light background, near-black text, a single saturated brand colour reserved for
primary actions and active states, generous whitespace between sections but
*tight* spacing inside a card. Radii are small — 8 to 12px. Shadows are
near-invisible, one or two steps. No glass, no glow.

Why it works: the content is photographs and numbers. Chrome that competes with
either makes the page harder to read.

**Adopting it,** which means the current dark-first, glow-and-gradient styling
goes. Light theme default, dark theme still available and tested.

### 7. One primary action per viewport

There is exactly one filled, saturated button in view at a time. Everything
else is a link, an outline, or a ghost.

Why it works: it removes the decision about where to click.

**Adopting it.** Audit: "Plan my trip" is the only filled button on the
landing page. Example cards become cards, not buttons-that-look-like-buttons.

### 8. Progressive disclosure of the optional fields

Guests, cabin class, filters — the fields most people never change — are
collapsed behind a popover or sit below the fold, so the bar stays short.

Why it works: a form with four fields converts; one with ten does not.

**Adopting it partially.** Budget, pace and interests stay on the landing page
rather than moving into popovers, because unlike cabin class they genuinely
change the output and most users *should* set them. But they move *below* the
search bar into a secondary row, so the bar itself stays four fields wide. This
is the one place I am deliberately diverging from the convention, and the
reason is that our form's optional fields are not boilerplate.

---

## Not adopting

- **Urgency and scarcity patterns** ("3 people are looking at this", "only 2
  left"). We have no inventory and no live data; any such line would be a
  fabrication, which is the exact opposite of what Wayline is for.
- **Review scores and star ratings on place cards.** We do not have a
  licensed review source. An unsourced score would be invented.
- **Price displays on the landing page.** Our costs are estimates. Showing a
  number next to a photograph reads as a quote.
- **A sticky bottom booking bar.** We never take a payment, so there is
  nothing for it to do.
