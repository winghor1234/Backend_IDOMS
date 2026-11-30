# Country flags

250 SVG flags, one per ISO 3166-1 alpha-2 code, lowercased (`la.svg`, `th.svg`, `gb.svg`).
Served unconditionally at **`/static/flags/<code>.svg`** — see the `express.static` mount in
`src/app.ts`. They are repo assets, not tenant uploads, so they do NOT depend on
`STORAGE_DRIVER` and never touch `/uploads`.

The single source of truth for which codes exist is `src/common/geo/countries.ts`; a code in
that catalog always has a file here (`countries.test.ts` asserts it).

## Provenance

| | |
|---|---|
| Flags | [flag-icons](https://github.com/lipis/flag-icons) v7.2.3, `flags/4x3/`, MIT |
| Country metadata | [world-countries](https://github.com/mledoze/countries) v5.0.0, ODbL |

Both were fetched from jsDelivr. To refresh, re-run the same fetch against a newer tag and
re-check `countries.test.ts` — it fails if the catalog and this directory disagree.

## Why 4x3 and not 1x1

Every place these render is a list row or a picker item, where a flag sits next to text on a
shared baseline. The square set crops several flags (Nepal, Switzerland) and makes the rest
read as buttons rather than as flags.

## Aspect ratio

The SVGs carry `viewBox="0 0 640 480"` and no width/height, so they scale to whatever box the
caller gives them. Constrain ONE dimension and let the other follow, or Nepal's non-rectangular
flag distorts.
