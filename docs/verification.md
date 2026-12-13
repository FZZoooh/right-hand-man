# Verification and Testing

## Standard Checks

Run `pnpm verify` before committing (CI in `.github/workflows/ci.yml` runs the same command on `windows-latest` with Node 22.13):
- `pnpm check:i18n` — localization guard (`scripts/check-i18n.mjs`).
- `pnpm compile` — `tsc --noEmit` + `scripts/check-syntax.mjs` (syntax check for `.mjs` in `server/`, `scripts/`, `src/lib/` + UTF-8 BOM and PowerShell parser check for `.ps1`/`.psd1`). Must pass after every change.
- `pnpm test:server` — runs 47 backend/shared regression scripts via `scripts/run-server-tests.mjs` (180 s per script; isolated temp `USERPROFILE` + fake upstream via `scripts/temp-config.mjs`, never touches real config).
- `pnpm build` — production build to `.output/chrome-mv3`.

For front-end-only changes, run at least `pnpm check:i18n`, `pnpm compile`, and `pnpm build`.

## Reloading After Changes

- **Extension (`src/`)**: rebuild (`pnpm build`) and click **Reload** at `edge://extensions`.
- **Backend (`server/`)**: restart the backend process (`pnpm server` or tray).
- **`~/.config/righthandman/settings.json`**: no restart needed for LLM/provider fields (re-read per request); `port`, `token`, or `dataDir` changes require a restart (the tray re-reads every 4 s and restarts automatically).

## Windows Agent Sandbox Workaround

Under the agent's Windows sandbox, `pnpm verify` can fail at `test-edge-profile.mjs` or `test-i18n-guard.mjs` with `EPERM` / `neither pwsh nor powershell is available` because `spawnSync` pipes are blocked (not assertion failures). Run the remaining scripts individually plus `pnpm build`, and verify those two manually:
- `pwsh -File scripts/edge-test.ps1 -ValidateOnly` for `-ProfileName ci`, `..`, and default.
- `node ../scripts/check-i18n.mjs` from `docs/`.

## Backend Probes

- Start the service with `pnpm server`, then check `curl http://127.0.0.1:8787/health`.
- Use `node scripts/test-chat.mjs "question"` to inspect SSE events (reads port/token from `settings.json`).
- Manual probes that touch the real config/DB (`test-chat`, `test-cache`, `test-shot`, `test-pdf-prompt`, `test-selection-context`) refuse to run unless `PAGEASK_ALLOW_REAL=1`.

## UI Verification (Manual Only in Agent Sessions)

There are no DOM unit tests for the panel; UI changes are covered by type checking + manual testing. **Never launch Edge or CDP from an agent session** (`msedge.exe` crashes with `APPCRASH … 0x80000003` in the sandbox and browser automation lacks permissions). Instead, provide exact manual steps for the user:
1. Reload `.output/chrome-mv3` at `edge://extensions`.
2. Serve `test/` on port `8811` and open `http://127.0.0.1:8811/article.html` (or relevant fixture).
3. Exercise the change in both **light** and **dark** modes, specifying exact expected visual/behavioral outcomes.

Human-run CDP helpers live in `scripts/edge-test.ps1`, `scripts/cdp-eval.mjs`, `scripts/cdp-key.mjs`, and `scripts/cdp-dark.mjs`.

## Registering Regressions & Decisions

- Add new backend/shared regression scripts under `scripts/test-*.mjs` and register them in `scripts/run-server-tests.mjs`.
- Record new architectural decisions or pitfalls in the appropriate active file under `docs/` or in commit messages — never backfill `docs/archive/`.
