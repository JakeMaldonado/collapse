# Milestone 0 — verification results

Checked on 2026-11-18 from a Linux x86_64 cloud container. Nothing here was run on the target Mac;
each item says what was actually done. "Open" items still need a run on the Mac.

## 1. kiwix-serve on Apple Silicon, and its search endpoint — verified, with corrections

- **Apple Silicon build exists.** `https://download.kiwix.org/release/kiwix-tools/` lists
  `kiwix-tools_macos-arm64-3.8.2.tar.gz` (and older versions), each with an `.md5` sidecar.
  There is no Homebrew formula for kiwix-tools (formulae.brew.sh answers 404), so the setup
  script downloads the tarball into `<data>/bin`.
- **Search works**, tested by running the Linux build of kiwix-serve 3.8.2 on a real ZIM:
  `GET /search?pattern=bowline&books.name=knots&format=xml&pageLength=2` returns RSS with
  `<item><title>`, `<link>/content/<book>/<path>`, a text `<description>` snippet and
  `<wordCount>`, plus `opensearch:totalResults`.
- **Correction to the spec's expectation:** `books.name` is the book's *content id* as kiwix-serve
  serves it (the ZIM file name without `.zim`; shown as `/content/<id>` in
  `/catalog/v2/entries`), not the Kiwix catalog `<name>`. Using the catalog name answers
  "No such book". Omitting `books.name` searches every book.
- `GET /suggest?content=<id>&term=<text>&count=<n>` returns JSON title suggestions.
- `--address 127.0.0.1` binds to loopback; the default is all addresses, so the flag is required.
  `--attachToProcess <pid>` makes the server exit when the app dies.
- **Some packs have no full-text index.** The catalog tags them `_ftindex:no` (seen on
  `zimgit-knots_en`). For those, only title suggestions work; milestone 2 must check the tag and
  either index such packs itself or search titles only.
- **Open:** running the macOS arm64 binary on the Mac (Gatekeeper, missing libraries).

## 2. Gemma 4 tool calls and JSON output — documented, not run

- `https://ollama.com/library/gemma4` lists the capabilities `tools`, `vision` and `thinking`.
- **Run on the smallest Gemma 4 model:** `scripts/setup check-model` against `gemma4:e2b-it-qat`
  on Ollama (Linux, CPU only) printed PASS for native tool calls and PASS for JSON schema output.
  The whole assistant was then run with that model in the real app: asked "How do I treat
  frostbite?", it searched the library, read the WikiMed article and answered with citations in
  28 seconds.
- **Open:** the 31B model itself has not been run. On the Mac run `scripts/setup check-model`;
  it prints PASS or FAIL for each check. If tool calls fail, the assistant switches to the JSON
  fallback (REQ-AI-3) by itself.

## 3. Embedding model tag — verified

- `embeddinggemma` exists on Ollama with tags `latest`, `300m`, `300m-qat-q4`, `300m-qat-q8`,
  `300m-bf16`. The manifest uses `embeddinggemma`.

## 4. Map extracts — verified by dry run

`pmtiles extract <build> out.pmtiles --bbox=… --maxzoom=… --dry-run` against
`https://build.protomaps.com/20261117.pmtiles` (139.5 GB planet, tileset version 4.15.2). The list
of daily builds is at `https://build-metadata.protomaps.dev/builds.json`. A dry run takes about
10 seconds and reports the archive size without downloading it. `pmtiles` is in Homebrew.

| Region | Max zoom | Size |
|---|---|---|
| Canada overview | 8 | 112 MB |
| Ontario | 15 | 4.4 GB |
| Quebec | 15 | 3.5 GB |
| British Columbia | 15 | 2.6 GB |
| Alberta | 15 | 1.1 GB |
| Saskatchewan | 15 | 450 MB |
| Manitoba | 15 | 953 MB |
| New Brunswick | 15 | 259 MB |
| Nova Scotia | 15 | 260 MB |
| Prince Edward Island | 15 | 28 MB |
| Newfoundland and Labrador | 15 | 1.1 GB |
| Yukon | 15 | 608 MB |
| Northwest Territories | 15 | 2.7 GB |
| Nunavut | 15 | 9.3 GB |

