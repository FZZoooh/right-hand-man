# Backend Reference and Constraints

## Settings, `--debug`, and Extension ID

- `server/settings.mjs` is the single source of truth (`baseUrl`, `model`, `apiKey`, `state`, `toolsBaseUrl`, `toolsApiKey` with per-field inheritance from main provider when empty, plus `port`, `token`, `dataDir`).
  - Re-read on every call; `dataDir` resolves at import time (tests write `settings.json` before importing server modules).
  - In `writeSettings`, `apiKey === ''` / `toolsApiKey === ''` means "leave unchanged"; a present-but-empty `toolsBaseUrl` clears it back to inheritance (absent stays untouched).
  - No environment variable or startup flag overrides `settings.json`. Missing fields are added once at startup and written back.
  - Changing `port`, `token`, or `dataDir` requires a backend restart; the tray re-reads `settings.json` every 4 s and restarts onto a new port automatically.
- `node server/index.mjs --debug` only toggles verbose diagnostics (`debugLog(scope, …)` in `server/log.mjs` to stderr and `pageask.log`). It is a logging switch, not a config override (off by default).
- `server/extension-id.mjs` derives the extension ID from `extension-key.json` (SHA-256 of DER, first 16 bytes, nibble → `a`..`p`), matching `manifest.key` in `wxt.config.ts`. Any legacy `extensionId` field in `settings.json` is ignored with one log line and dropped on next save. `pnpm ext:id` prints the ID; startup logs it and `/health` exposes `extensionId` + `extensionIdSource` (`extension-key.json` / `missing` / `invalid`).

## Security and Networking

- **Bind address**: `127.0.0.1` only; never `0.0.0.0`.
- **CORS**: only no `Origin` (curl/scripts), same-origin `http://127.0.0.1:<port>` / `http://localhost:<port>`, and `chrome-extension://<id>` are allowed. Anything else (including missing `extension-key.json` leaving the whitelist empty) returns `403`.
- **Auth boundaries**:
  - `/settings` and `/api/settings*` sit before token middleware so the settings UI can recover itself; `/api/settings*` requires same-origin or a valid token.
  - `GET /health/live` requires no auth and reports liveness only.
  - `POST /api/settings/test` accepts draft `baseUrl` (blank `apiKey` uses stored key) and returns status/detail only, never the upstream body.
  - The API key lives only in `~/.config/righthandman/settings.json` — never in extension code, `chrome.storage`, logs, or plaintext HTTP responses (settings UI masks it as `sk-554…f398`).
- **Outbound requests & local-file boundaries**:
  - Model/web-page URLs pass through `server/net.mjs` (public `http(s)` only; blocks loopback, LAN, and cloud-metadata IPs/DNS) and `server/proxy.mjs` (system proxy → proxy env vars → direct, Node built-ins only).
  - HTTP reads enforce both `content-length` and a streaming byte counter; never buffer via `arrayBuffer()` first.
  - `POST /pdf` with `fileUrl` accepts any readable regular `.pdf` on disk (UNC/device paths rejected, 64 MB cap, token-gated) — deliberate personal-use boundary.
  - `view_image` uses the same local-file boundary (plus symlink `realpath` re-check) and emits only sniffed image bytes so prompt injection cannot exfiltrate text files; remote URLs go through `net.mjs`.

## Lifecycle, SQLite, and Responses API

- **Clean shutdown**: all exits must go through `shutdown()` (`SIGINT`/`SIGTERM`/`SIGBREAK`/`SIGHUP`, `POST /api/shutdown`) to delete `run.json`, close connections, and run `closeDb()`. Never call bare `process.exit`, or SQLite WAL won't checkpoint and next start reports an abnormal exit. Do not replace the Windows shutdown guard/marker logic with blind deletion or force-kills (`run.json` may belong to another live instance).
- **Transactions & schema**:
  - `addTurn()` persists assistant and tool rows in one transaction. If the tool loop ends early, unexecuted calls receive `<untrusted_content>` placeholder outputs; `rowsToItems` skips calls without outputs on replay to prevent upstream `400`s.
  - Schema changes add columns in place via `PRAGMA table_info` + `ALTER TABLE` (no destructive migrations). `messages.role` is strictly `user | assistant | tool`.
