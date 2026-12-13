# AGENTS.md

Collaborator guide for **RightHandMan** (formerly PageAsk): a Chromium MV3 side-panel extension (`src/`, WXT + React 19 + TS strict) with a local Node ≥ 22.13 backend (`server/`, zero-dep core + `pdfjs-dist` + `fflate`). Personal-use tool; the API key stays only in `~/.config/righthandman/settings.json`. Legacy `pageask` identifiers (`pageask.settings.v2`, `pageask.log`, `[pageask]`, `PAGEASK_ALLOW_REAL`, `/health/live`'s `app`, tray mutex, `PageAsk Tray.lnk`) are intentional — do not rename them.

## Documentation (read the matching doc before editing)
- `docs/architecture.md` — data flow, SSE/tool loop, workspace/artifacts, attachments, inline images, crash recovery, dead ends.
- `docs/backend.md` — settings/extension-id, security/auth/SSRF/proxy, SQLite/Responses API, errors/i18n/tray, limits.
- `docs/extension.md` — `grabPage`/sidePanel, 3-tab/theming/i18n, URL/new-chat identity, streaming/chips/phases, scroll model.
- `docs/ui-and-copy.md` — MD3 surfaces, palette, icons/motion, typography, copy discipline (side panel + `server/webui.mjs`).
- `docs/verification.md` — `pnpm verify`, Windows sandbox workarounds, manual backend/UI checks, regression suite.
- `docs/archive/` — outdated planning, prior-art, and past code reviews (**do not read**).
- `README.md` — bilingual user-facing install/usage/FAQ. If a doc conflicts with source, source wins (update the doc).

## Layout & commands
- `src/` (extension: `entrypoints/`, `components/`, `lib/`), `server/` (backend + `i18n/` + gitignored `data/`), `scripts/` (PowerShell tray, guards, regressions), `test/` (manual fixtures). Maintain version only in `package.json`.
- `pnpm verify` (`check:i18n` + `compile` + `test:server` + `build`) — run before committing; front-end-only edits need at least `check:i18n` + `compile` + `build`.
- `pnpm compile` (`tsc --noEmit` + `.mjs`/`.ps1`/`.psd1` syntax/BOM) | `pnpm check:i18n` | `pnpm test:server` (47 regressions) | `pnpm build` (`.output/chrome-mv3`) | `pnpm dev:edge` | `pnpm server` | `pnpm tray:bg` | `pnpm ext:id` (`pnpm ext:key` changes extension ID).

## Cross-cutting invariants
- **Security**: Backend binds `127.0.0.1` only; CORS fails closed to same-origin + `extension-key.json` ID; API key never enters extension, `chrome.storage`, logs, or plaintext responses; outbound model/page URLs go through `server/net.mjs` + `server/proxy.mjs` with streaming byte caps.
- **Contracts & i18n**: Update SSE/chat protocol on both sides (`server/index.mjs` ↔ `src/lib/chat.ts`). No hard-coded Chinese in UI/backend/tray code (`pnpm check:i18n`); keep `zh-CN`/`en-US` (and server `en-XA`) aligned; emit backend errors via `errorPayload()`/`UpstreamError` `code` + matching `error.<code>`.
- **Verification**: Never launch Edge or CDP from an agent session (`msedge.exe` crashes in the sandbox); provide manual browser steps instead. Register new backend regressions in `scripts/run-server-tests.mjs`; never run real-config probes without `PAGEASK_ALLOW_REAL=1`.

## Code & git style
- 2-space indent, single quotes, semicolons, trailing commas, ~120 cols. Strict TS (`noUncheckedIndexedAccess`), avoid `any`; exported types live in `src/lib/*.ts`. Keep backend HTTP/proxy/DB zero-dependency (`pdfjs-dist` only in `server/pdf.mjs`, `fflate` only in `server/office.mjs`).
- Write comments (explain *why*, not *what*) and conventional commit messages (`type(scope): summary`) in English; i18n dictionaries are exempt.
- Start every independent task from a clean tree: run `git status` first and commit prior unfinished work separately.
