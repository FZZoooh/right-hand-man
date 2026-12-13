# Architecture, Data Flow, and Dead Ends

## Repository Layout

- `src/entrypoints/background.ts` — service worker: `sidePanel` behavior and context menus.
- `src/entrypoints/sidepanel/` — 3-tab side panel:
  - `App.tsx` orchestrates Chat / History / Settings and the send lifecycle.
  - `chat-stream.ts` reduces SSE events; `messages.ts` holds the pure message model; `editorDom.ts` adapts the `contenteditable` composer.
  - `useAttachmentDrafts.ts` and `useConversationScroll.ts` own draft uploads and scroll anchoring.
  - `AttachmentCards`, `Composer`, `HistoryPanel`, `PageCard`, `RoundPanel`, `SettingsPanel` are UI components; `style.css` owns all light/dark CSS tokens and layout.
- `src/components/` — `MarkdownView.tsx`, `ArtifactCard.tsx`, `ErrorBoundary.tsx`, `icons.tsx`.
- `src/lib/` — `chat.ts`, `extract.ts`, `pdf.ts`, `attachments.ts`, `artifacts.ts`, `settings.ts`, `theme.ts`, `i18n.ts`, `i18n.en-US.ts`, plus pure `.mjs` helpers (`artifact-preview`, `artifact-tags`, `format-time`, `image-ref`, `latex-to-unicode`, `markdown-stream`, `table-markdown`).
- `server/` — backend: `index.mjs` routing + `db`, `tools`, `workspace`, `pdf`, `office`, `attachments`, `images`, `text`, `log`, `webui`, `net`, `proxy`, `lifecycle`, `errors`, `upstream`, `extension-id`, `settings`.
- `server/i18n/` — backend dictionaries (`zh-CN.mjs`, `en-US.mjs`, `en-XA.mjs` pseudo-locale) and `t()` / `negotiateLocale()`.
- `server/data/` — gitignored runtime artifacts (`righthandman.db`, `shots/`, `attachments/`, `images/`, `pdfs/`, `workspaces/`, logs, `run.json`).
- `scripts/` — PowerShell launcher/tray, regression runner (`run-server-tests.mjs`), CDP/smoke helpers, `ext-key`/`ext-id`, `i18n/{zh-CN,en-US}/Tray.psd1`.
- `test/` — manual-test fixtures (`article.html`, `spa.html`, `*.pdf`).
- `docs/` — active collaborator docs (`docs/archive/` holds superseded historical docs — do not consult).

## Data Flow

1. **Panel startup & tab extraction (`readActiveTab()`)**:
   - Regular pages inject self-contained `grabPage()` via `scripting.executeScript`, then extract main content with Defuddle.
   - PDFs are fetched as bytes by the extension (with cookies) and parsed server-side via `POST /pdf` (local `file://` PDFs pass `fileUrl`).
   - Restricted pages (`edge://`, extension stores) immediately report "can't read this page".
2. **Send lifecycle**:
   - For web pages, if the page snapshot is older than 5 s, the extension re-reads the body.
   - It always re-reads selection and viewport and captures the visible area before calling `POST /chat` (SSE stream).
3. **Prompt & tools**:
   - The system prompt stays static; page body is **not** stuffed into it. Page metadata and selection travel as a per-turn `developer` message stored in the user row.
   - The model reads content on demand via `read_page`, `read_file`, `screenshot`, `render_pdf_page`, `view_image`, `web_search`, `fetch_url`, and the per-conversation workspace tools (`list_files`, `copy_attachment`, `read_workspace_file`, `write_file`, `edit_file`, `copy_file` in `server/workspace.mjs`).
   - Generated workspace files referenced by `<artifact>` tags render inline via `ArtifactCard` with preview (Markdown/HTML/code/CSV-TSV table), quote, and download actions.
