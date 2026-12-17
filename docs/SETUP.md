# Set up Collapse from a fresh clone

Use this guide in Terminal on an Apple Silicon Mac. An AI assistant can follow the same steps. For a **code check**, stop after step 2. For a **working offline library**, complete steps 1 through 6. Optional connections are in step 7. A fresh checkout alone cannot provision a disconnected Mac.

## 1. Pick the folders and check capacity

If you cloned the repository or extracted the source ZIP, open its root and skip the clone command. Skip Git checks when using an archive without a .git directory. Otherwise, use a new destination and paste the trusted repository clone URL when prompted. Use a URL without embedded credentials.

```sh
mkdir -p "$HOME/Code"
printf 'Repository clone URL? '
read -r repository_url
git clone -- "$repository_url" "$HOME/Code/collapse-desktop" &&
  cd "$HOME/Code/collapse-desktop"
```

**Keep the source checkout, application data and shared plans in three different directories.** Never clone into `~/Collapse` or `~/collapse`. These paths can alias on macOS. Collapse rejects data folders and newly selected sharing folders inside Git checkouts. Avoid automatically synced drives for the private data directory.

```sh
git status --short --branch
uname -m
sw_vers -productVersion
sysctl -n hw.memsize
df -h . "$HOME"
command -v brew node npm ollama pmtiles
```

Expect `arm64`. The design target is 64 GB of unified memory. The memory command reports bytes. Missing tools can be installed below. Read [the manifest](../content/manifest.yaml) before choosing downloads.

| Space to budget | Estimate |
|---|---|
| Lean, Core or Extended library | About 10.5, 85 or 212 GB total respectively |
| Local models | Allow tens of GB on the volume used by Ollama |
| Maps | About 4.4 GB for Ontario plus the Canada overview, more for additional regions |
| Other space | Dependencies, Electron, datasets, indexes, temporary files, updates and backups |

Setup checks free space for pending packs and maps separately, with a 10 GB reserve. It cannot predict the total, including model storage. Check both volumes if using an external drive. For a first installation, start with Lean. Additional tiers include the smaller tiers and can replace older packs. Asking for Lean after installing Core does not downgrade the library.

### Existing installations

Before running setup or opening the app, check for an existing installation. The app and CLI use `LBC_DATA_DIR` when set, then a remembered folder, otherwise `~/Collapse`. The saved macOS setting is in `~/Library/Application Support/Collapse/config.json`. A previous default `~/LastBookCanada` may be renamed automatically if the new default is absent. Even a status check can trigger this path resolution. Back up an existing installation before migration.

For an external drive, confirm it is mounted, writable and has sufficient space. Set the override in the terminal where you run setup and development commands. Substitute the actual volume name.

```sh
df -h "/Volumes/FieldSSD"
export LBC_DATA_DIR="/Volumes/FieldSSD/Collapse"
```

The override affects Collapse data, including personal records. Ollama manages model storage separately. Finder may use a previously saved folder. Check the folder on the Content screen before entering real data.

## 2. Verify the code independently

Use Git, npm and a Node.js release compatible with the lockfile and built-in SQLite. Node.js 22.23.4 is a working reference version. If Node or npm is missing, install a compatible version first. For a full Mac installation, `scripts/setup tools` in step 3 can bootstrap the tools and dependencies before these checks.

```sh
node --version
npm --version
npm ci --no-audit --no-fund
npm test
npm run typecheck
npm run build
```

Run `npm ci` on a fresh clone while online. It replaces an existing dependency tree. If the bootstrap already installed dependencies, skip that line. The tests use fixtures and local services. Keep loopback and local IPC available. The build produces `out/`. No model, pack, Cloudflare account or Claude sign-in is required for these checks.

To exercise the CLI against temporary data without changing the app's saved folder, run this subshell from the repository root. It leaves the temporary fixture directory for inspection.

```sh
(
  set -eu
  scratch="$(mktemp -d -t collapse-check)"
  export LBC_DATA_DIR="$scratch"
  export LBC_APP_CONFIG="$scratch/config.json"
  scripts/setup --help
  scripts/setup map list
  scripts/setup add tests/fixtures/fixture-notes.pdf --topic repair
  test -f "$scratch/docs/fixture-notes.pdf"
  printf 'Fixture folder %s\n' "$scratch"
)
```

### Use the in-app setup guide

