# Collapse — build specification

(Formerly "Last Book Canada"; renamed by REQ-NAME-1.)

Working title. A self-hosted macOS desktop app: an offline survival and rebuilding library for
Canada, with a local model (Qwen 4 35B-A3B, an uncensored community build, on Ollama) that can search and read everything in it,
answer with cited sources, and build plans around where you are and what you have.

This document is the handoff to the implementing model. Build the milestones in order. Each
requirement has an ID; a milestone is done when every acceptance check under it passes.

## 1. Decisions already made

| Topic | Decision |
|---|---|
| Platform | macOS on Apple Silicon, 64 GB RAM. No Windows or Linux build. |
| Shell | Electron, TypeScript, Vue 3, Vite (`electron-vite`). |
| Audience | One person on one computer. No login, no accounts, no telemetry, no auto-update. |
| Network | Every local server binds to `127.0.0.1` only. The app works with networking off. |
| Model runtime | Ollama at `http://127.0.0.1:11434`, started and stopped with the app (REQ-APP-5). Chat model `robit/qwen4-35b-a3b-obliterated` (refusals removed; was `qwen4:35b-a3b` until 2026-12-07, `gemma4:31b-it-qat` before that). |
| Containers | None. No Docker. Helper programs run as child processes of the app. |
| Content storage | Outside the repo, in a data directory (default `~/Collapse`, override `LBC_DATA_DIR`). The repo holds code, the content manifest and the small catalogs in `content/`. |
| Setup | One idempotent script, `scripts/setup`, that Claude Code or a person can run. |
| Tiers | Lean, Core, Extended, each containing the one before. Modelled on lastbook's Small / Medium / All, with Canadian maps and data. |
| Maps | One pack per province or territory, Ontario by default, plus an always-installed overview. |
| Languages | English first. French content is an optional pack. |

## 2. Things the implementing model must verify first

Milestone 0 checked these; the results, corrections and what is still open are in
`docs/verified.md`. Read it before building on any of them.

1. `kiwix-serve` has a macOS arm64 build (kiwix-tools releases), and its search endpoint returns
   machine-readable results (expected: `/search?pattern=…&books.name=…&format=xml`).
2. `gemma4:31b-it-qat` accepts `tools` on Ollama's `/api/chat` and returns `tool_calls`, and
   accepts a JSON schema in `format` for structured output. If either fails, use the fallbacks in
   REQ-AI-3 and REQ-BLOCK-6.
3. The Ollama tag of a small embedding model (expected: `embeddinggemma`; alternative
   `nomic-embed-text`).
4. The `pmtiles` CLI can extract a bounding box (or a boundary polygon) from the current
   Protomaps daily build over HTTP, and the resulting size of the Ontario extract at max zoom 15
   and of the Canada overview at max zoom 8. Record both in `docs/verified.md`.
5. Download URLs, formats and licences of the Canadian government datasets in section 7.3.
6. Licence terms of each PDF in section 7.4 before adding it to the manifest.
7. The licence of lastbook's guides and catalogs (github.com/Immortal-Protocols/lastbook). Reuse
   nothing from it unless the licence allows; this spec mirrors its structure, not its content.

## 3. Architecture

```
Electron main process
 ├─ Supervisor: starts, health-checks and stops child processes
 │    ├─ kiwix-serve   (serves every .zim in <data>/zim, 127.0.0.1:<free port>)
 │    └─ ollama serve (only when no Ollama answers; never a second copy)
 ├─ Content service:  reads content/manifest.yaml + <data>/state.json
 ├─ Index service:    SQLite (better-sqlite3) + sqlite-vec + FTS5 at <data>/index.db
 ├─ Agent service:    chat loop, tool dispatch, block validation, streaming over IPC
 ├─ Store service:    inventory, plans, pins, notes (files under <data>, see section 5)
 ├─ Salvage service:  object catalog + recipes, deterministic "what can I make" matching
 ├─ Geo service:      place search, nearby map features, climate lookup, sun times
 └─ Protocol handler: lbc://map/… serves byte ranges of .pmtiles files
Renderer (Vue 3)
 ├─ Ask          chat; answers are rendered blocks (sources, steps, map, checklist, …)
 ├─ Plans        saved plans with checklists, supplies and a map
 ├─ Supplies     inventory of items and whole objects, salvage breakdowns
 ├─ Library      browse and read ZIM content, PDFs
 ├─ Field Guide  curated topic cards (markdown)
 ├─ Map          MapLibre GL + PMTiles, place search, pins
 ├─ Notes        the user's markdown notes
 └─ Content      what is installed, what is missing, disk use
```

Rules:

- The renderer has `contextIsolation: true`, `nodeIntegration: false`, and talks to main through a
  typed preload API only.
- Library content is untrusted HTML. Render it in a sandboxed `<webview>` or `<iframe sandbox>`
  with scripts limited to the kiwix-serve origin, and block every non-loopback request with a
  `webRequest` filter.
- Search over ZIM content uses the full-text index already inside each ZIM, through kiwix-serve.
  Do not embed Wikipedia. Embeddings are only for PDFs, Field Guide cards, notes and user files.
- The model stays loaded with `keep_alive` and `num_ctx` of 16384 by default (configurable).
- The model never writes to the user's data directly. It proposes; the user confirms
  (REQ-AI-8).
- Matching that must be exact (inventory gaps, what a recipe needs, what an object contains) is
  done in code. The model explains and plans around the result; it does not do the bookkeeping.

