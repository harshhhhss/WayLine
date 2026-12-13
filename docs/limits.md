# Known limits

Read these before trusting an itinerary. They are properties of the
design, not bugs waiting to be fixed, and the product states each one on
screen where it applies.

## Verification

- **Small venues are often missing from OpenStreetMap.** Cafés,
  takeaways and guesthouses frequently have no OSM entry, so they come
  back `Not confirmed` even when they exist. On one real run a two-day
  Hallstatt trip verified 6 of 9 places; the three failures were a
  takeaway, a guesthouse and a viewing platform — all real, none in OSM
  under a matchable name.
- **Non-English destinations depend on the local name.** Gazetteer
  search is monolingual: "Hallstatt Salt Mine" matches nothing,
  "Salzwelten Hallstatt" resolves immediately. The model supplies the
  local name and it is queried first, which is what lifts those trips
  from one verified place to most of them — but when the model does not
  know the local name, the place goes unverified.
- **A match on name and proximity is not a match on identity.** See the
  Carmo Convent case in [unverified.md](./unverified.md): a different
  convent 27.9 km away shared one word of the name and was accepted.
- **Opening hours are never checked.** The optimizer will cheerfully
  schedule a museum on the day it closes. The provenance popover says so
  on every stop.

## Numbers

- **Costs are estimates, always.** Activity prices come from the model,
  food is a flat per-day allowance by budget tier, and nightly room
  rates are budget-tier guesses — OpenStreetMap has no prices at all.
  Nothing here is a quote, and the UI says "estimate" on every row where
  a figure appears rather than once at the top of the page.
- **Travel time is a straight-line estimate**, not routed: haversine
  distance at 25 km/h plus a five-minute buffer between stops. Real
  journeys differ. Configure a routing provider and it uses real
  distances instead.
- **The "saves N minutes" figure is measured the same way**, so it is an
  estimate of a saving, not a measured one. The panel says so.

## Scheduling

- **Days are balanced by location, not by stop count.** A dense
  city-centre day may hold six stops while an outlying day holds two.
  That is intended: it minimises travel. It also means a one-stop first
  day is a legitimate output, and it looks odd.
- **The day ends at 19:00.** It is a hard ceiling in the optimizer. A
  day that reaches it says so, because otherwise nothing more going in
  looks like a bug.
- **The order within a day belongs to the optimizer**, not to you.
  Dragging moves a stop between days. See the "reordering stops WITHIN a
  day" entry in [unverified.md](./unverified.md) for what it would take
  to change that, and why it has not been done.

## Bookings

- **Transport and stay results are sample or estimated data** unless you
  wire in a partner API. Nothing in this app is a live quote, it never
  takes a payment and it never issues a ticket — every booking button
  hands off to the provider's own site.
- **No site is scraped.** Hotels, trains, buses and cabs are deep links.

## Operations

- **Nominatim will rate-limit and then block you.** Its policy allows
  about one request a second; a three-day plan makes fifteen. See the
  Nominatim section in [unverified.md](./unverified.md).
- **A pinned Gemini model id will eventually retire.**
  `gemini-2.5-flash` began returning "no longer available to new users"
  mid-development. The default is a rolling alias for that reason, and
  if the configured id is wrong the API error lists the models your key
  can actually use.