After a normal dependency install with Electron available, run `npm run dev` or open the packaged app. The guide appears for a new, empty data folder. Existing installations can use **Options → Open setup**. You can skip it entirely. An AI verifying code should use an isolated disposable profile and stop before confirming downloads.

1. Choose an optional local name and a device label. The label can appear on shared plans. The name stays in `onboarding.json` in the data folder. Choose the folder before filling in other choices. Changing folders restarts the app and leaves existing data where it was. A data directory environment override takes precedence.
2. Choose a library tier or leave it empty. The library option also downloads its Kiwix tools. Select regions for maps. Install PMTiles first if needed. Map downloads include overview maps and supporting place and climate data.
3. Start Ollama locally if you want to pull the manifest’s chat and embedding models. The app checks local availability. Use the helper instructions below for missing tools. An installed Claude CLI is optional. Its presence alone does not sign you in or enable Claude.
4. Review the estimate. Allow extra space for unknown sizes, models on the Ollama volume, indexes, temporary files and the reserve. Only **Start downloads** authorizes the selected work. Check progress or reopen setup to review a running job. Retry failures when connected. Reopen Collapse after provisioning and run the checks in step 6. If you already provisioned through the guide, avoid running a second installation over it.
5. Finish locally or review Device Sync separately. Opening that screen never creates a group. Existing profiles, conversations, models, notes and downloads should never be pasted into a bug report.

## 3. Install helpers and start Ollama for provisioning

Read [scripts/setup](../scripts/setup) before running it. On macOS, bootstrap can install Homebrew interactively, then Node, Ollama and PMTiles as needed. It runs npm install when dependencies are absent and installs the pinned Kiwix server under the selected data directory after checking the archive hash. An AI assistant should confirm the tool installs, destination, tier and regions before starting. Leave passwords and system prompts to the operator.

```sh
scripts/setup tools
scripts/setup --help
scripts/setup map list
curl --fail --silent --show-error http://127.0.0.1:11434/api/tags
```

If the last command returns a model list, reuse the local server. If the connection is refused, open a second Terminal and run the following command there. Leave it running during setup and model verification.

```sh
OLLAMA_HOST=127.0.0.1:11434 ollama serve
```

Retry the local tags check in the first terminal. A fresh server can have zero models. If the port serves something other than Ollama, resolve the conflict before proceeding. Do not terminate another user's process. During normal desktop use, Collapse can start its own Ollama child and stop it on quit. The setup CLI needs the server running before it can pull models.

## 4. Download and verify the selected library

Close Collapse before provisioning. In the original terminal, run **one** installation command. For the default Canada overview and Ontario map, use the following.

```sh
scripts/setup install --tier lean
```

For another region selection, supply comma-separated IDs from `scripts/setup map list`. For example, this choice includes Ontario, Quebec and Washington state.

```sh
scripts/setup install --tier lean --provinces on,qc,us-wa
```

Setup downloads the selected Kiwix archives, local models, maps, Canadian place names and climate data. A US state also requests the US overview, place names and climate normals. The chat model is a third-party, refusal-removed Qwen build. The embedding model is `embeddinggemma`. Review the model choices in the manifest before downloading.

Wait for the command to finish. A library success line can precede a map or dataset failure. Check the final exit status and messages. CLI status 1 generally means incomplete or failed, 2 indicates insufficient space for packs and 64 indicates an invalid argument. Do not run concurrent installs against one directory. After fixing the cause, retry the same command. Setup skips completed packs and resumes compatible partial archive downloads.

```sh
scripts/setup status
scripts/setup verify
scripts/setup map list
ollama list
scripts/setup check-model
```

- **Status** should report the expected directory and tier with no missing or incomplete required packs. No installed tier returns exit code 1.
- **Verify** reads recorded pack bytes, compares SHA-256 hashes and writes verification results to `state.json`. It removes missing file entries from that record. It can succeed with zero recorded packs. Check status as well. It does not verify maps, models or personal imports.
- **Map list** should show installed detail for the requested regions and their overviews. Inspect an actual map in step 6.
- **Model checks** should show both manifest models and two PASS results for native tool calls and JSON schema output. The test sends fixed prompts to the local Ollama server. It can take several minutes.

If you started a dedicated foreground Ollama process in step 3, you can stop only that process with Control-C after these checks. This also lets you test automatic startup.

## 5. Open or package the desktop app