These use the approximate bounding boxes in the manifest, so each includes some neighbouring
territory (and Nunavut's box is mostly other land and water). Boundary polygons would shrink them.
All thirteen together are about 27 GB.

## 5. Canadian datasets — verified unless marked

All under the Open Government Licence – Canada 2.0
(https://open.canada.ca/en/open-government-licence-canada: copy, modify and redistribute with
attribution) unless noted.

| Dataset | Download | Format, size | Licence status |
|---|---|---|---|
| Geographical names (CGNDB) | `https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_cgn_toponyme/prov_csv_eng/cgn_canada_csv_eng.zip` (per province: `cgn_<id>_csv_eng.zip`) | CSV, 16.3 MB zipped | OGL-Canada, confirmed |
| Climate normals 1991–2020 | `https://climate.weather.gc.ca/climate_normals/download/1991_e.html?area=canada_wide&product[]=data&product[]=station_inventory` | Zip of two CSVs, 1.7 MB (12.7 MB data) | Catalogue record is OGL-Canada; ECCC servers also use the ECCC Data Services End-use Licence. Attribute both. |
| Plant hardiness zones | `https://www.download-telecharger.services.geo.ca/pub/nrcan_rncan/Geographical-maps_Carte-geographique/Plant-Hardiness-Zones_Zones-rusticite/Shapefiles/PlantHardinessZones_SHP_EN.zip` | Shapefile, 12.8 MB | **Not confirmed.** NRCan server, no catalogue record found; which climate period it represents is also unchecked. |
| Ecozones | `https://agriculture.canada.ca/atlas/data_donnees/nationalEcologicalFramework/data_donnees/geoJSON/ez/nef_ca_ter_ecozone_v2_2.geojson` | GeoJSON | OGL-Canada, confirmed |
| Ecoregions | same path with `er/nef_ca_ter_ecoregion_v2_2.geojson` | GeoJSON, 13.6 MB | Same series; record not fetched |
| Magnetic declination | World Magnetic Model 2025 (`WMM.COF`) from `https://www.ncei.noaa.gov/products/world-magnetic-model` | Coefficient file, valid to end of 2029 | US public domain. NRCan's own model (CGRF) is stale and has no download, so use WMM. |
| Elevation | MRDEM-30: `https://open.canada.ca/data/en/dataset/18752265-bda3-498c-a4ba-9dfe68cb98da` | Cloud-optimised GeoTIFF, meant to be clipped by window | OGL-Canada; includes Copernicus data, extra attribution unchecked |

The 1991–2020 normals are not on the MSC GeoMet API (it only has 1981–2010), so the bulk
download above is the source.

## 6. PDF shelf — licences

| Document | Source | Status |
|---|---|---|
| US Army ATP 3-50.21 *Survival* (2018) | `https://irp.fas.org/doddir/army/atp3-50-21.pdf` (mirror; the official armypubs page is script-driven) | "Approved for public release; distribution is unlimited." Use this. |
| US Army FM 3-05.70 *Survival* (2002) | — | **Do not bundle.** Its cover restricts distribution to US government agencies and contractors. |
| US Army TC 4-02.3 *Field Hygiene and Sanitation* (2015) | `https://armypubs.army.mil/epubs/DR_pubs/DR_a/pdf/web/tc4_02x3.pdf` | Approved for public release |
| US Army first aid (TC 4-02.1 / ATP 4-02.11) | — | **Not confirmed.** TC 4-02.1 is inactive; the replacement was not opened. |
| Hesperian *Where There Is No Doctor*, *Where There Is No Dentist* | Free per-chapter PDFs on hesperian.org | Personal download only. Digital redistribution needs written permission. |
| Canadian Red Cross *Comprehensive Guide for First Aid & CPR* | `https://cdn.redcross.ca/prodmedia/crc/documents/Comprehensive_Guide_for_FirstAidCPR_en.pdf` (54.6 MB) | © 2017, no open licence. Personal download only. |
| Kuhnlein & Turner, *Traditional Plant Foods of Canadian Indigenous Peoples* | `https://www.fao.org/4/ai215e/ai215e00.htm` (HTML; the PDF links are dead) | Free to read, all rights reserved. Personal download only. |
| Ontario hunting and fishing regulations summaries (2026) | `https://www.ontario.ca/document/ontario-hunting-regulations-summary`, `…/ontario-fishing-regulations-summary` | Crown copyright; unmodified non-commercial copying with acknowledgement. URLs change yearly. |

"Personal download only" means the setup script may fetch it for the user, and it must never be
committed or redistributed.

## 7. lastbook licence — verified

- Code is MIT ("Copyright (c) 2026 Lastbook contributors").
- `THIRD_PARTY_NOTICES.md` lists its web UI and its guides (`content/`) as MIT. Its library
  packs, models and maps are not in the repo and keep their own licences.
- So its guides could be reused with attribution. Per-file notices inside `content/topics` were
  not checked; do that before copying any guide.

## Also found

- Kiwix publishes no `.sha256` sidecar files. The checksum comes from the `.meta4` metalink file
  that the catalog links to, which carries `sha-256`, the size and the mirror list. The setup
  script uses that.
- GitHub release downloads are blocked in the cloud container used for this work (not on the
  Mac). Electron was installed there through a mirror; a normal `npm install` on the Mac needs
  no such setting.

## Review follow-ups not yet done

Found in the milestone 1 code review and deliberately left for later:

- The app reads `LBC_DATA_DIR` from the environment, which an app opened from Finder does not
  have. Until milestone 12 saves the data directory in the app's settings, a non-default data
  directory only works when the app is started from a terminal (`npm run dev`).
- The kiwix-tools download is checked against an MD5 from the same server, which catches a
  corrupt download but not a tampered one. Milestone 12 pins a version and SHA-256.
- A Kiwix pack whose file name equals a ZIM the user added by hand would overwrite it.

Found in the review of milestones 2 to 5 and left for later:

- Indexing a document (PDF text extraction, embedding, writing the index) runs in the app's main
  process, so a very large PDF makes the app unresponsive while it is indexed at start-up. It
  should move to a background process.
- When two passages from the same PDF page are cited, the source card shows the longer one,
  which may not be the one the answer used.

## Milestone 2 notes

- Checked in the real app on Linux with the WikiMed mini pack: searching "frostbite" returned
  grouped results in about 60 ms after the typing delay, and opening a result rendered the
  article in the reader with the search words highlighted.
- Library pages are shown in a `<webview>` with no preload and no Node access; it was confirmed
  that the page has neither `require`, `process` nor the app's `window.lbc`.
- `tests/library.integration.test.ts` runs against the real kiwix-serve and the 62 KB fixture ZIM
  (`tests/fixtures/fixture-manual.zim`, built from `tests/fixtures/zim-src` with `zimwriterfs`).
  It is skipped when kiwix-serve is not installed in the data directory or on PATH.
- kiwix-serve only reads its ZIM list at start, so packs installed while the app is open show up
  after the app is restarted.

## Milestone 3 notes

- The assistant has two tools so far, `search_library` and `read_article`; the rest of REQ-AI-2
  arrive with their milestones. `read_article` takes an extra optional `section` argument, beyond
  the spec, so the model can continue a truncated article.
- "Medical question" (REQ-AI-7) is decided by a broad word list in `src/main/agent/medical.ts`,
  and "medical source" means a pack whose topic is `medical` or `first-aid`.
- Conversations are kept in memory only; they are not yet written to `<data>/conversations`.
- `LBC_NUM_CTX` overrides the context size (default 16384).

## Milestone 4 notes

- The model writes blocks as fenced sections of its answer (` ```steps `, ` ```warning `,
  ` ```image `, each holding JSON). The app validates each one as its fence closes. The sources
  block is always built by the app from what the tools returned.
- A block that fails validation gets one repair request with Ollama's `format` set to that
  block's JSON Schema, then falls back to plain text (REQ-BLOCK-6).
- A how-to question answered as plain prose gets one extra constrained request that restates the
  answer as a summary, warnings and ordered steps, which then replaces the prose (REQ-BLOCK-4).
  "How-to" is decided by a short pattern in `src/main/agent/blocks.ts`.
- Checked in the real app with `gemma4:e2b-it-qat`: it produced a steps block with per-step
  dangers, and opening a source card showed the article with the cited passage highlighted.
- Images: only ids issued by `read_article` can be shown, and only from the local library server.
  The trial used the WikiMed "mini" pack, which has no pictures, so image rendering was checked
  by tests only, not by eye.
- Block types for later milestones (`map`, `checklist`, `supplies`, `salvage`, `search_plan`,
  `plan`) are not defined yet; they arrive with their milestones.

## Milestone 5 notes

- **Deviation from the spec:** the index uses Node's built-in SQLite (`node:sqlite`, with FTS5)
  instead of better-sqlite3 and sqlite-vec. Both of those are native add-ons that would have to
  be rebuilt for Electron; the built-in one needs nothing. Meaning search compares vectors in
  plain code, which is fast enough for thousands of passages. `node:sqlite` was confirmed to
  work inside Electron 45 (Node 24, SQLite 3.54).
- Documents are indexed when the app starts: text is extracted per page (PDF via pdf.js, EPUB per
  chapter, Markdown per section), split into passages of about 1,200 characters, and embedded
  with the embedding model through Ollama. If the embedding model is not available, documents
  are indexed by their words only and get vectors on a later start.
- Search fuses word matches (FTS5) and meaning matches. A passage found by meaning alone must
  score at least 0.35 cosine similarity; with `embeddinggemma`, related passages measured 0.37
  to 0.55 and unrelated ones below 0.30. Common words ("how", "to", "the") are ignored.
- Added documents are served to the reader by a small server on 127.0.0.1 that only serves
  indexed files inside `<data>/docs`. PDFs open in the built-in PDF viewer at the cited page;
  EPUB and Markdown open as their extracted text.
- Checked in the real app on Linux with `embeddinggemma` and `gemma4:e2b-it-qat`: after
  `scripts/setup add fixture-notes.pdf --topic first-aid`, the Library found the right page for
  "how to immobilise a broken arm" (no shared words), and the assistant answered "how should I
  splint a forearm?" from the PDF, citing page 1, which opened in the reader.
- A scanned PDF with no text layer is listed as "No text found". There is no OCR.
- Documents are indexed only at start-up; one added while the app is open appears after a restart.

## Review of milestones 2 to 5: what was fixed

- **Library pages can no longer reach other programs on this computer.** The reader runs in its
  own session that refuses every request except to the library and document servers (and the
  built-in PDF viewer's own files). Before this, a script inside a library page could have called
  Ollama. Confirmed in the real app: a fetch to Ollama from a library page is now blocked.
- An EPUB is unpacked text-only and within a size budget, so a zip bomb cannot exhaust memory;
  documents over 400 MB are refused with a message.
- Article paths with `.` or `..` parts are rejected, from the model and from the window.
- The document and map servers answer only requests addressed to their own loopback address.
- `read_document` no longer returns an over-long first page whole; page text is stored as
  extracted instead of being rebuilt from overlapping passages; topic filters run inside the
  query and ignore letter case; vectors from a different embedding model are re-made.
- The assistant forgets the oldest turns once history passes 40% of the context, gets its tools
  when only added documents exist, remembers a stopped turn, and is told to answer when its tool
  rounds run out.
- A prose answer is only restated as steps when it came from the library, reads like a list and
  has no blocks of its own, so refusals and explanations are left alone.
- The block splitter now handles an indented fence and text after a closing fence.

## Milestone 6 notes

- Checked in the real app on Linux with real data: the Canada overview (112 MB) and Prince Edward
  Island (28 MB) were extracted by `scripts/setup`, and the Map screen drew Charlottetown at
  street level with no request leaving the computer. Nova Scotia (260 MB) was then downloaded
  from the Map screen in 27 seconds and appeared without a restart; Halifax rendered; removing it
  deleted the file. A spot in Ontario, which was not installed, showed the overview with a note
  naming the Ontario map.
- Place search uses all 366,235 names of the Canadian Geographical Names Database (Open
  Government Licence – Canada). Setup downloads the 16 MB file and builds the index in about 6
  seconds; a search takes about a millisecond. Towns rank before lakes of the same name.
- Map fonts and icons are bundled in `resources/map` (see its README for licences). Only the
  glyph ranges Canadian names need are included.
- The assistant has a `find_place` tool and can put a ```map block in an answer. Checked with
  `gemma4:e2b-it-qat`: asked where Charlottetown is, it looked the name up and drew both
  Charlottetowns (PEI and Newfoundland and Labrador) on a map.
- The pmtiles tool prints its progress only at the end, so the download row shows "Starting…"
  until it finishes rather than a percentage.
- Province bounding boxes are still the approximate boxes; boundary polygons were not wired up.
- "Plan here" on the map opens Ask with the coordinates filled in, until Plans exist (milestone 9).
- Not done in this milestone, by design: climate overlays and home location (milestone 7),
  plan and inventory layers (milestone 9).

## Milestone 7 notes

- **Not done: plant hardiness zones.** The NRCan shapefile answered 403 from the build machine,
  and its licence was never confirmed (section 5 above). REQ-AI-6 and REQ-MAP-4 are therefore met
  except for the hardiness zone: local conditions say "not available in this build" and the
  Layers panel says the same. Everything else in those requirements is in place. To finish it,
  someone needs to obtain the file, confirm its licence, and add a converter next to
  `src/setup/datasets/climate.ts`.
- Setup now also builds `<data>/climate/`: 447 climate stations from the Canadian Climate Normals
  1991–2020 (17 monthly elements and the frost and first-snow dates), and the 15 terrestrial
  ecozones, simplified to about 1 km for the map layer and for lookups.
- Checked on real data: for 49.8, -86.5 in January the conditions were the Geraldton station
  31 km away (mean −18.5 °C, record low −50.2 °C, 42 cm of snow on the ground, last spring frost
  about May 31), ecozone Boreal Shield, 8.5 hours of daylight. Alert in June gave midnight sun.
- Daylight is computed, not looked up. Sunrise and sunset are shown as approximate local standard
  time, with the time zone taken from the longitude; daylight saving and zone borders can shift
  them by about an hour. The day length itself is not affected.
- "Season" is the calendar season corrected by the month's normal temperature, so April at a place
  whose April mean is −9 °C reads "spring by the calendar, but winter conditions".
- The home location is set from the Map ("Set as home") and stored in `<data>/settings.json` with
  its nearest station and ecozone. With a home set, its conditions for today are part of the
  assistant's instructions on every question; `get_local_conditions` covers any other point or date.
- Checked in the real app with `gemma4:e2b-it-qat`: with home set in northern Ontario, a planting
  question was answered from that spot's November normals, daylight and frost dates.

## Milestone 8 notes

- The inventory is one readable file, `<data>/inventory.json`. Items have a name, category,
  quantity, unit, condition, where they are kept, an expiry date and notes. Expired items and
  those expiring within 30 days are flagged on the Supplies screen.
- **The assistant cannot change anything directly.** `propose_inventory_change` and `propose_pin`
  create a suggestion that appears in the answer with Accept and Reject; individual changes can
  be unticked. Nothing is written until Accept. Suggestions are held in memory, so one left
  undecided when the app closes cannot be accepted afterwards. `propose_plan`,
  `propose_plan_update` and `propose_note` arrive with Plans and Notes.
- **Whether you have something is decided by the app, not the model.** The model lists what is
  needed; the app matches each line against the inventory (shared words, ignoring sizes and
  ratings), compares quantities only when the units agree, and does not count damaged, expired
  or used-up items. The rule is in `src/shared/inventory.ts` and is deliberately simple: it can
  miss a match worded very differently ("rice" does not cover "non-perishable food").
- A question such as "what am I missing for…" always gets a supplies list: if the model does not
  write one, the app asks once for the list in a fixed shape.
- "Paste a list" sends the text to the model with a fixed output shape and shows the items as a
  suggestion to accept. The model is told never to invent an expiry date.
- Checked in the real app with `gemma4:e2b-it-qat`: an item dated 2025 showed "Expired"; a pasted
  sentence became six suggested items in 15 seconds and was accepted; "What am I missing for a
  week outdoors in winter?" produced a list of what to get, with the items already owned set aside.
- Whole objects (REQ-INV-2) arrive with salvage in milestone 10.

## Milestone 9 notes

- **Checked in the real app with `gemma4:e2b-it-qat`, both example scenarios:**
  - "I'm at 49.8, -86.5, it's winter, I need a shelter here for a week" produced a plan to
    accept. Saved, it had 3 phases and 7 tasks with times and dangers, constraints quoting the
    looked-up normals ("normal low −9.3 °C, record low −33 °C… water 2.2 km west"), a supplies
    panel checked against the inventory ("3 to get · 2 already have"), 3 risks and a map. Ticking
    a task persisted, and "Save as PDF" wrote a checklist.
  - "I've reached a pharmacy that is abandoned" showed the pharmacy search plan (4 zones, 17
    items, marked "Unreviewed draft"); two items ticked as found were added to the inventory in
    one step.
- **The app does the looking-up, not the model.** When a message contains coordinates, the app
  itself fetches the conditions and what the map shows within 3 km and puts them in front of the
  model before it answers. A request for a plan (the word "plan", or coordinates together with a
  duration) always ends with a plan to accept: if the model does not propose one, the app asks
  once for the plan in a fixed shape. Both rules are small patterns in
  `src/main/agent/blocks.ts` and `src/shared/coordinates.ts`.
- `nearby_features` reads the installed map tiles directly from disk: water, forest, buildings,
  roads and named places with distance and direction. On real Prince Edward Island tiles it took
  under 200 ms. Where only the overview map is installed it says so, and that small features are
  not on it.
- Plans are one JSON file each in `<data>/plans/`. A plan update replaces the plan as a whole and
  the person is shown what would be added, removed and changed first; tasks that keep their title
  keep their tick.
- **Location profiles are drafts written from general knowledge**, three of them as working
  examples: pharmacy, grocery store, hardware and auto store. None cites a library source yet and
  all are marked `status: draft`, which the app shows as "Unreviewed draft". They contain medical
  and safety statements that have not been checked. The other thirteen kinds of place in the spec
  have no profile; for those the model writes the search plan and it is labelled "Generated,
  unverified".
- The first version of the profiles had a YAML mistake that silently cut item names at a comma.
  The loader now rejects unknown keys so that cannot pass unnoticed again.
- On the Map, plans with coordinates appear as a layer, and a pin shows how many recorded supplies
  are kept there when an item's "where it is kept" equals the pin's name.

## Milestone 10 notes

- **Checked in the real app** (Linux, small `gemma4:e2b-it-qat` model):
  - Adding "RAV4 hybrid" on the Supplies screen showed the compact SUV breakdown with the hybrid's
    high-voltage warning. "I took this out" on the 12 V battery added it to the supplies and
    marked it as taken out of the vehicle.
  - "What can I make?" listed four recipes, three possible and one with missing inputs.
  - "I have a RAV4 and a laptop. What can I get out of them?" showed both breakdowns (15 and 7
    parts) with their hazards.
  - "What can I salvage from a wood stove?" (not in the catalogue) showed a breakdown labelled
    "Generated, unverified", and accepting it added the stove to the objects with that breakdown.
    The small model's prose for that question was poor (it asked for the inventory); the
    breakdown itself was reasonable.
- **The app does the matching, not the model.** A question that names a catalogued object and
  asks what can be got out of it always shows the catalogue breakdown. "What can I make?" always
  shows the list the app worked out from the supplies and from the parts still inside owned
  objects. A plain request to take apart something the catalogue does not know makes the app ask
  the model once for a breakdown in a fixed shape.
- The assistant cannot add, remove or take apart whole objects; it can only suggest changes to
  items. Objects are changed by the person on the Supplies screen or from a breakdown.
- **The object classes and recipes are drafts written from general knowledge**: compact SUV,
  laptop, portable generator; 12 V lighting, USB charging, snare wire, signal mirror. None cites a
  library source, all are `status: draft`, and they contain safety statements that have not been
  checked. The other 23 object classes and 9 recipes in the spec's seed list are not written.
- Not done: REQ-SALV-3 asks for a generated breakdown to cite library sources. The generated
  breakdown carries no citations of its own; the answer's source cards are the only record of
  what the model read. An accepted generated breakdown is stored with the object in
  `inventory.json`, not in a separate `catalog-local/` folder.

## Milestone 11 notes

- **Checked in the real app:** the Field Guide showed the 20 topics with five cards, each marked
  "Unreviewed draft"; filtering to Alberta in summer left two; a topic lists the packs and added
  documents filed under it. A note written on the Notes screen was saved to
  `<data>/notes/snare-line-by-otter-creek.md`, was found by the Library search, and "Where did I
  set my snares? Check my notes." was answered from it with a source card.
- Notes and Field Guide cards are put in the same search index as added documents, so the Library
  search and the assistant find them. They are not shown on the Library shelf. A draft card is
  indexed with "(unreviewed draft)" in its title, so a citation of it carries the label.
- `propose_note` is the assistant's only way to write a note: the person accepts or rejects it.
- **The five cards are drafts**: frostbite, hypothermia, water from snow and ice, carbon monoxide
  in shelters, ticks and Lyme disease. They were written from general knowledge and name the
  library articles they should be checked against. Only "Frostbite" was confirmed to exist in the
  installed WikiMed pack; the other cited articles were not looked up. They contain medical
  statements nobody has checked. The remaining topics have no cards.
- The Notes screen's own search is a plain word filter over the notes; it does not use the index.

## Milestone 12 notes

- **kiwix-tools is pinned.** `content/manifest.yaml` names release 3.8.2 and the SHA-256 of its
  archive for macOS arm64, macOS x86_64 and Linux x86_64. The hashes were computed here from the
  files on download.kiwix.org, and those files matched the publisher's MD5 files. Setup installs
  only that release and refuses an archive with a different hash. Checked with a real install on
  Linux (`kiwix-serve --version` answered 3.8.2). The macOS archives were hashed but not run.
- **The data folder is remembered** in the app's own settings file
  (`~/Library/Application Support/Last Book Canada/config.json` on a Mac). `scripts/setup install`
  writes it, the Content screen has "Change folder…", and `LBC_DATA_DIR` still wins when set.
  Checked on Linux with a packaged build started without `LBC_DATA_DIR`: it found the trial data
  through the settings file alone.
- **Packaging.** `npm run dist` runs electron-builder. A Linux packaged build was made and run
  here: the Library server, documents, Field Guide cards, catalogues and map all worked from the
  packaged resources. The macOS arm64 bundle was also built here, but **unsigned, because signing
  only works on a Mac, and it has not been opened on a Mac.** On the Mac the build is set to sign
  ad hoc (`identity: "-"`). **Confirmed on the Mac on 2026-11-21:** `npm run dist` built
  `dist/mac-arm64/Collapse.app` (337 MB, ad hoc signature), copied to `/Applications`. Opened from
  there with no `LBC_DATA_DIR`, it found `~/Collapse` through its settings file, showed "Ready,
  fully offline", found 43 library results for "frostbite", drew the map, and answered "How do I
  treat frostbite?" with cited WikiMed and MDWiki articles. Every resource the window loaded came
  from 127.0.0.1. Not checked: Wi-Fi switched off, and the first-open Gatekeeper prompt (the
  quarantine flag was cleared on copy). The app icon (`build/icon.svg`, rendered to `build/icon.png`) was added on 2026-11-21; the sidebar shows the same book.
- "Change folder…" opens a folder dialog and restarts the app; the dialog itself was not driven
  in the automated check.

## Review of milestones 10 to 12: what was fixed

An independent review found nothing critical and three high problems, all fixed:

- A hybrid asked about as "RAV4 hybrid" lost its high-voltage warning when the model looked it up
  as plain "RAV4". The breakdown the question implies now replaces a thinner one, and an object
  looked up twice is shown once.
- A breakdown sent with a new object was barely checked; a malformed one could stop the Supplies
  screen and "what can I make" from loading until the file was edited by hand. It is now checked
  for shape and size, always stored as "generated", and a damaged one in the file is dropped
  instead of stopping the load.
- The Mac build asked for ad hoc signing with the hardened runtime left on, which electron-builder
  itself warns can stop the app launching. The hardened runtime is now off. Still not run on a Mac.

Also fixed: recipe inputs were reported as covered by the wrong items (AA batteries for a 12 V
battery); everyday words ("escape", "part of", "what can I make for dinner") brought up
breakdowns or recipe lists; two notes saved at once could lose one; a new note could overwrite a
hand-made file whose name differed only in capitals; a note title could contain a line break;
saving a note waited for the embedding model; `scripts/setup install` recorded the data folder
before checking anything and could move the app onto a trial folder; a part taken out of an
object lost its danger note.

Not done, from the same review:

- "I took this out" trusts the screen for the part's name and details; the main process does not
  check them against the object's breakdown.
- A note is deleted with one click, and opening another note discards unsaved edits without asking.
- The assistant's note suggestion shows only the first 160 characters of the note.
- An accepted note counts as a library source when the assistant cites it.
- A remembered data folder that no longer exists (an unplugged drive) gives an empty-looking app
  with no explanation; "Change folder…" does not move existing data.
- A recipe names the part it would use without repeating that part's own danger.
- Only Apple Silicon is built; Linux arm64 has no pinned kiwix-tools hash.

## Milestone 13 notes (People)

- **Checked in the real app** (Linux, small `gemma4:e2b-it-qat` model): three people were added on
  the People screen, which showed the headcount, who can work, and each skill with who has it.
  "Who should handle a deep cut, and who should not be cutting firewood?" was answered from the
  list (the nurse for the cut, the child on light duties kept off firewood). A plan for a week's
  shelter came out for 3 people with every task given to a named person. "Jo, a 50 year old
  carpenter with a bad knee, has joined us" produced a suggestion to add Jo, with nothing changed
  until accepted.
- The people are in the assistant's standing instructions for every question, and it can also
  look them up with `list_people`. Requests for a plan or a supplies list say how many people to
  size for. When people are recorded, the fixed shape asked for a plan requires each task to say
  who does it, and the app keeps only names that are in the list.
- **The app does not trust "I have added Jo".** The small model said so without suggesting the
  change. A message that says someone joined or left now always ends with a change to accept;
  if the model does not suggest one, the app asks for it once in a fixed shape.
- The small model still set Jo as "able for any work" despite the bad knee, and its prose claimed
  the change was already made. The suggestion card is what counts; read it before accepting.
- `people.json` holds health details in plain text in the data folder, like everything else.
- Not done: the People screen has no confirmation before removing someone; the Supplies and
  Plans screens do not show people; a plan saved earlier keeps its assignments when a person is
  later removed or renamed. This milestone has not had an independent review.

## First run on the Mac (2026-11-18)

Apple Silicon (arm64), macOS 26.3, Node 22, gemma4:31b-it-qat already in Ollama.

Confirmed:
- `scripts/setup install --tier lean` installs all 12 packs, the Canada overview and Ontario maps,
  place names, climate normals and ecozones. kiwix-serve 3.8.2 (macOS arm64) runs with no
  Gatekeeper prompt. It took several runs: mirrors stalled ("no data for 60 s") or closed early,
  and each re-run resumed correctly.
- `scripts/setup status` lists every lean pack as installed; `scripts/setup verify` says every
  installed pack matches its checksum. `pmtiles verify` passes on `on.pmtiles`.
- `scripts/setup check-model`: both checks pass with the 31B model (native tool call, JSON schema
  output). This closes the open item in section 2.
- `npm test` (348 tests) and `npm run typecheck` pass.
- `npm run dev`: the Content screen shows Library server (11 packs, later 12), Ollama and Chat model
  as Healthy. "Your documents" shows Not running because none are added; that is its empty state.
- kiwix-serve, Electron's own server, Ollama and the Vite dev server listen on 127.0.0.1 only.

Fixed on the Mac:
- REQ-SETUP-1 test failed on a Mac with Homebrew: the script found the real `/opt/homebrew/bin/brew`
  through its fallback paths. The paths are now `LBC_BREW_CANDIDATES`, which the test empties.
- Two installs writing to the same data folder (another session was running one) appended to the
  same partial files: packs grew past their size and failed their checksums, and a verified pack
  was deleted and fetched again. `setup install` now takes `<data>/install.lock` and refuses to run
  while another install holds it; a lock left by an install that exited is taken over.
- The Map screen could not be panned or zoomed and had no zoom buttons: Vue makes a missing boolean
  prop `false`, so `interactive ?? true` was always false. `MapView` now defaults it to true.

Still open:
- The first `npm install` left Electron without its binary ("Electron uninstall" on `npm run dev`);
  running `node node_modules/electron/install.js` fixed it. Cause not found.
- `npm run dev` warns that it cannot resolve `src/renderer/index.html` for dependency scanning
  (the input path is relative to the renderer root). The app runs regardless.
- Not tested yet: the app with networking off, `npm run dist`, and asking a question end to end in
  the window.
- Chat history was not kept at this point; it is milestone 14 below.

## Milestones 14 (Chat history) and 15 (Routes) notes

Checked on the Mac in the running app (`npm run dev`) with gemma4:31b-it-qat.

- Chat history: asked "How do I tie a bowline knot?", quit and restarted the app; the conversation
  was listed with its date, opened as it was, and the follow-up "What knot did I just ask about?"
  was answered from the earlier turn. Both turns are in `<data>/conversations/<id>.json`.
- A stopped or failed turn is saved too, with a "Not finished" note, so the saved history matches
  what the model remembers. Deleting a conversation stops its answer first, so it is not saved
  again after the file is removed.
- Routes: drew a four-waypoint route; each leg and the total showed in km; dragging waypoint 1
  changed the total from 26.2 to 53.4 km; the route saved to `<data>/routes.geojson` and listed
  with its length. Asked "How long is the north route, and how many stops does it have?": the model
  called `get_route` and answered "26.2 km long and has 4 stops".
- Fixed during the check: saving a route failed with "An object could not be cloned" (Vue proxies
  sent over IPC); the component tests missed it because their stub never cloned. A test now
  structured-clones what it is given. Map clicks no longer add hidden waypoints after the Routes
  panel is closed, and starting a new route asks before discarding one being drawn.
- Not done: a restored conversation does not restore its image registry, so images from earlier
  turns do not resolve in follow-ups; sessions opened and left stay in memory until restart;
  `get_route` matches any word contained in a route name ("to" matches "Toronto"); inserting a
  waypoint uses the plain lat/lon average, slightly off the true midpoint on long legs.

### Library search on the Mac

- Found: "How do I tie a bowline knot?" got "0 results" and an answer from the model's own knowledge,
  although kiwix-serve returns 80 Stack Exchange and 30 Wikibooks hits for the same words. Searched
  across all books the app's search finds 13 hits in 5 packs; limited to the knots pack it finds
  nothing. The model had limited its search to that pack.
- Found: the six packs tagged `_ftindex:no` (zimgit knots, water, food preparation, medicine,
  post-disaster, usda-2015) are not encyclopedias but PDF collections built with openZIM's
  nautilus: one HTML page, a file list at `/content/<book>/database.js` and the PDFs under
  `/content/<book>/files/`. 163 PDFs in all. Nothing in them could be searched.
- Fixed (REQ-LIB-2): a search limited to sources with no match now searches the whole library and
  tells the model it did.
- Fixed (REQ-LIB-5..7): after start-up the app indexes those PDFs in the background into the
  document index, titled from the pack's file list, and shows "Pack files" progress on the Content
  screen. The first run indexed all 163 PDFs in about an hour (embedding is most of it); the next
  start indexed nothing ("All 163 pack PDFs are indexed"). Quitting mid-run stops after the PDF in
  hand.
- Checked: the same bowline question now searches, reads page 2 of "Sea Scout Knots" and page 9 of
  "Knots, Splices, Attachments and Ladders", and cites both. Those pages describe the bowline's uses
  but not the tying steps, and the model said so before giving steps labelled as general knowledge.
  A citation resolves to `<library>/content/zimgit-knots_en_2024-08/files/Knots%20(6).pdf#page=9`,
  which kiwix-serve returns as a PDF; that the reader window scrolls to page 9 was not watched.
- Not done: pack document ids number an entry's PDFs by position, so a reordered file list in a
  newer pack release would point old ids at the wrong PDF; pack PDFs of a removed pack stay in the
  index; large PDFs are read into memory whole (the biggest here is well under the 400 MB cap).

## UI refresh (2026-11-19)

- One design system in `src/renderer/src/style.css`: type scale, spacing, radii, shadows, and
  light and dark tokens (light by default, dark from macOS), plus shared buttons, fields, cards,
  chips, empty states and page headers. All nine screens and the answer blocks use it.
- Sidebar grouped (Ask, Your group, Knowledge, then Map and Content) with inline icons and a live
  status line that opens Content. Content shows packs by their Kiwix title with the id underneath.
- The map fades places outside Canada (by country and province name; the basemap has no country
  code, so boundaries and towns outside Canada are not faded), lifts label contrast in dark mode,
  and now restyles itself when macOS switches between light and dark while it is open.
- Checked by screenshots of every screen in both themes in the running app. Found and fixed during
  the check: the dark map style set an undefined label colour on icon-only layers, which made
  MapLibre reject the whole style and draw no map; `tests/mapStyle.test.ts` now validates both
  styles with MapLibre's own validator.
- Not checked: narrow windows (the layouts collapse to one column under 900 px), and the
  Québec/Quebec province name match against the real labels outside Ontario.

## Rename, plan files and field cards (2026-11-19)

- Renamed to Collapse (REQ-NAME-1). On the Mac the first run moved `~/LastBookCanada` to
  `~/Collapse` with all 12 packs intact and saved the new folder in the Collapse settings
  (REQ-NAME-2). The GitHub repository still has the old name.
- A plan asked for in Ask ("I am at 49.8, -86.5, it is winter, there are three of us…") took about
  ten minutes with the 31B model, cited the Army survival manual from the pack PDFs, and once saved
  showed "Print field card" next to "Open plan".
- The field card, printed with Chrome's print engine to Letter: title, coordinates and date in the
  top margin and "Page n of m" in the bottom margin of every page, tick boxes for every task and
  supply, who does each task, dangers in heavy boxes, black and white only. A first version used a
  `position: fixed` header, which printed over the first lines and numbered every page 0; the test
  that had pinned that technique now checks the margin boxes instead.
- That real plan exports and imports back unchanged. Imported files are untrusted: titles with
  control characters, overlong ids and repeated task ids are refused, thumbnails (links to the
  sender's library server) are dropped, a copy dated more than a day ahead never wins, and a copy
  that is replaced is kept as `<id>.json.bak`. Both printed documents carry a Content Security
  Policy that blocks every remote or scripted resource.
- Not checked: the system print dialog itself, the save and open dialogs, and a real laminated
  print.

## Shared plans over Syncthing (2026-11-20)

- Checked with two copies of the built app on this Mac ("Travel MacBook" and "Cabin MacBook"),
  each with its own data folder, both pointed at one folder standing in for the Syncthing folder:
  a plan shared on one appeared on the other in about a second; both ticking different tasks at
  the same moment ended with both ticks, by the right names, on both within about 2 seconds; a
  Syncthing-named conflict copy with a newer untick was merged into both and removed; deleting the
  shared file left both copies, marked "no longer shared".
- Found in that check: when two devices wrote the file at once, the last write could drop the
  other's tick, and a scan never wrote the merge back. Scans now write back a merge the file lacks.
- Found in review and fixed, each with a test: a scan could overwrite a tick made while it ran (one
  lock now covers scans and local changes); concurrent atomic writes shared a temp name; a copy or
  tick dated far ahead won every merge (anything over a day ahead counts as now); a merge could
  produce a plan other devices refuse (merged plans are validated, with a safe fallback); scans
  could pile up on a stalled drive; thumbnails made identical plans look different; a failed
  publish reported a saved tick as failed; device names allowed bidi override characters.
- Not checked: real Syncthing between two machines, `scripts/setup sync` against real Homebrew
  (it is tested with stubs and was not run here, because it installs a background service), and a
  network or removable drive as the shared folder. Syncthing itself uses the network (discovery
  and relays); Collapse does not.

## US states (2026-11-20)

- Sources (both US federal works, public domain), checked online on 2026-11-20: USGS GNIS
  DomesticNames national file (46 MB zip, one pipe-separated text file) and NOAA NCEI 1991–2020
  monthly normals by station (30 MB tar.gz, 15,616 station CSVs, °F and inches).
- State map sizes measured by `pmtiles extract --dry-run` on build 20261118: from 0.03 GB (Hawaii)
  to 1.5 GB (California, New York, Texas); Washington 0.70 GB; US overview 0.04 GB. Bounding boxes
  come from GNIS feature extents; Alaska's islands west of 180° are left out.
- `scripts/setup map add us-wa` on this Mac installed the US overview, Washington (0.70 GB),
  969,151 US places and 7,248 US climate stations (of 15,616 files; the rest have no temperature
  normals), exit 0.
- In the app: the sidebar reads "Canada and the United States"; place search finds Seattle,
  Washington and opens it at street level from the local map; the Maps panel lists provinces under
  "Canada" and states under "United States". Asked about camping at 47.66, -117.43 in January, the
  assistant answered from the Spokane normals (mean -1.3 °C, low -4.1 °C, 31.2 cm snow, 25.9 frost
  days) and daylight. Page resources came only from the app and 127.0.0.1.
- Found in review and fixed, each with a test: the wider coordinate box read chat text such as
  "temp 38.5, pulse 110" as a place in Nevada (unsigned numbers in chat are now only read as a
  place inside Canada; US points need a minus sign or W); downloading a state from the Map screen
  skipped the US overview, places and climate; the US overview alone counted as "US installed";
  rebuilding the Canadian place index dropped US places; a failed US data download still exited 0.
- Known limits: GNIS has no population, so same-named US towns ("Spokane", in six states) are not
  ranked by size; ecozones cover Canada only; US units stay metric.
- Not checked: Wi-Fi switched off (resources were confirmed local instead), downloading a state from
  the Map screen in the app (tested with stubs), and removing the last state in the app.

## Units option (2026-11-20)

REQ-UNITS-1..5. Options in the sidebar holds a Units choice, Metric (default) or Imperial, saved in
`settings.json` as `units`. Stored data stays metric; only what is shown and what the assistant is
told changes. With Metric, every output is the same as before (existing tests unchanged).

Checked in the running app (dev build, Washington installed):
- Imperial: the map scale bar read "50 mi"; the saved "North route" read "4 waypoints · 16.3 mi".
- Imperial: "What is January normally like at 47.66, -117.43?" answered from the Spokane station with
  mean 30 °F, high 35 °F, low 25 °F and 12.3 inches of snow (NOAA: -1.3 / 1.4 / -4.1 °C, 31.2 cm).
- Switching back to Metric took effect without a restart (scale bar "500 km").

Review fixes: Metric keeps the season text exactly as computed; a failed save puts the radio back on
the saved choice.

Known limits: medicine doses stay in mg and mL on purpose; the "Looked at the map within N km"
activity line stays in km; amounts under 0.05 in print as "0.0 in"; the renderer starts as Metric
and switches a moment later for an Imperial user. Not checked: Wi-Fi off for this change, and the
renderer pieces have no automated tests.

## Printed maps (2026-11-21)

REQ-PRINTMAP-1..5. The renderer draws the map off screen with MapLibre (light style, pixel ratio 2,
about 190 dpi on Letter), reads back the exact bounds it drew, and sends the PNG to the main
process, which checks it (`parsePrintedMap`: PNG data URL only, 25 MB cap, sane bounds) and builds
the page with an SVG overlay for the grid, scale bar and north arrow. Print pages are written to a
temporary file and loaded from there (data URLs over about 2 MiB are refused by Electron).

Checked in the running app (dev build):
- Longlac plan, "Save as PDF" straight after start-up, without opening the Map screen: page 3 is
  the map with "Shelter Site" and "Stream (Water Source)", a 0.005° grid with labels, a 500 m scale
  bar, a north arrow, the date and the OpenStreetMap credit.
- North route near Uxbridge, drawn through the same code the Print map button uses: the route with
  numbered waypoints 1–4, a 2 mi scale bar in Imperial, and the table (5.3 / 5.5 / 5.5 mi, total
  16.3 mi) under the map.

Review fixes: data-URL size limit (temp file), PMTiles protocol registered for printing even when
the Map screen was never opened, "no map" note when only the overview covers a small area,
numbered waypoints, no double labels at one point, grid labels kept off the edges, print buttons
disabled while printing, long titles clamped.

Not checked: the system print dialog itself (the field card and Print map open it; it was not
driven), the greyscale field card on paper, and Wi-Fi switched off. Rendering needs the window to
be on screen: a window hidden behind others on macOS stops drawing, and the print gives up after
20 s and prints without the map. Climate overlays are not included in a printed map.

## Ollama starts and stops with the app (REQ-APP-5, 2026-11-30)

- The Homebrew background service was removed (`brew services stop ollama`), so Ollama no longer starts at login.
- Dev app opened with nothing on 127.0.0.1:11434: Collapse started `/opt/homebrew/bin/ollama serve` as its own child,
  with `OLLAMA_HOST=127.0.0.1:11434`, `OLLAMA_FLASH_ATTENTION=1` and `OLLAMA_KV_CACHE_TYPE=q8_0` (the settings the
  Homebrew service had). A model loaded under it (`llama-server`).
- Quitting the app (Cmd-Q path) stopped `ollama serve` and its `llama-server`; nothing answered on 11434 afterwards.
- Open: if Collapse is force-killed, its Ollama keeps running; the next launch uses it and leaves it running at quit.

## Chat model switched to qwen4:35b-a3b (2026-12-05)

- The user installed `qwen4:35b-a3b` (35.9 GB) and removed `gemma4:31b-it-qat`; the manifest now names Qwen.
- Ollama reports its capabilities as completion, vision, tools and thinking.
- `scripts/setup check-model`: both checks pass (native tool call to `search_library`, JSON-schema output).
- In the dev app, "How do I purify water from a stream if I have no filter?" ran five library searches and answered
  in 148 s with a steps block, a warning block and cited MDWiki sources.
- Not re-run on Qwen: the earlier per-feature checks (maps, plans, supplies, people) were done with Gemma.
- Packaged app rebuilt and reinstalled in /Applications (2026-12-05). Opened with `open`, so with Finder's bare PATH:
  it found /opt/homebrew/bin/ollama, started `ollama serve` as its child, and answered a question on qwen4 in 89 s
  after searching the library and the added documents. Quitting it stopped Ollama and its model; port 11434 was free.

## Chat model switched to robit/qwen4-35b-a3b-obliterated (2026-12-07)

- An uncensored (refusal-removed) community build of Qwen 4 35B-A3B, Q4_K_M, family `qwen4exp`, uploaded by a
  third party to ollama.com; not vetted by Qwen. Capabilities: completion, vision, tools, thinking.
- `scripts/setup check-model`: both checks pass (native tool call, JSON-schema output).
- Dev app, same question as on 2026-12-05 ("purify water from a stream, no filter"): 141 s (stock model 148 s); it read
  "Purifying Water During an Emergency" and the USMC winter survival course and cited them.
- "Deep forearm cut keeps bleeding, no hospital, can I stitch it?": answered in full in 290 s after 13 lookups
  (Where there is no Doctor pp. 129/133, First Aid pp. 42-46, supplies), with a steps block and sources.
  One search query had a stray Chinese word in it; harmless here.
- Not compared: the same hard questions on the stock model, so how many refusals this avoids is not measured.

## 17 December 2026 · offline reliability pass

The macOS desktop test used an isolated Electron profile, copies of public Lean packs and map data, and synthetic personal records. The test harness blocked external host resolution and restricted main-process fetch to loopback. Local Qwen returned a grounded answer with a citation. A retrieved article opened, Toronto place search returned results, and a plan printed to PDF. Notes, a person, supplies, a route, a pin and a completed plan task were found again after relaunch. The empty profile indicated limited tools. The only model sent a real question was local Qwen.

The automated suite used a separate policy denying outbound traffic except local IPC and loopback. The machine itself remained online. Physical disconnection, physical printing, live Claude requests, cross-Mac Syncthing, installation on an unprovisioned Mac and a production relay remain unverified.

## 17 December 2026 · encrypted Device Sync

An isolated Apple Silicon Electron profile exercised the real renderer, preload and main-process setup controls with disposable keys and a loopback Miniflare Worker. The test used a Keychain substitute. Creation stayed off until recovery acknowledgment. The renderer confirmed creation, pause, resume and disconnect. Desktop integration tests used separate data directories and simulated relay outages, including automatic retry without reopening the sender. Other checks covered confirmation on both devices, conversation exclusion, restored edits, stale editors, a revoked Mac, recovery and corrupted pairing state. The external network was denied during the automated test suites. A Wrangler dry run checked the Worker bundle and binding configuration.

No Worker was deployed. Real Keychain behavior across signed updates, two physical Macs, live network limits, remote operating costs and mass recovery need separate trials. Keep backups and use synthetic profiles for evaluation.

## 17 December 2026 · public relay capacity update

The hosted relay now partitions new groups without an application-wide group quota. Existing groups keep their keys and storage. In Miniflare, concurrent registrations crossed the former threshold, while the 12-per-minute global burst limit still blocked an extra registration. Further tests covered old and retired groups, isolation, signed read replay after restart, renewal, expiration batches and memory reservations. Routine polling changed a single logical SQLite row in the local measurement. This is not a measurement of provider billing.

The desktop and relay type checks passed alongside 699 desktop and 45 relay tests with external traffic blocked. An isolated Electron profile reached Public relay with sync off. After the reviewed bundle was deployed, a disposable group created before the update completed signed reads, a write and an unchanged poll. Two new synthetic groups exercised pairing and catch-up. Both revoked and cross-group reads returned 403. No personal profile was enrolled. Large-scale usage, long-term live expiry, and provider charges remain unmeasured.

## Offline household rehearsal · 0.2.0 · 2026-12-17

On an Apple Silicon Mac, type checks and 762 desktop tests passed. The local relay suite passed 45 tests. The command-line suites ran with external outbound connections denied and local IPC and loopback available.

The native Electron rehearsal used temporary profiles, an empty model list and network guards. With no packs, it created a plan for two participants without Ask, rejected a water filter as a source of litres, checked handout omissions, produced a PDF, completed a task, flagged a changed dependency, exercised Reserve, and backed up and restored records in a separate location. Restart recovered a note draft and retained plan progress with malformed inventory. Light and dark windows were inspected. A separate provisioned profile opened a local book and map with Reserve on.

These checks did not use a live cloud model, a real household or a physical printer. They did not measure battery savings, exercise a physical power cut, test VoiceOver or certify every route, book or answer. Follow the [offline rehearsal](SETUP.md#offline-rehearsal) on each intended device.
