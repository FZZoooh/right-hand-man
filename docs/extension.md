# Extension Reference and Constraints

## Injection, Panel Opening, and Key Pinning

- `grabPage()` is serialized by `scripting.executeScript({func})` and injected into the active tab: it **must be fully self-contained** (no imports, no module-scope variables, no external helpers).
- Opening the panel on toolbar click uses `setPanelBehavior({ openPanelOnActionClick: true })`. Inside `contextMenus.onClicked`, `sidePanel.open()` **must be called before the first `await`**, or Chrome/Edge drops the user gesture (`may only be called in response to a user gesture`).
- `extension-key.json` pins the same extension ID in both dev (`.output/chrome-mv3-dev`) and prod (`.output/chrome-mv3`) builds, so only one build can be loaded at a time. Replacing the key via `pnpm ext:key` changes the extension ID — reload the extension and restart the backend afterwards.

## Localization and Theming

- **i18n**: all user-facing strings live in `src/lib/i18n.ts` and `src/lib/i18n.en-US.ts` (`t('module.name')`). Identical keys (`satisfies Record<MessageKey, string>`) are enforced by `tsc`; components must not hard-code Chinese UI copy.
- `settings.locale` (`auto` / `zh-CN` / `en-US`, default `auto` follows the browser) is resolved by `resolveLocale()`. After switching, call `setLocale()`, re-render, and keep `<html lang>` in sync.
- **Theming**: use only CSS variables in `src/entrypoints/sidepanel/style.css` (`:root` light palette + `:root[data-theme='dark']` dark palette); never hard-code colors.
  - `style.css` omits `prefers-color-scheme` media queries on purpose so the dark palette is defined once.
  - `settings.theme` (`auto` / `light` / `dark`, default `auto` follows OS) is resolved by `src/lib/theme.ts` (`matchMedia` also tracks live OS switches) and applied via `data-theme` on `<html>` (same mechanism as `data-font-size`).
  - Keep the `localStorage` mirror `pageask.theme` written by `App.tsx` on settings load/save and restored in `main.tsx` before first paint (`browser.storage.local` is async and would flash).

## Navigation, Storage, and Conversation Identity

- **3-tab navigation (`Chat`, `History`, `Settings`)**: keep `.chat-pane` mounted with `visibility: hidden` (`.chat-pane.is-hidden`) when another tab is active so the uncontrolled `contenteditable` draft and scroll position survive tab switches. Never unmount `.chat-pane` on tab change.
- **Settings & URL normalization**:
  - Storage key is `pageask.settings.v2`; strip trailing slashes from `backendUrl`.
  - Conversation keys use normalized URLs (strip `#hash` and tracking params like `utm_*` / `fbclid`) and preserve explicit non-default ports (`siteLabel()` uses `host`, not `hostname`, so `127.0.0.1:8811` and `127.0.0.1:9000` stay distinct).
  - `grabPage()` returns a stable `pageUrl` from the Navigation Timing initial document URL so SPA routes and passive `pushState`/`replaceState` scroll markers share one conversation identity while `url` tracks the active route for metadata, screenshots, and selections. Hard navigation resets `pageUrl`; the backend owns conversations strictly by `pageUrl`.
- **"New chat" session intent**: persisted in `browser.storage.session` under `pageask.newChatUrl` (the normalized URL whose latest conversation was abandoned) so panel close/reopen/reload preserves it without surviving browser restarts (never move to `storage.local`). Auto-resume skips that URL; sending a message, opening a history conversation, or changing pages clears it. Transient `pageState: loading` (`pageUrl === null`) during page reloads must **not** clear it.

## Streaming, Chips, Phases, and Scroll Model

- **Send/stream stability**: preserve the synchronous `sendingRef` gate in `App.tsx`, 50 ms batched `setState` updates for streaming tokens, and `contenteditable` reference chips.
- **Reference chips**: stored in user rows as `<pageask-quote>…</pageask-quote>` / `<pageask-file>…</pageask-file>` (non-HTML `pageask`-prefixed tags so literal `<q>` tags in code discussions are never mistaken for chips). `rowsToItems` converts them to Markdown blockquotes (`> …`, `> file: name`) when building upstream requests; `messages.format_version` stamps the storage encoding.
- **Phases**: a turn renders as phases (each think/tool segment + following answer). `processMs` on `content`/`replace` frames is server-authoritative — never reintroduce a client phase timer or clear the centering lock on first content (causes `0.0 s` and collapse-jump bugs).
- **Bottom-spacer / center-on-send scroll model (`useConversationScroll.ts` + `--composer-dock`)**:
  - `.list` sets `overflow-anchor: none`; the lead/spacer absorbs answer growth and think-block collapse.
  - The "scroll to bottom" button tracks the real content bottom (`.list-end`), revealing when growing content passes the fold without manual scroll while ignoring the empty spacer beneath a centered question. Do not replace with unconditional `scrollTop = scrollHeight`.
  - Editing a question reuses the spacer + 30 s lock anchored at the Send-click scroll offset (never re-centering) so deleting later rows does not clamp and visibly jump the viewport.
- **Image attachments**: the panel downscales attached images to a 2048 px long edge before upload.
