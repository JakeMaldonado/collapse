# <img src="build/icon.png" alt="" width="54" align="center"> Collapse

A desktop reference library and planning tool for Apple Silicon Macs. Download books, maps and local models while connected, then search, read, ask questions and edit plans without internet access. The default setup requires no Collapse account or cloud service.

**[Set up Collapse from a fresh clone](docs/SETUP.md)** · [Instructions for AI agents](AGENTS.md) · [Verification history](docs/verified.md)

Keep the checkout separate from your data. Use a path such as `~/Code/collapse-desktop`. The default data folder is `~/Collapse`. On many Macs, `~/collapse` and `~/Collapse` identify the same folder.

**Already offline?** Skip downloads and open Today → New plan. For a practice run, follow the [offline rehearsal](docs/SETUP.md#offline-rehearsal). Content includes an offline drill and local record backups.

## What you can do offline

| Screen | Try it |
|---|---|
| Today | Start a plan without AI, choose participants and check assignments, supply gaps and changes in needs. Preview a handout before printing. |
| Power | Watch battery, app CPU and memory, and thermal state. Reserve pauses AI for this session. |
| Ask | Ask local Qwen to look up a bowline, then open its citation. |
| Library | Search installed Kiwix archives and imported documents. |
| Map | Find a place, save a pin, draw a route or print a map for a region you installed. |
| Plans | Review a proposed plan, track tasks, export a checklist or share a plan file. |
| People | Record group members, skills, needs and work capacity. |
| Supplies | Track quantities, expiry dates, objects and materials. |
| Field Guide | Filter the short reference cards by region and season. |
| Notes | Save searchable Markdown notes on this Mac. |
| Device Sync | Pair up to five trusted Macs and reconcile encrypted changes after reconnecting. |
| Content | Check local helpers, inspect installed packs and verify recorded checksums. |

The local assistant proposes edits for confirmation. Check citations before relying on an answer. Model output can be wrong, and draft Field Guide cards have not been reviewed. The current catalog is small. Canadian climate normals and ecozones are available with the datasets. Plant hardiness zones are absent.

## Choose a setup

**In the app**, use the first-run guide or **Options → Open setup**. Choose a private data folder, a library tier, map regions and optional local AI. Review storage and confirm downloads while connected. You can skip all downloads and return later. Downloaded material is available offline.

**For a code check** use Node.js 22.23.4 or a compatible release and npm. From a fresh checkout, install dependencies online and run the fixture tests.

```sh
npm ci --no-audit --no-fund
npm test
npm run typecheck
npm run build
```

**For an offline library** follow the [installation steps](docs/SETUP.md). Start with Lean and your region. Allow space for models, maps, indexes and downloads in addition to the library sizes below. The design target is 64 GB of unified memory. A clone contains the app source, bundled assets, catalogs and small test fixtures. The large library and models download separately.

| Tier | Approximate library size | Contents |
|---|---:|---|
| Lean | 10.5 GB | Medical references, Wikibooks, Appropedia, water, food, knots and outdoor guides |
| Core | 85 GB | Also includes English Wikipedia text, iFixit, repair archives and science textbooks |
| Extended | 212 GB | Adds illustrated Wikipedia and further reference collections |

The [manifest](content/manifest.yaml) lists each tier and the model names. Versions and sizes can change. The default local chat model is the community build `robit/qwen4-35b-a3b-obliterated`. The default maps are the Canada overview and Ontario detail. Other provinces, territories and US states can be installed while online.

## Optional connections

- **Claude** in Ask uses an installed and signed-in Claude Code CLI. Collapse forwards the current question only. Text you type can leave the Mac. If Claude is unavailable, Collapse tries local Qwen. Keep Qwen selected for offline use and private questions.
- **Plan sharing** works by manual export/import or through a dedicated folder that Syncthing can move between trusted computers. Plan files are readable JSON and can include names, excerpts and coordinates. A copy written to the local shared folder does not prove another device received it.
- **[Device Sync](docs/SETUP.md#encrypted-device-sync)** is off by default. It supports the [public relay or a private Cloudflare Worker](relay/README.md) and requires no Collapse account. Pair only with Macs you trust with all plans, notes, people, supplies, pins and routes. Conversations are excluded. Local work continues during outages. Each group supports up to five Macs. The public relay removes the encrypted copy after 90 days without a successful sync.

## Before sharing a checkout or reporting a problem

Review [privacy and diagnostics](docs/SETUP.md#9-report-a-problem-safely). Never attach a personal data folder, real plan, conversation, sign-in token or recovery key. External books, models, maps and datasets have their own terms. Check them before redistributing files. Bundled map assets are described in [resources/map/README.md](resources/map/README.md).

## Licence

Original Collapse code is available under the [MIT licence](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled materials and their separate terms.
