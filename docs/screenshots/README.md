# Screenshots

Regenerate all of these with both servers running:

```bash
npm run capture:docs
```

## Where each one comes from

| File | Source | Mode |
| --- | --- | --- |
| `00-plan-a-trip.gif` | driven live, trip seeded from the fixture | real-LLM data |
| `01-landing.png` | driven live | no plan needed |
| `02-trip-1440.png` | seeded from `docs/fixtures/kyoto-real-run.json` | real-LLM |
| `03-trip-390.png` | same fixture | real-LLM |
| `04-show-to-driver.png` | same fixture | real-LLM |
| `05-verification-rail.png` | same fixture | real-LLM |
| `06-provenance.png` | same fixture | real-LLM |
| `08-demo-mode.png` | driven live against `LLM_PROVIDER=mock` | demo |

`docs/fixtures/kyoto-real-run.json` is the verbatim body of a real
`POST /api/trips/plan` — live Gemini, live Nominatim, 15 of 15 stops
confirmed, captured 13 December 2026. It is a recording of the product
working, not a hand-written mock-up.

**Why it is seeded rather than re-planned on every run.** The
OpenStreetMap Nominatim usage policy allows roughly one request per
second, and a three-day plan makes fifteen lookups. Re-planning each
time these docs are built would be abusing a service that is donated —
this machine was rate-limited once during development for exactly that,
which is both the circuit breaker and the policy working as intended.
So the response is kept and replayed.

## The animation

`00-plan-a-trip.gif` is encoded by `client/scripts/gif.mjs`, a small
GIF89a writer in the repository. There is no ffmpeg, ImageMagick or
gifski dependency: a screen recording of a user interface quantizes
well, so the encoder is about two hundred lines and the project owns it.

Playwright also records a `.webm` of the same run into
`docs/screenshots/video/`. That directory is git-ignored — the files are
several megabytes and GitHub will not play a repository file inline
anyway. If you want a higher-fidelity GIF and you do have ffmpeg:

```bash
ffmpeg -i docs/screenshots/video/*.webm \
  -vf "fps=10,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" \
  -loop 0 docs/screenshots/00-plan-a-trip.gif
```

## Size

Stills are capped at 300 KB and the animation at 1 MB, enforced by the
capture script rather than by anyone remembering. Each still is
re-encoded through a canvas at a stepped-down width until it fits.