For development, run `npm run dev` from the root. For a local Mac application bundle, quit the development app and run the following while connected so packaging tools can fetch any missing build dependencies.

```sh
npm run dist
open "dist/mac-arm64/Collapse.app"
```

Use a simple checkout path without braces and inspect the packaged files before distributing anything. The build toolchain still includes an older glob dependency with an [ignore-pattern advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g). The build targets Apple Silicon and uses an ad hoc signing identity. It is a local build without Apple notarization. If macOS rejects it, check the source, build output and signing diagnostics before proceeding. Keep the OS security controls enabled. Copy the app to Applications only after checking for an existing version. The app bundle alone does not contain the downloaded library, helper binaries or Ollama models.

In **Content**, confirm the data path and required packs. Setup may remember a folder even when part of the install failed. To select another existing data directory, start without an override (`unset LBC_DATA_DIR` in the relevant shell), then choose **Content → Change folder…**. The app restarts. This changes which folder it reads and does not copy the old data.

Let background indexing finish. **Content → Check again** rechecks local services and reads full recorded pack checksums. This can take time. A healthy model entry confirms availability in Ollama. Test actual generation next.

## 6. Test with the internet disconnected

Run this on the computer intended for offline use with synthetic entries or an approved test profile. Have the operator disconnect external networking, including Ethernet, while leaving loopback available. Keep any required storage mounted. Quit completely and reopen the packaged app. Keep the relay and Syncthing off for this check.

| Screen | Pass condition |
|---|---|
| Content | Requested packs, helpers, local models, maps and datasets are present. No required check remains failed or pending. |
| Library | Search for “bowline” and open an actual result. |
| Ask | Select local Qwen, request an explanation from the library and open a citation. Confirm the provider label. |
| Map | Find a place in an installed region, zoom to street detail, save a pin and draw a route. Check print preview. |
| Field Guide | Open a card and inspect its sources and review status. |
| Notes, Supplies and People | Save a test note, item and person. Search for the note after indexing. |
| Plans | Review and accept a test plan, check one task and save the checklist as a PDF. Open the PDF and check any expected map. |
| Restart | Quit, reopen while disconnected and confirm all test entries, task state and conversation history persist. |

Record failures by feature. An empty result, shell startup or status badge alone does not establish readiness. Reconnect only when desired. If the machine must be provisioned entirely offline, a clone is insufficient. Prepare a compatible built app, trusted runtime tools, both local models and a verified data backup in advance, then test on the destination Mac.

## 7. Optional content and connections

### Add material

```sh
scripts/setup add "$HOME/Downloads/manual.pdf" --topic repair
scripts/setup map add bc
```

Choose a real file and a [topic ID](../src/shared/topics.ts). A local import works offline with installed dependencies. URL imports and map downloads need connectivity. Avoid credentials in URLs because setup records the source. Use unique filenames. Reopen Collapse to index PDF, EPUB or Markdown text. Image-only scans may lack searchable text. Kiwix serves added ZIMs. A local PMTiles archive must match a known region filename such as `bc.pmtiles` and pass validation. Prefer `map add` for complete regional setup.

### Claude for an online question

Leave **Qwen · Local** selected for private questions, local citations and offline operation. To use **Claude · Online**, install and sign in to Claude Code separately. Check `claude --version` and `claude --help`. The adapter looks for the binary in `~/.local/bin`, `/opt/homebrew/bin` or `/usr/local/bin` and needs support for safe mode and tool disabling. No Collapse login or API key file is required.

When selected, Collapse sends the current question through that CLI with tools disabled. It does not attach saved history, location records or library contents. Anything you paste into the question can leave the machine. Claude usage is subject to your account terms and limits. If unavailable, signed out or timed out, Collapse attempts local Qwen. Inspect the answer label. Local fallback cannot undo a question already sent.

### Share plans between trusted computers

Use manual export and import for offline transfer. Review the exported file before sharing. For continuous folder sync, update all peers to the same version first. With permission, run `scripts/setup sync` on each Mac. It installs Syncthing if needed and starts a background service.