- **Upstream Responses API**:
  - Do not switch back to Chat Completions.
  - `state=auto` enables `previous_response_id` only for known endpoints (`api.openai.com`, `*.openai.azure.com`, `*.services.ai.azure.com`). A broken chain is detected structurally by 400/404/409/422, falls back to stateless for the whole conversation, and is not retried in that process.
  - Plaintext reasoning items **must** be replayed on every `/chat` request (always carries `tools`; DeepSeek thinking mode returns `400` if historical reasoning is missing when `tools` is present, even on tool-less turns). Tool-less requests (auto-title) must omit reasoning. Send plaintext reasoning content only; never send a real summary or `encrypted_content` (empty `summary: []` is OpenAI schema filler).

## Tools, Attachments, Inline Images, and Limits

- **Tool outputs**: wrap results in `<untrusted_content source=…>` and hard-truncate at `RESULT_CAP = 8000`. Return only a short reason to the model on failure; log full details via `logError` and never leak upstream payloads to the frontend.
- **Attachment lifecycle**:
  - Rows are pending while `message_id` and `conversation_id` are `NULL`. Only pending rows can be `DELETE`d; pending rows > 24 h and unreferenced files are swept hourly.
  - Bound attachments delete only with their message (drop on edit, edit of an earlier question deleting later messages, or conversation deletion), removing the stored file too.
  - In `/chat`, omitted `attachments` means "untouched" (regenerate / older panels); an array on an edit is the complete replacement list. Text may be empty when attachments are present.
  - `tools.mjs` must not import `db.mjs`: `read_file` uses `toolCtx.attachments.{get,list}` and `copy_attachment` uses `toolCtx.attachments.readBytes` (plain text only — binaries/images are refused).
  - `GET /attachments/:id/content` is token-gated and serves non-images as `application/octet-stream` + `nosniff`.
- **Inline image store (`server/images.mjs`)**: caps each inline image at 8 MB (larger payloads stay inline rather than dangling) and the `data/images/` store at 256 MB total, swept newest-first on startup and hourly. Evicted refs make `view_image` answer "no stored image" without throwing.
- **Limits**: `MAX_OUTPUT_TOKENS = 8192`; upstream timeout 300 s; request body 4 MB (`/pdf` 64 MB); PDF 400 pages / 400k chars; attachments 20 MB each / 10 per message.

## Protocol, Error Contract, i18n, and Tray

- **Protocol parity**: keep SSE emits in `server/index.mjs` aligned with `ChatEvent` in `src/lib/chat.ts`, and `page`/`attachments` fields aligned with `ChatRequest`.
- **Error contract**: HTTP 4xx/5xx and SSE `error` go through `errorPayload()` / `UpstreamError` in `server/errors.mjs`. Payloads carry `code` (`domain.reason`), optional `params`, plus matching `error` and `message` localized fallbacks while `code` remains authoritative. Frontend maps `error.<code>` via `tError(code, params, message)`. Define the code first, then update both sides; tests assert `code`, never localized prose.
- **Backend & WebUI i18n**: user-facing strings live in `server/i18n/zh-CN.mjs`, `en-US.mjs`, and `en-XA.mjs` (layout-testing pseudo-locale). `server/webui.mjs` uses `t('webui.*')` with `?lang=` / `Accept-Language` and must contain no hard-coded Chinese; register new locales in `server/i18n/index.mjs`.
- **Tray & watchdog (`scripts/tray*.ps1`, Windows-only)**:
  - Tray copy lives in `scripts/i18n/<culture>/Tray.psd1` (UTF-8 BOM), loaded via `Import-LocalizedData` using `$PSUICulture` (full culture → language prefix → `en-US`/`zh-CN`). Keep `Write-Tray` logs in English.
  - Watchdog checks `/health/live` for liveness and `/health` for model/abnormal-exit status; uses a 50 ms loopback TCP precheck before HTTP; pauses auto-restart with "port in use" if another process owns the port; requires 8 s continuously down before reporting "backend recovered"; and on quit stops only the backend it spawned.
- **Localization guard (`scripts/check-i18n.mjs`)**: runs in `pnpm verify` from any `cwd`; rejects hard-coded Chinese in UI/backend/tray code (`[pageask]` logs and comments exempt), verifies server/client `error.*` coverage, key parity and `en-XA` expansion across dictionaries, and two-way alignment between `Tray.psd1` and `$script:Tray.*`.
