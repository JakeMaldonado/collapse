# Collapse — working rules

Read `specs/SPEC.md` before changing anything. Build its milestones in order.

- Content (ZIMs, PDFs, map files, models) lives in the data directory (`LBC_DATA_DIR`, default
  `~/Collapse`). Never commit content, and never copy it into the repo.
- To install or add content, use `scripts/setup` (`install --tier`, `add`, `status`, `verify`).
  Add a new downloadable pack by adding an entry to `content/manifest.yaml`, not by hardcoding a
  URL in a script.
- Every desktop server binds to `127.0.0.1`. Add no telemetry, Collapse login, auto-update or remote asset. See section 11 of the specification for opt-in connections.
- The app must work with networking off. Test that before reporting a milestone done.
- One test per requirement, titled with its ID (`it('REQ-AI-4 …')`). Tests never download real
  content; use `tests/fixtures`.
- Before adding any PDF or dataset to the manifest, check its licence and record it in the entry.
- Field Guide cards always cite their sources and start as `status: draft`. Only the user marks
  a card `reviewed`.
- Run `npm test` and `npm run typecheck` before reporting work done. `docs/verified.md` records
  what milestone 0 confirmed and what is still open; update it when you confirm something on the Mac.