4. **Inline base64 image rewriting**:
   - `server/images.mjs` replaces inline `data:image/…;base64,…` (Markdown image or HTML `img` `src`) with `base64_encoded_image://<sha256(base64)[0..32]>` and stores bytes in `server/data/images/<hash>`. URL-referenced images stay untouched.
   - `view_image` resolves a `base64_encoded_image://` ref, local path / `file:` URL, or public `http(s)` URL into an `input_image`.
   - Page bodies are filtered once at `/chat` ingest before `buildPageContext()` computes selection offsets so `read_page` offsets match the prompt; attachments, `fetch_url`, and `web_search` are filtered where read.
   - `src/lib/image-ref.mjs` is a display-only twin for the page reader/copy button and must stay byte-identical (`scripts/test-image-ref.mjs` enforces parity); the page bar char/token counts follow the filtered text.
5. **Tool loop**:
   - No step limit; each tool call times out at 60 s and 3 consecutive failures trip a breaker on remaining tools.
   - The user can abort anytime via Stop (`AbortController`); each assistant segment and its tool results persist atomically in one `addTurn()` transaction at round end.
6. **SSE events & phases**:
   - Events: `meta`, `reasoning`, `content`, `replace`, `usage`, `tool`, `done`, `error`, `title`.
   - `replace` carries authoritative final text when streamed deltas differ — the client must replace the current segment, never append.
   - `streamChat()` (`src/lib/chat.ts`) parses `res.body` manually; `chat-stream.ts` reduces events into message updates. The UI groups each think/tool segment and its following answer into one phase.
7. **Abnormal process exit & crash recovery**:
   - Backend writes `server/data/run.json` at startup (30 s heartbeat + OS uptime) and deletes it on clean exit.
   - On Windows, shutdown/restart/logoff kills console processes without a catchable signal (exit code `0x40010004`). The tray handles `SystemEvents.SessionEnding` (`scripts/session-guard.ps1`, compiled C# because `SystemEvents` fires on a thread without a PowerShell runspace) and triggers `/api/shutdown` before Windows proceeds. If that loses the race, the tray treats `0x40010004` as session-ended, removes the stale marker, and skips restart.
   - `previousExitKind()` ignores markers whose uptime exceeds current OS uptime (proving reboot). Only a same-boot leftover sets `/health.lifecycle.abnormalPreviousExit` and triggers tray warnings; `/health.lifecycle.previousExit` reports `clean` / `crash` / `osShutdown`.
   - If the last DB row on crash is an unanswered user message, the panel calls `POST /conversations/:id/recover` on load, restores the text (and attachments) into the composer, and deletes the row. An existing draft is never overwritten; recovery defers to the next load.
8. **Attachments**:
   - Uploaded individually on add (`POST /attachments`, raw body, URI-encoded `X-File-Name`). Backend sniffs format from bytes (never filename), extracts document text (`pdfjs-dist` / `fflate` / UTF-8·UTF-16·GB18030), stores originals in `server/data/attachments/`, and returns a **pending** row.
   - `/chat` sends `attachments: [id]` to bind them to the user message. On replay, each user row receives deterministic `<attachment file_id=… name=… type=…/>` tags before its text and images as `input_image` (budget: 20 images / 12 M chars); documents are read on demand via `read_file`. Recovery returns message attachments to pending.

## Dead Ends (Already Disproved)

- **Panel keyboard shortcuts / async `sidePanel.open()` / `activeTab` alone**: `Alt+Shift` collides with OS/IME; `sidePanel.open()` must run synchronously inside `contextMenus.onClicked` before any `await`.
- **Stuffing the full page body into the system prompt**: replaced by static prompt + on-demand `read_page`.
- **Fixing panel hiding on tab switch**: known Edge defect (`microsoft/MicrosoftEdge-Extensions#142`).
- **Overriding configuration via env vars or CLI flags**: `settings.json` is the sole config source (`--debug` only toggles logging).
- **Auto-summarizing pages on load**: the model is called only when the user sends a message.
- **Think-block scroll-jump patches**: growth-only pinning, suppression windows, and pre-commit collapse measurement all shifted the viewport; the bottom-spacer + center-lock model is the working fix.
- **Launching Edge/CDP automatically from an agent session**: `msedge.exe` crashes on startup (`APPCRASH … 0x80000003`) in the Windows sandbox; UI verification is manual.