1. Follow the printed pairing instructions in Syncthing at `http://127.0.0.1:8384`. Verify the peer device IDs.
2. Share a dedicated folder such as `~/Collapse Shared Plans` between those devices. Never share the entire data directory. Shared plan JSON can contain names, locations, assignments and quoted text.
3. In **Plans → Sharing with your other devices**, choose that folder. Set a distinct device name. Mark a synthetic plan shared and confirm it appears on the other Mac.
4. Disconnect and edit different tasks on the two computers. Reconnect and verify both changes on both Macs. A successful local folder write is only the first delivery step.
5. Stop sharing on one device and confirm a stale edit cannot restart sharing. Keep `.collapse-stop` files alongside the shared files. Older builds may ignore them. Previously received copies remain accessible.

For pending changes, restore access to the original folder. For a conflict, preserve both versions and inspect `plans/conflicts/` under the private data directory before resolving it. Avoid deleting files or clearing sync state as a troubleshooting shortcut.

### Encrypted Device Sync

There is no Collapse account. A release build can supply a public relay address. A plain source build accepts a manually entered public relay origin or a private Worker. Verify the HTTPS origin with the operator before entering codes. Each group supports up to five Macs. The public relay has no fixed cap on the number of groups. Rate limits still apply to prevent abuse. If the relay is busy or storage is unavailable, keep working locally and retry registration later.

After 90 days without a successful sync, the public relay removes the encrypted group and keeps a one-way marker to prevent replay. Local files remain. If the group expires, back up all Macs and start a new group from a trusted copy. With sync off, no relay or Keychain connection is needed. A Cloudflare outage cannot prevent local saves. Keep independent backups, especially before the first sync. The relay stores the current encrypted state, so it is unsuitable as a versioned backup.

