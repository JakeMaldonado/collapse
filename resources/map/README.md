# Bundled map assets

Fonts and sprites for the offline map, copied from
[protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) so the map never needs a
remote asset.

- `fonts/`: Noto Sans glyph ranges as PBF, under the SIL Open Font License (`fonts/OFL.txt`).
  Only the ranges Canadian place names need are included: Latin, Latin Extended, punctuation and
  Unified Canadian Aboriginal Syllabics. The map server answers any other range with an empty
  glyph set, so labels in other scripts are simply not drawn.
- `sprites/`: the Protomaps basemap icon sheets, light and dark, at 1x and 2x, derived from the
  MIT-licensed [tangrams/icons](https://github.com/tangrams/icons).

Map data itself is not here. It is OpenStreetMap data (ODbL) extracted from a Protomaps build by
`scripts/setup`, and lives in the data directory.
