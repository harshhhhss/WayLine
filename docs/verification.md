# What the verification labels mean

Every place in the itinerary carries one of four labels. They are the
most important thing in the UI, because the difference between them is
the difference between a place you can rely on and a plausible-sounding
guess.

| Label | Meaning |
| --- | --- |
| **Confirmed** | OpenStreetMap has this place, at the coordinates the model gave (within 1.5 km). Trust it. |
| **Corrected** | OpenStreetMap has this place, but somewhere else — **the coordinates were moved to the matching OSM feature** and the schedule was built from the corrected position. The distance moved is reported, and can be tens of kilometres. It can also mean the nearest OSM feature is a related one rather than the exact spot: a cave *entrance* rather than the cave, or a lake's centroid rather than its shore. |
| **Not confirmed** | Nothing in OpenStreetMap matched this name near the destination, **or** something nearby matched geographically but names a different place and was rejected. The model's own coordinates are kept untouched and nothing is claimed about them. Check it exists before you rely on it. |
| **Not checked** | The geocoder could not be reached at all. This is not evidence either way — the place is neither verified nor doubted. |

Only **Confirmed** and **Corrected** count as verified. The API reports
the tally per trip under `meta.geocoding`:

```json
{ "total": 15, "confirmed": 15, "corrected": 0, "unconfirmed": 0, "unchecked": 0, "verified": 15 }
```

A fallback geocoder never means a weaker standard of proof: a place is
only reported as verified when a gazetteer actually returned a matching
feature.

## The receipt behind each label

The badge on a stop is a button. Pressing it shows which gazetteer
answered, what name it matched, how far the coordinate moved, whether
that status counts towards the score, and a link to check the place
yourself on OpenStreetMap.

It also names what is **not** checked: opening hours, prices, and
whether the place is still trading.

A verification score nobody can audit is a tick with a number next to
it.

## Where the labels are defined

`client/src/components/ui/badge.jsx` is the single definition — label,
colour, and whether a status counts towards the score. The map pins, the
score bar, the stop rows and the API's `verification.status` all read
from it, so they cannot drift apart.

That file was not always the only definition. The provenance popover
carried its own copy, and the two had already disagreed: `corrected` was
green in one and ink blue in the other. Three states, three colours, one
source.

## Why "corrected" is not green

`Corrected` counts towards the score, but it is not the same event as
`Confirmed`: the planner was wrong about where the place was, and the
pin moved. Colouring it as a clean pass hides that.

A 27 km "correction" rendered as a clean pass is exactly the failure
this product exists to prevent — and that is not hypothetical. See the
Carmo Convent entry in [unverified.md](./unverified.md).

## The known false positive

On a real Lisbon run, "Carmo Convent" was matched to a different convent
near Sintra that shared one word in its name, 27.9 km away. It was
labelled `Corrected` and counted as verified.

The distance is shown on the badge, so it is visible rather than hidden
— but a distance ceiling scaled to the trip's own spread would catch it
automatically. That is unimplemented, and it is written down rather than
quietly left out.