**For a local evaluation** follow [Verify locally](../relay/README.md#verify-locally) from the relay package. This exercises a disposable Worker, independent temporary device profiles and a test substitute for the Mac Keychain. It provisions no live service. Never paste personal codes or data into tests, issue reports or AI prompts.

**For an authorized private deployment** follow the [operator checklist](../relay/README.md#operator-checklist-for-a-future-deployment) and test on dedicated profiles first. Keep application versions aligned and clocks accurate.

1. Each paired Mac can read and edit all plans, notes, people (including health details), supplies and owned objects, pins and routes. Notes and plans may contain private text pasted from elsewhere. Conversations, downloaded content, models, credentials, location settings and other machine preferences stay outside Device Sync.
2. On the first Mac choose **Device Sync → Start here**. Select **Public relay** to register without a token, or **Private Worker** to use your own HTTPS origin and private setup token. Review scope. Write down the separate recovery code offline. Confirm that you saved it before creating the group. If submission times out, keep that code and check recovery before starting over.
3. Choose **Invite a Mac**. Give the five-minute invitation directly to the second Mac. Use **Join** there with the same HTTPS origin, verify scope and return the pairing proof directly to the owner. Check the complete fingerprint on both screens in person. Type it on the owner Mac to approve. The guest must also confirm the matching fingerprint before its own records are exchanged. Start again with a new invitation if the group changes. Never accept an unexpected pairing request.
4. While running, the app checks on startup and about every 30 seconds after a pass. It checks a pending admission about every six seconds. **Sync now** requests an immediate check. For a two-device test, save different synthetic records offline, reconnect and wait for both devices to catch up. Compare the checkpoints and verify the records on both Macs. Closed apps resume when reopened.
5. If both Macs change the same record, review each version in Device Sync. Deletions can be one of the versions. Unverified gaps in signed history, bulk deletes and a whole category disappearing can also require review. Save any open draft somewhere safe before reloading a screen after a remote change. Check **Restore recent changes** for encrypted local copies of incoming replacements or deletions. A restore becomes a local edit and may sync to the other Macs. A newer edit blocks restoration.
6. **Pause** stops automatic exchanges on this Mac. **Disconnect** clears local sync state and its undo history, retaining ordinary records. It does not revoke membership. On the owner Mac, compare the full device ID and **Revoke** a lost Mac. Future updates use fresh keys. Previously delivered copies remain readable. A malicious relay may withhold updates, so compare checkpoints directly if you suspect stale state.
7. If the owner is lost, use **Recover** with a trusted endpoint and the saved code on a clean, backed-up Mac. This replaces the owner and revokes all other devices. Re-pair each trusted Mac. A damaged or unreadable pairing can be archived before recovering. Try unlocking Keychain first. If the recovery code leaked, use a new group and new Worker. Recovery retains the old code. Without a trusted owner or recovery code, no server password reset is possible.

Avoid sharing a plan through both Syncthing and Device Sync. An incoming edit to a folder-shared plan detaches that plan locally to prevent forwarding changes to another group. Old folder copies remain. Conversation history is never a sync category. Check the [security boundaries](../relay/README.md#security-boundaries) for size limits, key handling and residual risks.

## 8. Recover without losing data

First quit the app and stop any setup job you own safely. Make a private backup of the complete data folder, including hidden files, before any repair. Preserve the original and test restoration in a separate folder. Keep model storage and the app bundle available separately.

| Symptom | Next check |
|---|---|
| Empty library after restart | Check the mounted volume, selected folder and shell overrides. Run `scripts/setup status`. |
| Missing model | Verify the local Ollama server and `ollama list`. While online, retry the install or use the exact pull command shown in Content. |
| Broken or missing pack | Compare status with a checksum check. The in-app exclusion of a failed pack lasts for this session. The setup verify command writes the results to disk. Restore matching data from backup or rerun the same installation online after backup. A retry can remove a damaged pack. |
| Unreadable `state.json` | Keep the damaged original. Restore a matching known-good copy alongside the same content in a separate directory. Never replace it with an empty file. |
| Lost document index | Start with the original documents and state in a test restore. A fresh index should rebuild missing records on launch. Check for extraction errors, image-only pages or words-only search. |
| Map or place data unavailable | Check region names, overviews, `places.db` and `climate/`. Restore damaged files from backup. A map listing alone can miss damage. |
| Tests fail with local socket permission errors | Allow localhost and local IPC in the test environment. Keep external traffic denied for offline tests. |

A restored copy can contain previous sharing settings and device identity. Keep it isolated from peer folders and real networks during recovery. Use manual plan export and import for a different active computer.

## 9. Report a problem safely

Include the source revision, macOS and Node versions, architecture, tier, region IDs, failed step, exit code and a redacted error. Include whether the test used real hardware, a fixture, blocked external traffic or a disconnected machine. Check screenshots for home coordinates, names, machine labels and private paths.

Keep full logs, data folders, notes, transcripts, raw setup status, model prompts, account details, keys, QR invitations and recovery secrets private. Before making a repository public, review both current files and history, including commit author metadata and bundled asset terms. An ignore rule cannot remove a file from Git history.

## Offline rehearsal

1. Skip downloads on a clean profile. Open **People** and add test participants. Record capacity explicitly. In **Today → New plan**, choose a template or a blank checklist, select participants and assign a task. Add a supply requirement with a quantity and unit. Verify who is available and able to help before acting on any assignment.
2. In **Supplies**, try a similarly named item with the wrong unit. Check the gap in Today. Verify the counted lots, expiry, condition and access in person. Estimates depend on the rates you enter. A plan cannot reserve stock against another plan.
3. Complete a task. Change a person's needs and return to Today to review the change. Preview **Print handout** and check the text before sharing. Keep full plans, coordinates, exports and backups private. Text you type may identify people even when dedicated name fields are hidden.
4. In **Content → Offline drill**, run the checks. Open a sample book, inspect the whole intended area in Map and verify the route on the print preview. A sample cannot prove the complete download. Missing downloads require a connection or a prepared local copy. For a model check, choose local Qwen in Ask and deliberately send a test question. Check the cited passage yourself. Field Guide drafts still need human review.
5. In **Power**, enable Reserve. Confirm that Ask is paused and local tasks and word search still work. This also blocks AI imports and embeddings. Reserve resets on quit. It leaves downloads, sync and system settings alone. Readings stay in memory for up to 20 minutes while the app runs. Today and Power sample every 30 seconds while visible. CPU and working memory cover Collapse processes only. Shared memory may overlap. External model servers are excluded. A missing reading means unavailable.
6. Quit and reopen. Recheck the saved task and any recoverable draft. Device Sync can only exchange changes when peers can reach the relay. Check pending edits and conflicts before relying on a second copy. Conversations remain local.
7. In **Content → Record backups**, use **Back up records** on private storage outside the checkout, active data and shared plan folders. The file is readable, up to 64 MiB, and contains plans, people, inventory, pins, routes and notes. Use encrypted storage. Its checksum detects damage but cannot authenticate the sender. Only restore your own trusted copies. **Restore a copy** writes and verifies a separate folder without changing your active profile. Keep separate copies of downloaded content. This export excludes credentials, pairing state, conversations, drafts, models and machine settings.