## 4. Requirements

### Shell and setup

- **REQ-APP-1** When the app starts, the supervisor shall start kiwix-serve on a free loopback
  port and report each helper as healthy or failed in the Content screen.
- **REQ-APP-2** When Ollama is not reachable or the chat model is not installed, the app shall
  say which of the two it is and show the exact command that fixes it.
- **REQ-APP-3** When the computer has no network, every screen shall work with installed content.
- **REQ-APP-4** When the app quits, the supervisor shall stop every child process it started.
- **REQ-APP-5** When the app starts, or Check again is pressed, and no Ollama answers at the
  configured loopback address, the supervisor shall start `ollama serve` on that address, so it
  stops when the app quits; an Ollama that was already answering shall be used and left running.
  When the ollama program cannot be found, the app shall say so with `brew install ollama`.
- **REQ-SETUP-1** When `scripts/setup` is run on a fresh Mac, it shall check for Homebrew, Ollama,
  Node, kiwix-tools and pmtiles, install what is missing, and print what it did.
- **REQ-SETUP-2** When `scripts/setup install --tier <lean|core|extended>` is run, it shall
  download every pack in that tier and the tiers below it, resume partial downloads, verify the
  SHA-256 of each file, and skip packs already verified.
- **REQ-SETUP-3** When a Kiwix pack is installed, the setup script shall resolve the newest file
  for its `name` and `flavour` from the Kiwix catalog instead of using a dated URL.
- **REQ-SETUP-4** When `scripts/setup add <file-or-url> --topic <topic>` is run with a `.zim`,
  `.pdf`, `.md`, `.epub` or `.pmtiles`, it shall copy or download it into the data directory,
  record it in `<data>/state.json`, and queue it for indexing.
- **REQ-SETUP-5** When free disk space is less than the size of the requested packs plus 10 GB,
  the setup script shall stop before downloading and list what fits.
- **REQ-SETUP-6** When `scripts/setup status` is run, it shall print each pack as installed,
  partial, missing or failed checksum, with sizes, and exit non-zero if a pack of the installed
  tier is not installed.
- **REQ-SETUP-7** The repo shall contain a `CLAUDE.md` that tells Claude Code how to run setup,
  how to add content, and that content never goes into git.
- **REQ-SETUP-8** When the chat or embedding model is already present in Ollama, the setup
  script shall skip pulling it.
- **REQ-SETUP-9** When `scripts/setup install` is run with `--provinces <ids>`, it shall extract
  the overview and those provinces; without the flag it shall use `default_regions` from the
  manifest (Ontario). `scripts/setup map add <id>` and `map remove <id>` shall add or remove one
  province later.
- **REQ-SETUP-10** When a higher tier is installed over a lower one, the setup script shall
  download only the difference, and when a pack `replaces` another it shall delete the replaced
  file after the new one verifies.

- **REQ-NAME-1** The app shall be called "Collapse" everywhere it shows a name: window, sidebar,
  menu, the packaged .app, setup output and docs.
- **REQ-NAME-2** When `~/LastBookCanada` exists and `~/Collapse` does not, the app and setup shall
  rename it to `~/Collapse` once, before anything opens it; a data folder the person chose stays.
### Library

- **REQ-LIB-1** When a ZIM is present in the data directory, the Library shall list it by title
  and topic and open its articles in the in-app reader.
- **REQ-LIB-2** When the user searches, the Library shall return results across all installed
  ZIMs and indexed PDFs, grouped by source, within 2 seconds for ZIM results.
- **REQ-LIB-3** When a PDF or EPUB is added, the index service shall extract its text per page,
  chunk it, embed it, and make it searchable with page-level citations.
- **REQ-LIB-4** When the user opens a citation, the reader shall open the cited article or PDF
  page, scrolled to the cited section where the source allows it.
- **REQ-LIB-5** When an installed pack has no full-text index and is a collection of files, the
  app shall index the text of each PDF in it page by page, like an added document, titled from
  the pack's own file list and filed under the pack's topic.
- **REQ-LIB-6** When the assistant or the Library searches, the results shall include passages
  from those PDFs, cited to the pack and page, and opening one shall open that PDF at the cited
  page.
- **REQ-LIB-7** Indexing pack files shall run in the background after the app starts, skip files
  already indexed, and show its progress on the Content screen.

### Assistant

- **REQ-AI-1** When the user asks a question, the agent shall let the model call tools, run them,
  and stream the answer with numbered citations that open the source.
