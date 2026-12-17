# Working on Collapse

Collapse is an Electron, Vue and TypeScript desktop app for Apple Silicon Macs. Its local library, plans and assistant must stay usable after provisioning when the internet, Claude, Syncthing and Cloudflare are all unavailable.

## Start here

1. Read [the setup guide](docs/SETUP.md) before installing anything. For code changes, read [the specification](specs/SPEC.md), [CLAUDE.md](CLAUDE.md) and the relevant [verification notes](docs/verified.md). Historical checks describe specific builds. Check the current scripts, manifest and tests before acting.
2. Inspect `git status --short --branch`, `uname -m`, `node --version`, `npm --version` and available disk space. Preserve existing work. Keep checkout, data and sharing folders distinct. On a case-insensitive Mac, `~/collapse` can be the same directory as `~/Collapse`.
3. Determine whether the user wants a code check or a usable library. A code check needs only Node, npm and the root dependencies. For a real installation, agree on the destination, tier, regions and tool installs before large downloads. Check for existing data and legacy folders before any setup command. Ask before migrating, deleting, replacing, publishing, spending or sending user data elsewhere.
4. For a new feature, agree on observable success criteria before implementation. Reproduce bugs before fixing them and add a failing regression test. Follow milestone dependencies and label tests with the relevant requirement ID. Preserve existing acceptance tests and fixtures.

## Project map

| Area | Start with |
|---|---|
| Today and manual plans | `src/renderer/src/screens/TodayScreen.vue`, `src/main/fieldRecords.ts`, `src/main/plans.ts` |
| Reserve and recovery | `src/main/fieldPower.ts`, `src/main/fieldBackup.ts`, `src/renderer/src/components/ReadinessDrill.vue` |
| First-run guide | `src/main/onboarding.ts`, `src/main/onboardingDownloads.ts`, `src/renderer/src/components/onboarding/`, `tests/welcome.test.ts` |
| Provisioning and pack checks | `scripts/setup`, `src/setup/cli.ts`, `content/manifest.yaml` |
| Folder selection and storage | `src/shared/paths.ts`, `src/shared/state.ts`, `src/main/` |
| Desktop and IPC | `src/main/index.ts`, `src/preload/api.ts`, `src/preload/index.ts` |
| Screens, shared controls and style | `src/renderer/src/` |
| Local assistant and optional online questions | `src/main/agent/`, `src/main/askService.ts`, `src/main/claude.ts` |
| Plan delivery and conflicts | `src/main/sharingService.ts`, `src/main/planSync.ts`, `src/main/planJournal.ts`, `src/shared/planMerge.ts` |
| Device Sync | `src/main/vault/`, `src/main/vaultRecords.ts`, `src/shared/vault.ts`, `src/main/editGuard.ts`, `src/renderer/src/screens/DeviceSyncScreen.vue`, [Worker and protocol](relay/README.md) |

## Keep the offline boundary intact

- Bind helpers to loopback. Keep renderer isolation, sandboxing, the typed preload API and the separate reader session. Treat documents, model output, incoming plan files and URLs as untrusted input. Validate at boundaries, return new objects and surface partial failures. Keep personal data out of logs.
- Keep all rendering assets local. Never add telemetry, a login requirement, background downloads or a cloud dependency to startup, saving or search. Keep Qwen as the default. Use stubs for online Claude. Do not send real prompts, inspect credentials or attach files or chat history without explicit authorization.
- The model can propose changes. Only the user can accept them. Preserve stable task identities, pending changes, stop markers and unresolved conflicts. Test offline edits, restart and reconnection with separate synthetic profiles. The desktop imports the v2 client. Keep the Worker, Miniflare, CLI and v1 demo out of the runtime. Do not add categories to Device Sync without fresh consent. Exclude conversations, machine settings, credentials, logs, library files and models. Preserve the IPC sender and frame checks, fingerprint comparison, recovery acknowledgment, encrypted checkpoint and stale editor guard. Use ephemeral credentials and synthetic data. Never run deployment or real enrollment as part of tests.
- Use the setup guide or `scripts/setup` for library changes and the manifest for downloadable packs. Record licence and provenance before adding datasets or PDFs. Cite Field Guide sources and start new cards at `status: draft`. Only a human reviewer may mark them reviewed.
- Keep downloaded content, private plans, notes, chats, model weights, live databases, keys, invitation images, credentials, logs and personal screenshots out of Git. Use `tests/fixtures/` and disposable directories for tests. Never run setup against someone's real profile for a code check.

The public relay and private Worker have different configuration files. Use the local simulator for tests. Never set a real endpoint for automated enrollment, embed an operator secret in the app or enable sync at startup for an unpaired Mac. Check device limits, abuse controls, inactivity policy, address and privacy text when changing the relay. Verify new groups can register beyond the former 100-group ceiling and existing groups can still sync. Keep `onboarding.json` private. Use mock downloads and disposable folders in tests.

## Verify and hand off

On a fresh checkout with dependencies missing, use `npm ci --no-audit --no-fund` while connected. From the root run the following checks.

```sh
npm test
npm run typecheck
npm run build
git diff --check
git status --short
```

Run the [relay checks](relay/README.md) separately if that package changed. For UI work capture matching before and after screenshots with synthetic data. For desktop changes, run the [disconnected checklist](docs/SETUP.md#6-test-with-the-internet-disconnected) on a provisioned test profile. Never disconnect the user's network without approval. Tests require local sockets even when external traffic is blocked.

Report exactly what passed, what failed and what was simulated. Record new Mac verification in `docs/verified.md` with the build and limits. Redact private paths and content. A green build alone cannot certify offline readiness. Leave commits, pushes, publication, release signing, deployment and live enrollment to the user unless explicitly authorized.
