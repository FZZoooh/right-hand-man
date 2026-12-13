# UI and Copy Discipline

Both the side panel (`src/entrypoints/sidepanel/`, `src/components/`) and the backend settings page (`server/webui.mjs`) share a flat, restrained Material Design 3 neutral surface hierarchy. **Every visual element, animation, and sentence must be motivated** — if it does not orient the user, communicate an actual state change, or reduce friction, delete it.

## Palette and Surfaces

- Stay on neutral grayscale surfaces (`--md-sys-color-surface*`) with one deliberate steel-blue accent (`--md-sys-color-primary`, `--md-sys-color-secondary-container`).
- Do not add purple/lavender/aurora accents (`--md-sys-color-tertiary-container`) on interactive controls, or gradients where flat colors work.
- Reserve `--md-sys-color-error`, `--md-sys-color-warning`, and `--md-sys-color-success` strictly for genuine error, warning, and success states (never paint normal metadata like `PDF N pages` in error red).

## Layout and Containers

- Separate sections with whitespace and hairline borders (`border-top` / `border-bottom`), not nested cards or floating shadowed bottom docks.
- Both `SettingsPanel` and `server/webui.mjs` use flat hairline-divided sections and a flat sticky footer.

## Decorative Restraint, Icons, and Motion

- Ban emojis and AI-sparkle icons (`✨`, `auto_awesome` / `IconSparkle`) in UI controls, chips, headings, and summaries.
- No decorative hero emblems, scalloped badges, or giant placeholder icons in empty states, headers, or confirmation dialogs.
- Use consistent monochrome Material Symbols icons only where an icon adds clarity (navigation tabs, icon-only toolbar actions, file-type tiles, status check/error). Never put redundant icons on plain text buttons like `Save`.
- Keep loading indicators minimal (single-stroke circular `Spinner` in `icons.tsx`): no multi-shape morphing Bezier loaders, no competing text-shimmer + spinner combos, no hover tilts/rotations on icons, and no button corner-radius squishing on `:active`.

## Headings and Badges

- Use plain sentence-case `<h2>` headings for sections — never tiny uppercase, wide-tracked, accent-colored overlines (`text-transform: uppercase; letter-spacing: 0.06em`).
- Badges and status pills are only for exceptional or actionable states (e.g., `Missing` API key warning). Never show perpetual `Configured` green pills, `Stateful`/`Stateless` pills, or unread-style numeric counters on navigation tabs.

## Typography and Separators

- Use an honest native system font stack (`system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei UI', sans-serif`) — never list unloaded web fonts (`Google Sans`, `Roboto`, etc.).
- Do not use centered dots (`·`) to join metadata or prose: use whitespace (`gap`), natural punctuation (commas in prose, `/` for paired metrics like `in / out`), or typographic hierarchy (e.g., muted inline version beside `<h1>`) so narrow viewports wrap cleanly without orphaned glyphs.

## Plain, User-Centered Copy

- Write direct, literal copy — no marketing verbs, taglines, or empty-state hype subtitles.
- Never add hints that merely repeat the adjacent label, placeholder, or button (e.g., `"Enter an API key"` below `API Key`, or `"Local backend"` below `Backend URL`).
- Never leak internal identifiers, architecture details, or privacy bragging into UI text (no `web_search` / `fetch_url` function names, no `"stored only in this browser"`, no `"Local backend"` filler).
- Never repeat the same failure twice (don't render a synthesized duplicate string inside `<pre class="raw">`, and don't show an empty-state screen beneath `.page-error` or during transient `loading`).
- Keep both dictionaries (`src/lib/i18n.ts` and `src/lib/i18n.en-US.ts`, plus `server/i18n/*.mjs`) clean — delete unused keys when removing UI elements.
