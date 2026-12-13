# Contributing

Thanks for looking. This is a personal project, so the bar is "does it
hold up", not "does it match a style guide".

## Getting it running

```bash
npm run install:all
cp server/.env.example server/.env   # works with no key at all
npm run dev:server                   # terminal 1
npm run dev:client                   # terminal 2
```

With no `GEMINI_API_KEY`, set `LLM_PROVIDER=mock` and the app plans real
trips for nine curated cities using sample places. Everything else —
verification, the optimizer, the map, the exports — behaves exactly as
it does with a model behind it.

## Before you open a pull request

```bash
npm run verify
```

Three stages, and it prints what it measured rather than what someone
once wrote down:

1. every server source parses,
2. the server test suite,
3. the client production build, with the entry chunk size.

The Playwright UI checks are separate because they need both servers
running and reach real OpenStreetMap and Wikimedia:

```bash
cd client && npm run test:ui
```

### There is no ESLint here yet

`npm run verify` calls its first stage "sources parse", not "lint",
because that is what it is: `node --check` on every server file, plus
whatever the Vite build catches on the client. It finds syntax errors
and unresolved imports. It does **not** find unused variables, missing
React hook dependencies or shadowed names.

That is a genuine gap, named rather than papered over. If you want to
close it, `eslint` with `eslint-plugin-react-hooks` would be the useful
addition — `exhaustive-deps` alone would be worth the install. Expect to
fix real findings on the first run.

## House rules

These are not arbitrary; each one exists because of a specific bug.

**Never hard-code a measured number.** This repository carried a
`tests-318 passing` badge while the suite was at 604. If a count appears
in prose, it comes from a run and is dated.

**The optimizer and the verification path are load-bearing.** Everything
the product claims rests on them. Changes there need a reason stated in
the diff and the existing suite green, and a few deliberate gaps are
documented rather than quietly closed — see
[docs/unverified.md](docs/unverified.md).

**Say what you did not verify.** If something cannot be exercised here —
a real MongoDB, a Mapbox token, a GitHub Actions run — it goes in
`docs/unverified.md` with the exact check someone else should perform.
An unverified claim is worse than an admitted gap.

**Scheduling lives on the server.** Times, travel gaps, the lunch rule
and the 19:00 ceiling are the optimizer's. Patching any of them in the
browser creates a second implementation, and the two will drift.

**No scraping.** Hotels, trains, buses and cabs are deep links to
partner sites. Wayline holds no fare data and shows no prices it cannot
source.

**No keys in the repository.** `.env` is git-ignored; `.env.example`
holds placeholders only. If you think you have committed one, say so
immediately — rotating a key is easy, and a key in git history is
forever.

## Commit messages

Say what changed and why it was wrong before. "Fix bug" tells the next
reader nothing; "the rate limiter was constructed inside the request
handler, so every request got a fresh counter and the limit never
applied" tells them everything.