- **REQ-AI-2** The agent shall offer these read tools: `search_library(query, sources?)`,
  `read_article(source, path, max_chars?)` (returns text plus the article's image list),
  `search_documents(query, topic?)`, `read_document(id, page_range)`,
  `search_field_guide(query)`, `search_notes(query)`, `find_place(name)`,
  `get_local_conditions(lat?, lon?, date?)`, `nearby_features(lat, lon, radius_km, kinds)`,
  `list_inventory(filter?)`, `get_object_breakdown(object)`, `what_can_i_make(goal?)`,
  `get_location_profile(type)`, `get_plan(id)`.
- **REQ-AI-3** When the model does not support native tool calls, the agent shall use a JSON
  tool-call protocol in the prompt and parse it, with the same tools.
- **REQ-AI-4** When a tool returns more text than fits the remaining context, the agent shall
  truncate at a section boundary and tell the model that it was truncated.
- **REQ-AI-5** When the model answers without having called a search tool, the answer shall be
  marked "from the model's memory, not from the library".
- **REQ-AI-6** When the user has set a home location or given coordinates in the conversation,
  the system prompt or tool result shall include the province, ecozone, plant hardiness zone,
  climate normals for the nearest station for that month, daylight hours, and the date and
  season, and shall tell the model to adapt advice to them.
- **REQ-AI-7** When a question is medical, the answer shall cite at least one medical source or
  say that none was found.
- **REQ-AI-8** The agent shall offer these write tools, and each shall only create a proposal
  that the user accepts or rejects in the UI: `propose_note(title, markdown)`,
  `propose_plan(plan)`, `propose_plan_update(id, changes)`, `propose_inventory_change(changes)`,
  `propose_pin(lat, lon, name, note)`. No tool shall edit or delete user data without that
  confirmation.

### Answer blocks

The model's answer is a list of typed blocks, validated against a JSON schema, and each block
type has its own Vue component. Block schemas live in `src/shared/blocks/`.

| Block | Shows |
|---|---|
| `text` | Markdown prose with inline citation numbers |
| `sources` | One card per cited source: title, pack, the quoted passage, thumbnail if any, "Open" button |
| `steps` | Ordered steps: title, instruction, optional image, optional warning, optional time, citations |
| `image` | One image from a library source with caption and citation |
| `map` | Inline map: centre, markers, lines, areas; "Open in Map" button |
| `checklist` | Checkable items; state saved if the block belongs to a plan |
| `supplies` | Table of needed items with have / need / missing and suggested substitutes |
| `salvage` | Tree of an object's components, what each yields, tools needed, hazards |
| `search_plan` | For a location type: zones of the building, what to look for in each, priority, use, hazards |
| `plan` | Summary card of a proposed or saved plan with "Save" or "Open" |
| `warning` | A hazard callout |

- **REQ-BLOCK-1** When the model finishes an answer, the agent shall validate every block against
  its schema and the Ask screen shall render each with its component.
- **REQ-BLOCK-2** When an answer cites sources, it shall include a `sources` block, and clicking
  a citation number or a source card shall open that article or PDF page in the reader pane
  beside the chat (REQ-LIB-4).
- **REQ-BLOCK-3** When a source card is shown, it shall display the passage the answer relied on,
  taken from the tool result, not rewritten by the model.
- **REQ-BLOCK-4** When the user asks how to do something, the answer shall use a `steps` block in
  the order the steps are performed.
- **REQ-BLOCK-5** When a block shows an image, the image shall be one returned by `read_article`
  or `read_document` from an installed source, shown with its citation. The app shall never show
  a generated or remote image.
- **REQ-BLOCK-6** When a block fails validation, the agent shall ask the model once to repair it,
  and if it fails again shall render that block as plain text.
- **REQ-BLOCK-7** When a `map` block is shown, it shall render offline from installed map packs,
  and markers outside installed provinces shall render on the overview with a note that detail
  is not installed.
- **REQ-BLOCK-8** When blocks stream, the Ask screen shall render each block as soon as it is
  complete, without waiting for the whole answer.

### Supplies (inventory)

- **REQ-INV-1** When the user adds an item, the Supplies screen shall store its name, category,
  quantity, unit, condition, where it is kept, expiry date and notes.
- **REQ-INV-2** When the user adds a whole object (for example a vehicle, a laptop, a generator),
  the Supplies screen shall store it as an object linked to a catalog class and show its salvage
  breakdown (REQ-SALV-1).
- **REQ-INV-3** When the user pastes or types a free-text list, the assistant shall turn it into
  proposed inventory items for the user to confirm.
- **REQ-INV-4** When an item has an expiry date that has passed or falls within 30 days, the
  Supplies screen shall flag it.
- **REQ-INV-5** When the assistant plans or answers, it shall read the inventory and prefer what
  the user already has, and shall say which needed items are missing.
- **REQ-INV-6** When the user asks what to acquire for a scenario or plan, the assistant shall
  show a `supplies` block ranked by priority, each with why it matters and what could
  substitute, excluding what the inventory already covers.

### Objects and salvage

- **REQ-SALV-1** When an object's class is in the catalog, the salvage service shall return its
  components, each with material, quantity, what it can be used for, tools needed to remove it,
  difficulty and hazards.
- **REQ-SALV-2** When the user names a specific model, the app shall map it to a catalog class
  (for example "RAV4" to compact SUV) and apply any variant notes (for example a hybrid's
  high-voltage battery).
- **REQ-SALV-3** When an object is not in the catalog, the assistant shall draft a breakdown from
  library sources with citations, and the app shall label it "generated, unverified" until the
  user accepts it into their local catalog.
- **REQ-SALV-4** When the user asks what they can make, the salvage service shall match recipes
  against inventory items and the components of owned objects, and return each recipe as
  possible, possible with a substitute, or missing named inputs.
- **REQ-SALV-5** When a component or recipe has a hazard, every block that shows it shall show
  the hazard.
- **REQ-SALV-6** When the user marks a component as removed from an object, the app shall add it
  to the inventory and mark it removed on the object.

### Plans

- **REQ-PLAN-1** When the user describes a situation, the assistant shall propose a plan with:
  situation (place, coordinates, date, duration, people, constraints), objectives, ordered
  phases of tasks, supplies needed against inventory, risks, and a map.
- **REQ-PLAN-2** Each task shall have a title, why it matters, an estimated time, the supplies it
  uses, hazards, and citations.
- **REQ-PLAN-3** When the user saves a plan, the Plans screen shall show it with a checkable task
  list, a supplies panel, a map panel and its sources, and shall persist check state.
- **REQ-PLAN-4** When the user tells the assistant that something changed, the assistant shall
  propose an updated plan and the UI shall show what was added, removed and changed before the
  user accepts.
- **REQ-PLAN-5** When a plan has coordinates, the assistant shall call `get_local_conditions` and
  `nearby_features` and use the month's climate normals, daylight hours and nearby water, forest
  and buildings in the plan.
- **REQ-PLAN-6** When the user says they are at a kind of place (for example an abandoned
  pharmacy), the assistant shall use that location's profile to produce a `search_plan` block:
  zones of the building, what is usually found in each, what each item is for, priority order,
  shelf-life notes and hazards.
- **REQ-PLAN-7** When a location has no profile, the assistant shall build the search plan from
  library sources and label it "generated, unverified".
- **REQ-PLAN-8** When the user finishes searching a location, they shall be able to add what they
  found to the inventory from the search plan in one step.
- **REQ-PLAN-9** When a plan is saved, it shall be printable to PDF as a checklist.

- **REQ-PLAN-10** When the user exports a plan, the app shall save it as one `.collapse-plan` file
  wherever they choose.
- **REQ-PLAN-11** When the user imports a plan file, the app shall check it and add it to Plans; if
  that plan already exists, it shall keep the more recently changed copy and say which it kept.
- **REQ-PLAN-12** A plan shall have a Print button where it is made in Ask and in Plans, which opens
  the system print dialog with a field card: large high-contrast black-and-white type, tick boxes,
  who does each task, dangers in boxes, and the title, coordinates, date and page number on every
  page, sized for Letter.
### Map

- **REQ-MAP-0** Maps shall be one pack per province or territory plus an always-installed
  low-zoom overview of all of Canada, as listed in `content/manifest.yaml`; the Map shall draw
  every installed pack together as one map.
- **REQ-MAP-1** When a `.pmtiles` file is installed, the Map shall render it offline with
  MapLibre GL, with a bundled style, fonts and sprites (no remote assets).
- **REQ-MAP-2** When the user types a place name or a latitude and longitude, the Map shall find
  it (place names from the Canadian Geographical Names index) and fly to it.
- **REQ-MAP-3** When the user drops a pin, the app shall store it with a name, kind (home, cache,
  water, hazard, searched location, other) and note in `<data>/pins.geojson`.
- **REQ-MAP-4** When climate layers are installed, the Map shall offer overlays for plant
  hardiness zones, ecozones and climate stations.
- **REQ-MAP-5** When the user sets a home location, the app shall compute and store the nearest
  climate station, hardiness zone and ecozone for REQ-AI-6.
- **REQ-MAP-6** When the user picks a province that is not installed in the Map or Content
  screen and the computer is online, the app shall run the same extract the setup script uses,
  show progress and size, and add the province to the map without a restart.
- **REQ-MAP-7** When the user picks a province that is not installed and the computer is
  offline, the app shall say the download needs a connection and change nothing.
- **REQ-MAP-8** When the user removes a province, the app shall delete its map file and free the
  space, and shall never remove the overview.
- **REQ-MAP-9** When the user clicks a point on the map, the app shall offer "Ask about here" and
  "Plan here", which start a conversation with those coordinates.
- **REQ-MAP-10** When a plan or an inventory item has a location, the Map shall show it as a
  layer that can be switched on and off.

### Routes

- **REQ-ROUTE-1** When the user chooses "New route" and clicks points on the map, the app shall
  add each click as a numbered waypoint and draw the line between them.
- **REQ-ROUTE-2** When the user saves a route, the app shall store its name, note and waypoints
  in `<data>/routes.geojson`.
- **REQ-ROUTE-3** While a route is shown or being drawn, the Map shall show its total length and
  the length of each leg in km.
- **REQ-ROUTE-4** When the user drags, inserts or removes a waypoint, the app shall update the
  route and its lengths.
- **REQ-ROUTE-5** The Map shall list saved routes in a Routes panel; choosing one shall frame the
  whole route, and each can be renamed or deleted after a confirmation.
- **REQ-ROUTE-6** When a route is saved, the assistant shall be able to look it up by name, so a
  question about "the north route" uses its waypoints.

### Printed maps

- **REQ-PRINTMAP-1** When a plan has coordinates or map features, its PDF and its field card shall
  include a map from the offline map files, framed to fit the plan's location, markers, lines and
  areas, with their labels drawn on it. On the field card the map is greyscale.
- **REQ-PRINTMAP-2** Every printed map shall show a scale bar in the chosen units, a north arrow, a
  labelled latitude and longitude grid, the date, and that the map is from the offline map files
  with OpenStreetMap attribution, and shall be sharp enough to read street names at Letter size.
- **REQ-PRINTMAP-3** The Map screen shall have a "Print map" button that prints what is in view,
  with the pins, routes and plan layers that are switched on, as a PDF where the person chooses or
  through the system print dialog, on one Letter page in landscape or portrait to fit the view.
- **REQ-PRINTMAP-4** When a route is shown on a printed map, the page shall also list its waypoints
  with their coordinates, the distance of each leg and the total, in the chosen units.
- **REQ-PRINTMAP-5** When no installed map covers the area, the printout shall leave the map out and
  say so in one line, and the rest of the plan shall print as before.

### Shared plans (Syncthing)

Syncthing moves the files between devices, peer to peer; Collapse only reads and writes plan files
in a folder and merges them. Collapse itself makes no network connection.

- **REQ-SYNC-1** When the user picks a shared plans folder in Plans, the app shall keep every plan
  they mark "Shared" there as a `.collapse-plan` file, updated whenever the plan changes.
- **REQ-SYNC-2** When a plan file in the shared folder appears or changes, the app shall show it in
  Plans within a few seconds, without a restart, with the name of the device that last changed it.
- **REQ-SYNC-3** When the same plan was changed on two devices, the app shall merge rather than
  overwrite: each task's tick keeps its most recent change, other edits keep the most recently
  changed copy, and Syncthing's conflict copies are merged in and then removed. Nothing is lost.
- **REQ-SYNC-4** When a shared plan's file disappears, the app shall keep its own copy and mark it
  "no longer shared" instead of deleting it.
- **REQ-SYNC-5** Each device has a name (the computer's name by default, changeable), shown on
  shared plans and on ticks ("ticked by Travel MacBook, 2 hours ago").
- **REQ-SYNC-6** `scripts/setup sync` shall install and start Syncthing if needed and print the steps
  to share the folder with another device.

### Chat history

- **REQ-HIST-1** After each answer, the app shall save the conversation (questions, answer blocks
  and cited sources) to `<data>/conversations/<id>.json`.
- **REQ-HIST-2** When the Ask screen opens, it shall list saved conversations newest first, each
  titled by its first question and showing its date.
- **REQ-HIST-3** When the user opens a saved conversation, the Ask screen shall show it as it was
  and let them keep asking in it, with the model given the earlier turns.
- **REQ-HIST-4** When the user starts a new conversation, the previous one shall stay in the list.
- **REQ-HIST-5** When the user deletes a conversation, the app shall ask to confirm, then remove
  its file.
- **REQ-HIST-6** When a conversation file cannot be read, the list shall skip it and say how many
  were skipped.

### People

- **REQ-PPL-1** When the user adds a person, the People screen shall store their name, age, role,
  skills, health conditions, needs (medication, diet, equipment), what work they can do (any
  work, light duties only, or needs care) and notes, in `<data>/people.json`.
- **REQ-PPL-2** When people are recorded, the assistant's standing instructions shall list each
  person with their skills, conditions, needs and capacity, and shall tell it to plan and advise
  around them.
- **REQ-PPL-3** When the assistant proposes a plan, each task may name who does it; the app shall
  keep only names of recorded people, and shall show them on the plan and in its PDF.
- **REQ-PPL-4** When the assistant is asked for a plan or a supplies list and people are
  recorded, the request shall tell it to size quantities for that many people and to include
  what each person depends on.
- **REQ-PPL-5** The assistant shall change the list of people only through
  `propose_people_change`, which the user accepts or rejects.
- **REQ-PPL-6** The People screen shall show the headcount, how many can do any work, light
  duties or need care, and each skill and need with who has it.

### Field Guide and notes

- **REQ-FG-1** When the Field Guide opens, it shall show the topic tree in section 6, each topic
  listing its cards and the library sources mapped to it.
- **REQ-FG-2** Each card shall be a markdown file with front matter: `title`, `topic`, `regions`,
  `seasons`, `sources` (list of citations), `status` (`draft` or `reviewed`).
- **REQ-FG-3** When a card has `status: draft`, the app shall show a visible "unreviewed draft"
  label on it.
- **REQ-FG-4** When the user filters by region or season, the Field Guide shall show only
  matching cards.
- **REQ-NOTE-1** When the user writes a note, the app shall save it as a markdown file in
  `<data>/notes` and index it for search.

## 5. Data

User data, all under `<data>`, plain files so they survive the app:

| Path | Format | Contents |
|---|---|---|
| `inventory.json` | JSON | Items and owned objects |
| `people.json` | JSON | The people in the group: skills, conditions, needs |
| `plans/<id>.json` | JSON | One plan each, including check state |
| `pins.geojson` | GeoJSON | Map pins |
| `routes.geojson` | GeoJSON | Routes: named lines of waypoints |
| `notes/*.md` | Markdown | Notes |
| `catalog-local/` | YAML | Object classes and location profiles the user accepted from generated drafts |
| `conversations/<id>.json` | JSON | Chat history with blocks |

Catalogs, in the repo under `content/`, each entry with `sources` and `status: draft|reviewed`:

| Path | Contents |
|---|---|
| `content/objects/*.yaml` | Object classes: components, materials, uses, tools, difficulty, hazards, model aliases, variants |
| `content/recipes/*.yaml` | Things that can be made: inputs (by component or material), tools, steps reference, hazards |
| `content/locations/*.yaml` | Location profiles: zones, typical contents per zone, uses, priority, shelf life, hazards |
| `content/field-guide/**/*.md` | Field Guide cards |

Seed lists for the catalogs (content to be drafted, see 7.5):

- **Object classes:** compact SUV, pickup truck, sedan, hybrid or electric vehicle, snowmobile,
  ATV, bicycle, outboard motor boat, canoe, laptop, desktop computer, phone, television,
  microwave oven, refrigerator, washing machine, lawn mower, chainsaw, portable generator, wood
  stove, propane barbecue and tank, block heater and extension cords, solar garden light,
  uninterruptible power supply, power tool battery pack, ice auger.
- **Location profiles:** pharmacy, grocery store, hardware and auto store, outfitter or hunting
  store, farm supply store, hospital or nursing station, veterinary clinic, fire hall, school,
  gas station, garage, cottage, farm, warehouse, library, office.
- **Recipes:** 12 V lighting from a vehicle battery, charging small devices from a vehicle
  battery, snare wire from wiring, water filter, solar still, char cloth, rocket stove,
  wind or water generator from an alternator, improvised insulation, snowshoes, cordage,
  fishing kit, signal mirror.

## 6. Topic tree

The Field Guide, the manifest's `topic` field and the assistant's `topic` filter all use these
ids. Canadian climate runs through every topic rather than being a topic of its own.

| id | Topic | Canada-specific angle |
|---|---|---|
| `water` | Finding, treating and storing water | Snow and ice as water, frozen pipes, giardia, spring melt |
| `fire-heat` | Fire, wood heat, fuel | Firewood species and seasoning, stove safety, carbon monoxide |
| `shelter` | Emergency and long-term shelter | Quinzhee, snow trench, insulating to -40, log and sod building |
| `cold` | Cold injury and winter living | Hypothermia, frostbite, layering, ice thickness, winter travel |
| `first-aid` | First aid and trauma | Long evacuation times, improvised splints and litters |
| `medical` | Illness, drugs, dental, childbirth, sanitation | Drug shelf life, tick-borne illness, veterinary crossover |
| `plants` | Edible and medicinal plants, poisonous lookalikes | By ecozone and season; boreal, prairie, coastal, tundra |
| `hunting` | Hunting, trapping, fishing | Canadian game species, ice fishing, snares, field dressing |
| `tools-weapons` | Bows, traps, blades, firearm care | Materials available by region; making and maintaining |
| `food` | Storage, preserving, rationing | Root cellars, smoking, canning, pemmican, winter stores |
| `growing` | Gardens, seed saving, livestock | Short seasons, frost dates, hardiness zones, cold frames |
| `navigation` | Map, compass, travel | Magnetic declination, canoe and snow routes, river crossings |
| `hazards` | Wildlife, weather, disaster | Bears, moose, wildfire, flood, ice storm, blizzard |
| `scavenging` | What to salvage and what spoils | Fuel shelf life, batteries, tires, building materials |
| `power` | Electricity off-grid | Solar at high latitude in winter, micro-hydro, wood gas |
| `comms` | Radio and signalling | Amateur radio, repeaters, low-power mesh |
| `repair` | Fixing machines and electronics | Engines, small appliances, cold-weather maintenance |
| `rebuild-materials` | Charcoal, lime, soap, glass, metal, cloth | From local raw materials |
| `rebuild-tech` | How technology works and how to rebuild it | A ladder from agriculture to chemistry, machines, electricity, electronics, computing |
| `community` | Organising, security, teaching | Passing knowledge on, record keeping |

## 7. Content

### 7.1 Tiers (Kiwix sizes read from the Kiwix catalog on 2026-11-18)

Each tier contains the one before. The exact lists are in `content/manifest.yaml`.

| Tier | Library size | Adds | lastbook equivalent |
|---|---|---|---|
| Lean | about 10.5 GB | Medical encyclopedias, Wikibooks, Appropedia, post-disaster, water, food and knots libraries, outdoors Q&A | Small (7.7 GB) |
| Core | about 85 GB | Full-text Wikipedia, iFixit, rebuilding and repair archives, science textbooks | Medium (67.5 GB) |
| Extended | up to about 212 GB | Wikipedia with pictures, Project Gutenberg shelves, French packs, video packs | All (388 GB) |

Every tier also gets the Canada overview map, the chosen province maps, the Canadian datasets,
the catalogs and the Field Guide. The model is separate (about 20 GB, skipped if present).

How this maps to lastbook: its tiers are guides plus manuals plus encyclopedias plus videos plus
a base map and one detailed US state map, with hunting and firearms as an add-on. Here the state
map becomes a province map, the US address index becomes the Canadian place-name index, the
guides become the Canadian Field Guide, and hunting is part of the main topic tree. Video
playback is not in v1, so tiers are smaller than lastbook's.

### 7.2 Gaps

The Kiwix catalog has no dedicated packs for hunting, trapping, fishing, edible plants, primitive
weapons or shelter building. Those topics are covered by Wikipedia (Core and up), Wikibooks, the
Great Outdoors Q&A, the Post Disaster Resource Library and the PDFs in 7.4, then by Field Guide
cards. Text-only Wikipedia has no images, so step images in Core come from the other packs.

### 7.3 Canadian datasets (URLs and licences to verify, see section 2)

| Dataset | Publisher | Used for |
|---|---|---|
| Canadian Geographical Names Database | Natural Resources Canada | Offline place search (REQ-MAP-2) |
| Canadian Climate Normals 1991–2020 | Environment and Climate Change Canada | Temperature, snow, frost dates per station and month |
| Plant hardiness zones | Natural Resources Canada | Growing advice, map overlay |
| Terrestrial ecozones and ecoregions | Government of Canada | Plant and game ranges, map overlay |
| Magnetic declination model | Natural Resources Canada | Navigation |
| Elevation (for contours and hillshade) | Natural Resources Canada | Topographic overlay, a later milestone |

Convert each to SQLite or GeoJSON/PMTiles at setup time with a script in `scripts/datasets/`.
Sunrise, sunset and daylight hours are computed in code from coordinates and date.

### 7.4 PDF shelf (licences to verify)

Licence findings are in `docs/verified.md` section 6; in particular use ATP 3-50.21 for the
survival manual, not FM 3-05.70. Candidates: US Army survival and field hygiene manuals,
Hesperian health guides ("Where There Is No Doctor", "Where There Is No Dentist"), provincial
hunting, trapping and fishing regulation summaries, Canadian Red Cross first aid guide, Health
Canada and provincial emergency preparedness guides, FAO publications on food plants of Canadian
Indigenous peoples. Anything not freely redistributable is downloaded by the user's own setup run
for personal use and never committed.

### 7.5 Catalogs and Field Guide cards

Writing the Field Guide cards, object classes, recipes and location profiles is a content job
separate from building the app. Each milestone that needs a catalog ships three hand-written
entries as fixtures (enough to build and test the UI). The rest are drafted with the assistant
from library sources once milestone 4 works, every entry citing its sources and starting as
`status: draft`. The user marks an entry `reviewed` by hand.

### US states (optional)

Canada stays the default. US coverage is added only when someone installs a US state. The US data
is public domain: USGS GNIS place names (about 46 MB) and NOAA 1991–2020 Climate Normals (about
30 MB).

- **REQ-US-1** The manifest shall list the 50 states and DC as map regions with ids `us-<postal>`
  (for example `us-wa`). `scripts/setup map add us-wa` and `install --provinces on,us-wa` shall
  install them. The Map screen shall list them under "United States", apart from the provinces.
- **REQ-US-2** When the first US state is installed, setup shall also install a low-zoom US overview,
  so the rest of the US is never blank on the map.
- **REQ-US-3** When the first US state is installed, setup shall install the GNIS place names. Place
  search on the Map screen and the `find_place` tool shall then find US places and give their state.
- **REQ-US-4** When the first US state is installed, setup shall install the NOAA normals.
  `get_local_conditions` for a US point shall then use the nearest US station. It shall also say
  that ecozones cover Canada only.
- **REQ-US-5** When a longitude is typed without a sign or W, coordinate parsing shall take it as
  west for points in the US too, including Alaska and Hawaii.
- **REQ-US-6** When a US state is installed, the assistant's prompt, the sidebar subtitle and the map
  label emphasis shall cover the United States as well as Canada. With no US state installed,
  nothing changes.

Out of scope: US Field Guide cards, US government PDFs and US ecoregions. Imperial units are an
option of their own (see Units below).

### Units

- **REQ-UNITS-1** When the person picks Metric or Imperial under Options in the sidebar, the settings
  store shall save the choice and the app shall use it at once. Metric is the default.
- **REQ-UNITS-2** While Imperial is chosen, the assistant's prompt shall tell it to give figures in
  imperial units (°F, miles, feet, inches, pounds, US gallons), except medicine doses, which stay in
  mg and mL.
- **REQ-UNITS-3** While Imperial is chosen, the local conditions text shall give temperatures in °F,
  rain and precipitation in inches, snowfall and snow depth in inches, wind in mph, distances in
  miles and elevation in feet.
- **REQ-UNITS-4** While Imperial is chosen, the map scale bar, the Routes panel and the assistant's
  route and nearby-map tool results shall give distances in miles (feet under a tenth of a mile).
- **REQ-UNITS-5** Stored data (routes, plans, settings, climate files) shall stay metric; the choice
  changes only what is shown and what the assistant is told. Library articles, Field Guide cards and
  typed text are not converted.

## 8. Milestones

| # | Milestone | Requirements | Acceptance check |
|---|---|---|---|
| 0 | Verification | Section 2 | `docs/verified.md` answers all seven items |
| 1 | Setup script and shell | APP-1..4, SETUP-1..8, SETUP-10 | Fresh clone, `scripts/setup install --tier lean` completes; app opens offline and shows all lean packs healthy; installing core afterwards downloads only the difference |
| 2 | Library | LIB-1, LIB-2, LIB-4 | Search "frostbite" returns medical results; opening one renders offline |
| 3 | Assistant | AI-1..5, AI-7 | "How do I treat frostbite?" calls `search_library` and streams a cited answer |
| 4 | Answer blocks | BLOCK-1..6, BLOCK-8 | The same question renders a `steps` block in order and a `sources` block; clicking a card opens the article beside the chat; a deliberately broken block falls back to text |
| 5 | Documents | LIB-3, SETUP-4 | `scripts/setup add manual.pdf --topic first-aid`; a question answered from it cites the page |
| 6 | Map | MAP-0..3, MAP-6..9, SETUP-9, BLOCK-7 | With Wi-Fi off, the map renders an Ontario town at street level and place search finds it; a `map` block renders in chat; with Wi-Fi on, adding a second province works without a restart |
| 7 | Climate and location | MAP-4, MAP-5, AI-6 | With coordinates in northern Ontario and a January date, `get_local_conditions` returns that station's January normals and daylight hours, and the answer uses them |
| 8 | Supplies | INV-1..6, AI-8 | A pasted list becomes proposed items; after accepting, "what am I missing for a week outdoors in winter?" shows a `supplies` block that excludes what is in the inventory |
| 9 | Plans | PLAN-1..9, MAP-10 | "I'm at 49.8, -86.5, it's winter, I need a shelter here for a week" produces a plan with phases, a checklist, a supplies panel that uses the inventory, and a map; "I've reached an abandoned pharmacy" produces a `search_plan`; found items go to the inventory in one step |
| 10 | Objects and salvage | SALV-1..6, INV-2 | Adding "RAV4" shows a compact SUV breakdown with hazards; "what can I make?" lists recipes as possible or missing inputs; an unknown object gets a labelled generated breakdown |
| 11 | Field Guide and notes | FG-1..4, NOTE-1 | Topic tree renders; a draft card shows its label; a note is found by search |
| 12 | Packaging | — | `npm run dist` produces an unsigned `.app` that runs from /Applications; the data directory is saved in the app's settings, because an app opened from Finder does not see `LBC_DATA_DIR`; the kiwix-tools version and SHA-256 are pinned in the manifest |
| 13 | People | PPL-1..6 | Adding three people with skills and conditions; "plan a week at the cabin" produces tasks assigned to named people and supplies sized for three; the assistant suggests adding a person and it appears only after accepting |
| 14 | Chat history | HIST-1..6 | Ask two questions, quit and reopen the app; the conversation is listed, opens as it was, and a follow-up question uses the earlier answer |
| 15 | Routes | ROUTE-1..6 | Draw a four-point route, save it, restart; it is listed with its length; dragging a waypoint changes the length; "how far is the north route?" answers from the saved route |
| 16 | Shared plans | SYNC-1..6 | Two devices point at one folder synced by Syncthing; a plan shared on one appears on the other; ticking different tasks on each while apart merges both ticks; deleting the file leaves both copies marked no longer shared |
| 17 | US states | US-1..6 | `scripts/setup map add us-wa`; with Wi-Fi off, the map shows Seattle at street level and place search finds it; `get_local_conditions` near Spokane in January returns NOAA normals |
| 18 | Units | UNITS-1..5 | Switch to Imperial in Options; the scale bar and a saved route show miles; "what's January like here?" answers in °F and inches; switching back to Metric needs no restart |
| 19 | Printed maps | PRINTMAP-1..5 | With Wi-Fi off, print the Longlac plan to PDF: it has a map page with the plan's markers, a scale bar, north arrow and grid; print the North route from the Map screen: one page with the route and its leg table |

## 9. Tests

- Unit tests (Vitest) for the manifest parser, catalog resolver, chunker, tool dispatcher,
  truncation, block validation, inventory gap matching and recipe matching. One test per
  requirement, titled with its ID.
- Integration tests use a tiny fixture ZIM, a two-page fixture PDF and three fixture catalog
  entries checked into `tests/fixtures`; they never download real content.
- The agent loop is tested against a stub Ollama server that replays recorded responses.
- Each block component has a rendering test from a fixture block.

## 10. Out of scope

Kolibri and Khan Academy courses, video playback, photo input to the model, routing and turn by
turn directions, multi-user, phone or tablet builds, sync, code signing and notarisation,
publishing to an app store.

## 11. Offline, privacy and sharing amendments

These requirements supersede the original limits on optional connections and sync. Local operation after provisioning remains the default.

- **REQ-PRIV-1** Reject a data directory or a newly selected shared directory inside a checkout, including aliases through an existing symlink. Keep setup data outside the source tree.
- **REQ-CLOUD-1** The Ask composer defaults to Qwen. Only an explicit Claude selection may invoke the locally installed Claude Code CLI for the current question. Disable tools and exclude local records, previous turns and prefilled map prompts. Display the answering provider. No cloud login is required to use Collapse.
- **REQ-CLOUD-2** A failed, offline, timed out or unauthenticated Claude request falls back to Qwen. Never replay it when connectivity returns. Stopping a request cancels both routes. Local history may include prior online answers.
- **REQ-APP-3** Test independent features when a helper, content pack, index, model or remote system is unavailable. Report limited readiness, keep unrelated work accessible and support recovery without overwriting damaged input.
- **REQ-SYNC-3** Keep task and phase identities across revisions, preserve conflicting content when automatic merging is unsafe, retry interrupted delivery and respect explicit stop markers. A shared-folder write confirms only that local write.
- **REQ-RELAY-1** Retain the original v1 synthetic plan demo separately. Use the v2 encrypted Worker client for optional device sync. No subscription, real deployment or live setup is part of automated tests.
- **REQ-VAULT-1** Require consent before enrolling. Include only plans, notes, people, supplies and owned objects, pins and routes. Reject malformed data, unsafe paths and unreadable stores. Conversations stay local.
- **REQ-VAULT-2** Use one-time invitations, proof of device key ownership and in-person fingerprint confirmation on both devices. Require recovery acknowledgment before creation. Support owner revocation and recovery without a Collapse account.
- **REQ-VAULT-3** Restore encrypted device state independently of desktop startup. Guard pairing IPC and keep credentials out of the relay, except for the operator setup token at creation. Pause, disconnect and recover deliberately.
- **REQ-VAULT-4** Preserve conflicts and offline edits, reject stale views and proposals, and require a current decision token for resolution.
- **REQ-VAULT-5** Preserve local pre-images of overwritten records. Review mass deletions, suspicious revisions and skipped changes safely. Reject invalid signatures and rolled-back membership. Apply membership changes with fresh ciphertext.
- **REQ-VAULT-6** Resume while running and on restart. Permit local work without relay connectivity. Test two disposable profiles against a local SQLite-backed Worker and verify no connection while off.

See the [protocol and limitations](../relay/README.md) for the detailed transport tests.
