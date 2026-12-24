/**
 * Settings page HTML (`GET /settings`). Deliberately no build step: one string, inline styles
 * and script; edit key / upstream / model, and a save applies on the next request (settings.json re-read).
 *
 * Styled to match the side panel's flat neutral surface hierarchy (hairline-divided sections,
 * connected button groups, sticky bottom action bar). All copy comes from `server/i18n/*.mjs`.
 */
import { DEFAULT_LOCALE, dictionary, format } from './i18n/index.mjs';

export function settingsPageHtml({ version, locale = DEFAULT_LOCALE }) {
  const dict = dictionary(locale);
  const t = (key, vars) => format(dict[key] ?? key, vars);
  const isEn = locale === 'en-US';
  const currentLangLabel = isEn ? t('webui.languageEn') : t('webui.languageZh');
  // `</script>` must not appear in an inline script; the dictionary has no HTML, but escape `<` anyway
  const clientDict = JSON.stringify(dict).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t('webui.title')}</title>
<style>
  :root {
    color-scheme: light;
    --primary: #3b5ba9;
    --on-primary: #ffffff;
    --primary-container: #dbe2ff;
    --on-primary-container: #00174b;
    --secondary-container: #dae2f9;
    --on-secondary-container: #131c2b;
    --error: #ba1a1a;
    --on-error: #ffffff;
    --error-container: #ffdad6;
    --on-error-container: #410002;
    --ok: #1b6d42;
    --ok-container: #b9f0cb;
    --warn: #855300;
    --warn-container: #ffddb3;

    /* Neutral Grayscale Surface Hierarchy (matches light mode side panel) */
    --surface: #ffffff;
    --surface-container-lowest: #ffffff;
    --surface-container-low: #f7f7f7;
    --surface-container: #f2f2f2;
    --surface-container-high: #ededed;
    --surface-container-highest: #e4e4e4;
    --on-surface: #1f1f1f;
    --on-surface-variant: #5e5e5e;
    --outline: #747775;
    --outline-variant: #e0e0e0;

    --standard-curve: cubic-bezier(0.2, 0, 0, 1);
    --effects-fast: cubic-bezier(0.31, 0.94, 0.34, 1);
    --elev-1: 0 1px 3px 1px rgb(26 27 33 / 0.08), 0 1px 2px rgb(26 27 33 / 0.12);
    --elev-2: 0 2px 6px 2px rgb(26 27 33 / 0.1), 0 1px 2px rgb(26 27 33 / 0.14);
    --sb-thumb: color-mix(in srgb, var(--on-surface-variant) 28%, transparent);
    --sb-thumb-hover: color-mix(in srgb, var(--on-surface-variant) 55%, transparent);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      color-scheme: dark;
      --primary: #b4c5ff;
      --on-primary: #002a78;
      --primary-container: #21428f;
      --on-primary-container: #dbe2ff;
      --secondary-container: #3e4759;
      --on-secondary-container: #dae2f9;
      --error: #ffb4ab;
      --on-error: #690005;
      --error-container: #93000a;
      --on-error-container: #ffdad6;
      --ok: #86d9a5;
      --ok-container: #00522b;
      --warn: #f9bd68;
      --warn-container: #653d00;

      --surface: #131314;
      --surface-container-lowest: #0e0e0f;
      --surface-container-low: #1b1b1d;
      --surface-container: #212124;
      --surface-container-high: #28292c;
      --surface-container-highest: #333438;
      --on-surface: #e3e3e3;
      --on-surface-variant: #b8b8bc;
      --outline: #8e918f;
      --outline-variant: #3d3e42;

      --elev-1: 0 1px 3px 1px rgb(0 0 0 / 0.35), 0 1px 2px rgb(0 0 0 / 0.45);
      --elev-2: 0 2px 6px 2px rgb(0 0 0 / 0.4), 0 1px 2px rgb(0 0 0 / 0.45);
    }
  }

  *::-webkit-scrollbar { width: 10px; height: 10px; }
  *::-webkit-scrollbar-track { background: transparent; }
  *::-webkit-scrollbar-thumb {
    border: 3px solid transparent;
    border-radius: 9999px;
    background-color: var(--sb-thumb);
    background-clip: padding-box;
  }
  *::-webkit-scrollbar-thumb:hover { background-color: var(--sb-thumb-hover); }
  *::-webkit-scrollbar-corner { background: transparent; }

  * { box-sizing: border-box; }
  [hidden] { display: none !important; }

  body {
    margin: 0;
    padding: 0;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    color: var(--on-surface);
    font: 400 13.5px/1.6 system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
    -webkit-font-smoothing: antialiased;
  }

  /* Edge-to-edge sticky header bar */
  .topbar {
    position: sticky;
    top: 0;
    z-index: 20;
    background: var(--surface);
    border-bottom: 1px solid var(--outline-variant);
  }
  .topbar-inner {
    max-width: 680px;
    margin: 0 auto;
    padding: 14px 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .brand {
    min-width: 0;
  }
  h1 {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.015em;
    line-height: 1.25;
    margin: 0;
  }
  .ver {
    font-size: 12px;
    font-weight: 400;
    letter-spacing: 0;
    color: var(--on-surface-variant);
  }
  .sub {
    color: var(--on-surface-variant);
    margin: 2px 0 0;
    font-size: 12px;
    line-height: 1.35;
  }

  .lang-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
  }
  .lang-btn {
    height: 34px;
    padding: 0 9px 0 10px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--outline-variant);
    border-radius: 17px;
    background: var(--surface-container-low);
    color: var(--on-surface);
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color 150ms var(--effects-fast),
      border-color 150ms var(--effects-fast);
  }
  .lang-btn:hover,
  .lang-btn[aria-expanded="true"] {
    background: var(--surface-container-high);
  }
  .lang-ico,
  .lang-chev {
    flex: 0 0 auto;
    color: var(--on-surface-variant);
  }
  .lang-ico {
    width: 15px;
    height: 15px;
  }
  .lang-chev {
    width: 16px;
    height: 16px;
    transition: transform 150ms var(--standard-curve);
  }
  .lang-btn[aria-expanded="true"] .lang-chev {
    transform: rotate(180deg);
  }
  .lang-menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 30;
    min-width: 100%;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    border: 1px solid var(--outline-variant);
    border-radius: 12px;
    background: var(--surface-container-low);
    box-shadow: var(--elev-2);
  }
  .lang-opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    padding: 7px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--on-surface);
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1.35;
    white-space: nowrap;
    text-align: left;
    cursor: pointer;
    transition:
      background-color 120ms var(--effects-fast),
      color 120ms var(--effects-fast);
  }
  .lang-opt:hover {
    background: var(--surface-container-high);
  }
  .lang-opt:focus-visible {
    outline-offset: -2px;
  }
  .lang-opt[aria-selected="true"],
  .lang-opt[aria-selected="true"]:hover {
    background: var(--secondary-container);
    color: var(--on-secondary-container);
    font-weight: 600;
  }
  .lang-check {
    flex: 0 0 auto;
    width: 15px;
    height: 15px;
    opacity: 0;
  }
  .lang-opt[aria-selected="true"] .lang-check {
    opacity: 1;
  }

  /* Flat hairline-divided layout matching SettingsPanel */
  main {
    width: 100%;
    max-width: 680px;
    margin: 0 auto;
    padding: 24px 20px 32px;
    flex: 1 0 auto;
  }
  .section + .section {
    margin-top: 28px;
    padding-top: 24px;
    border-top: 1px solid var(--outline-variant);
  }
  .section-heading {
    margin: 0 0 14px;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--on-surface);
  }

  .field {
    display: block;
    margin-bottom: 16px;
  }
  .field:last-child { margin-bottom: 0; }
  .field > span,
  .field-head label {
    display: block;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--on-surface-variant);
  }
  .field > span { margin-bottom: 6px; }
  .field-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 24px;
    margin-bottom: 6px;
  }

  .text-danger {
    flex: 0 0 auto;
    padding: 4px 10px;
    border: 0;
    border-radius: 14px;
    background: transparent;
    color: var(--error);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.25;
    cursor: pointer;
    transition:
      background-color 150ms var(--effects-fast),
      color 150ms var(--effects-fast);
  }
  .text-danger:hover:not(:disabled) {
    background: var(--error-container);
    color: var(--on-error-container);
  }

  input[type=text],
  input[type=password] {
    width: 100%;
    padding: 9px 13px;
    border: 1px solid var(--outline-variant);
    border-radius: 12px;
    background: var(--surface-container-low);
    color: var(--on-surface);
    font: inherit;
    font-size: 13.5px;
    outline: none;
    transition:
      background-color 150ms var(--effects-fast),
      border-color 150ms var(--effects-fast),
      box-shadow 150ms var(--effects-fast);
  }
  input:focus {
    background: var(--surface);
    border-color: var(--primary);
    box-shadow: 0 0 0 1px var(--primary);
  }
  button:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
  }
  small {
    display: block;
    color: var(--on-surface-variant);
    margin-top: 6px;
    font-size: 12px;
    line-height: 1.45;
  }
  small:empty { display: none; }
  .note {
    color: var(--on-surface-variant);
    font-size: 12.5px;
    line-height: 1.5;
    margin: -4px 0 14px;
  }

  /* Connected Button Group (concrete radii + monotonic curve prevent corner bounce) */
  .btn-group {
    display: flex;
    gap: 2px;
    width: 100%;
  }
  .group-btn {
    flex: 1 1 0;
    min-width: 0;
    min-height: 36px;
    padding: 6px 10px;
    border: 0;
    border-radius: 8px;
    background: var(--surface-container-highest);
    color: var(--on-surface-variant);
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1.3;
    cursor: pointer;
    transition:
      background-color 150ms var(--effects-fast),
      color 150ms var(--effects-fast),
      border-radius 200ms var(--standard-curve);
  }
  .group-btn:first-child { border-radius: 18px 8px 8px 18px; }
  .group-btn:last-child { border-radius: 8px 18px 18px 8px; }
  .group-btn:hover:not(:disabled):not([aria-pressed="true"]) {
    background: color-mix(in srgb, var(--on-surface) 8%, var(--surface-container-highest));
    color: var(--on-surface);
  }
  .group-btn[aria-pressed="true"],
  .group-btn[aria-pressed="true"]:hover:not(:disabled) {
    border-radius: 18px;
    background: var(--secondary-container);
    color: var(--on-secondary-container);
    font-weight: 600;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 36px;
    padding: 0 18px;
    border-radius: 18px;
    border: 0;
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color 150ms var(--effects-fast),
      box-shadow 150ms var(--effects-fast);
  }
  .btn.primary {
    background: var(--primary);
    color: var(--on-primary);
  }
  .btn.primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--on-primary) 8%, var(--primary));
    box-shadow: var(--elev-1);
  }
  .btn.tonal {
    background: var(--secondary-container);
    color: var(--on-secondary-container);
  }
  .btn.tonal:hover:not(:disabled) {
    background: color-mix(in srgb, var(--on-secondary-container) 8%, var(--secondary-container));
  }
  button:disabled {
    opacity: 0.42;
    cursor: default;
  }

  .tool-actions {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    margin-top: 2px;
  }
  .tool-actions small {
    margin: 0;
    flex: 1 1 200px;
  }

  .status-msg {
    margin: 0;
    padding: 9px 14px;
    border-radius: 14px;
    background: var(--surface-container);
    color: var(--on-surface-variant);
    font-size: 13px;
    font-weight: 500;
    line-height: 1.45;
  }
  .status-msg:empty { display: none; }
  .status-msg.ok {
    background: var(--ok-container);
    color: var(--ok);
  }
  .status-msg.err {
    background: var(--error-container);
    color: var(--on-error-container);
    white-space: pre-wrap;
  }
  .inline-msg { margin-top: 12px; }

  /* Flat hairline-divided key-value rows (zero nested boxes) */
  .kv-list {
    display: flex;
    flex-direction: column;
  }
  .kv-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 0;
    border-bottom: 1px solid color-mix(in srgb, var(--outline-variant) 60%, transparent);
    font-size: 13px;
  }
  .kv-row:last-child { border-bottom: 0; }
  .kv-label {
    flex: 0 0 auto;
    color: var(--on-surface-variant);
    font-weight: 500;
  }
  .kv-val {
    min-width: 0;
    text-align: right;
    word-break: break-all;
  }
  .kv-val code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    font-size: 12px;
    color: var(--on-surface);
  }
  .kv-status {
    color: var(--on-surface);
    font-size: 13px;
  }
  .kv-status[data-tone="warn"] {
    display: inline-flex;
    align-items: center;
    padding: 1px 8px;
    border-radius: 10px;
    background: var(--warn-container);
    color: var(--warn);
    font-size: 12px;
    font-weight: 600;
  }

  button.path {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    max-width: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--primary);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    font-size: 12px;
    font-weight: 600;
    text-align: right;
    cursor: pointer;
    word-break: break-all;
  }
  button.path:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  button.path svg {
    flex: 0 0 auto;
    width: 14px;
    height: 14px;
  }

  /* Flat sticky action footer matching SettingsPanel */
  .footer {
    position: sticky;
    bottom: 0;
    z-index: 20;
    background: var(--surface);
    border-top: 1px solid var(--outline-variant);
  }
  .footer-inner {
    max-width: 680px;
    margin: 0 auto;
    padding: 12px 20px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .footer-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  @media (max-width: 560px) {
    .kv-row {
      flex-direction: column;
      align-items: flex-start;
      gap: 4px;
    }
    .kv-val,
    button.path { text-align: left; }
    .footer-inner { padding: 12px 16px; }
    .footer-actions .btn { flex: 1 1 0; }
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="brand">
      <h1>${t('webui.title')}<span class="ver">${version}</span></h1>
      <p class="sub">${t('webui.subtitle')}</p>
    </div>
    <div class="lang-wrap" id="langWrap">
      <button
        type="button"
        id="lang"
        class="lang-btn"
        aria-haspopup="listbox"
        aria-expanded="false"
        aria-controls="langMenu"
        aria-label="${t('webui.language')}"
        title="${t('webui.language')}"
      >
        <svg class="lang-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2Zm6.93 6h-2.95a15.65 15.65 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.93 8ZM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96ZM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2s.06 1.34.14 2H4.26Zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.987 7.987 0 0 1 5.08 16Zm2.95-8H5.08a7.987 7.987 0 0 1 4.33-3.56A15.65 15.65 0 0 0 8.03 8ZM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96ZM14.34 14H9.66c-.09-.66-.16-1.32-.16-2s.07-1.35.16-2h4.68c.09.65.16 1.32.16 2s-.07 1.34-.16 2Zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56ZM16.36 14c.08-.66.14-1.32.14-2s-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38Z" /></svg>
        <span id="langLabel">${currentLangLabel}</span>
        <svg class="lang-chev" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><g transform="rotate(90 12 12)"><path d="M9.29 6.71a1 1 0 0 0 0 1.41L13.17 12l-3.88 3.88a1 1 0 1 0 1.42 1.41l4.59-4.59a1 1 0 0 0 0-1.41L10.71 6.7a1 1 0 0 0-1.42.01Z" /></g></svg>
      </button>
      <div class="lang-menu" id="langMenu" role="listbox" aria-label="${t('webui.language')}" hidden>
        <button type="button" class="lang-opt" role="option" tabindex="-1" data-lang="zh-CN" aria-selected="${String(!isEn)}">
          <span>${t('webui.languageZh')}</span>
          <svg class="lang-check" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17Z" /></svg>
        </button>
        <button type="button" class="lang-opt" role="option" tabindex="-1" data-lang="en-US" aria-selected="${String(isEn)}">
          <span>${t('webui.languageEn')}</span>
          <svg class="lang-check" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17Z" /></svg>
        </button>
      </div>
    </div>
  </div>
</header>

<main>
  <section class="section">
    <h2 class="section-heading">${t('webui.mainSection')}</h2>
    <div class="field">
      <div class="field-head">
        <label for="apiKey">${t('webui.apiKey')}</label>
        <button class="text-danger" id="clearKey" type="button" hidden>${t('webui.clearKey')}</button>
      </div>
      <input id="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${t('webui.apiKeyPlaceholderMissing')}">
      <small id="keyHint"></small>
    </div>

    <label class="field">
      <span>${t('webui.baseUrl')}</span>
      <input id="baseUrl" type="text" spellcheck="false" placeholder="https://api.deepseek.com">
    </label>

    <label class="field">
      <span>${t('webui.model')}</span>
      <input id="model" type="text" spellcheck="false" placeholder="deepseek-flash">
    </label>

    <div class="field">
      <span>${t('webui.state')}</span>
      <input id="state" type="hidden" value="auto">
      <div class="btn-group" id="stateGroup" role="group" aria-label="${t('webui.state')}">
        <button type="button" class="group-btn" data-state="auto" aria-pressed="true">${t('webui.stateAuto')}</button>
        <button type="button" class="group-btn" data-state="on" aria-pressed="false">${t('webui.stateOn')}</button>
        <button type="button" class="group-btn" data-state="off" aria-pressed="false">${t('webui.stateOff')}</button>
      </div>
      <small>${t('webui.stateHint')}</small>
    </div>
  </section>

  <section class="section">
    <h2 class="section-heading">${t('webui.toolsSection')}</h2>
    <p class="note">${t('webui.toolsHint')}</p>
    <label class="field">
      <span>${t('webui.toolsBaseUrl')}</span>
      <input id="toolsBaseUrl" type="text" spellcheck="false" placeholder="${t('webui.toolsBaseUrlPlaceholder')}">
    </label>

    <div class="field">
      <div class="field-head">
        <label for="toolsApiKey">${t('webui.apiKey')}</label>
        <button class="text-danger" id="clearToolKey" type="button" hidden>${t('webui.clearKey')}</button>
      </div>
      <input id="toolsApiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${t('webui.apiKeyPlaceholderMissing')}">
      <small id="toolKeyHint">${t('webui.toolKeyHintInherit')}</small>
    </div>

    <div class="tool-actions">
      <button class="btn tonal" id="testTools" type="button">${t('webui.test')}</button>
      <small>${t('webui.toolsTestHint')}</small>
    </div>
    <p id="toolMsg" class="status-msg inline-msg" role="status" aria-live="polite" aria-atomic="true"></p>
  </section>

  <section class="section">
    <h2 class="section-heading">${t('webui.suggestSection')}</h2>
    <p class="note">${t('webui.suggestHint')}</p>
    <label class="field">
      <span>${t('webui.suggestBaseUrl')}</span>
      <input id="suggestBaseUrl" type="text" spellcheck="false" placeholder="${t('webui.suggestBaseUrlPlaceholder')}">
    </label>

    <label class="field">
      <span>${t('webui.suggestModel')}</span>
      <input id="suggestModel" type="text" spellcheck="false" placeholder="${t('webui.suggestModelPlaceholder')}">
    </label>

    <div class="field">
      <span>${t('webui.suggestApi')}</span>
      <input id="suggestApi" type="hidden" value="responses">
      <div class="btn-group" id="suggestApiGroup" role="group" aria-label="${t('webui.suggestApi')}">
        <button type="button" class="group-btn" data-api="responses" aria-pressed="true">${t('webui.suggestApiResponses')}</button>
        <button type="button" class="group-btn" data-api="chat-completions" aria-pressed="false">${t('webui.suggestApiChatCompletions')}</button>
      </div>
    </div>

    <div class="field">
      <div class="field-head">
        <label for="suggestApiKey">${t('webui.apiKey')}</label>
        <button class="text-danger" id="clearSuggestKey" type="button" hidden>${t('webui.clearKey')}</button>
      </div>
      <input id="suggestApiKey" type="password" autocomplete="off" spellcheck="false" placeholder="${t('webui.apiKeyPlaceholderMissing')}">
      <small id="suggestKeyHint">${t('webui.suggestKeyHintInherit')}</small>
    </div>

    <div class="tool-actions">
      <button class="btn tonal" id="testSuggest" type="button">${t('webui.test')}</button>
      <small>${t('webui.suggestTestHint')}</small>
    </div>
    <p id="suggestMsg" class="status-msg inline-msg" role="status" aria-live="polite" aria-atomic="true"></p>
  </section>

  <section class="section">
    <h2 class="section-heading">${t('webui.statusSection')}</h2>
    <div class="kv-list">
      <div class="kv-row">
        <span class="kv-label">${t('webui.metaFile')}</span>
        <span class="kv-val">
          <button type="button" class="path" id="file" title="${t('webui.openFile')}">
            <span id="fileText">…</span>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 19H5V5h6a1 1 0 1 0 0-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a1 1 0 1 0-2 0v6ZM14 4a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 1 1-2 0V6.41l-9.12 9.12a1 1 0 0 1-1.41-1.41L17.59 5H15a1 1 0 0 1-1-1Z" /></svg>
          </button>
        </span>
      </div>
      <div class="kv-row">
        <span class="kv-label">${t('webui.metaProvider')}</span>
        <span class="kv-val"><code id="hBase">…</code></span>
      </div>
      <div class="kv-row">
        <span class="kv-label">${t('webui.metaModel')}</span>
        <span class="kv-val"><code id="hModel">…</code></span>
      </div>
      <div class="kv-row">
        <span class="kv-label">${t('webui.metaKey')}</span>
        <span class="kv-val"><span class="kv-status" id="hKey">…</span></span>
      </div>
      <div class="kv-row">
        <span class="kv-label">${t('webui.metaState')}</span>
        <span class="kv-val"><span class="kv-status" id="hState">…</span></span>
      </div>
      <div class="kv-row">
        <span class="kv-label">${t('webui.metaTools')}</span>
        <span class="kv-val"><code id="hTools">…</code></span>
      </div>
      <div class="kv-row">
        <span class="kv-label">${t('webui.metaSuggest')}</span>
        <span class="kv-val"><code id="hSuggest">…</code></span>
      </div>
    </div>
  </section>
</main>

<footer class="footer">
  <div class="footer-inner">
    <p id="msg" class="status-msg" role="status" aria-live="polite" aria-atomic="true"></p>
    <div class="footer-actions">
      <button class="btn primary" id="save" type="button">${t('webui.save')}</button>
      <button class="btn tonal" id="test" type="button" title="${t('webui.testHint')}">${t('webui.test')}</button>
    </div>
  </div>
</footer>

<script>
const M = ${clientDict};
const $ = (id) => document.getElementById(id);
const msg = $('msg');

const currentLocale = ${JSON.stringify(locale)};
let baseline = null;
let skipUnloadGuard = false;

function isDirty() {
  if (!baseline) return false;
  return (
    $('baseUrl').value.trim() !== baseline.baseUrl ||
    $('model').value.trim() !== baseline.model ||
    $('state').value !== baseline.state ||
    $('apiKey').value.trim() !== '' ||
    $('toolsBaseUrl').value.trim() !== baseline.toolsBaseUrl ||
    $('toolsApiKey').value.trim() !== '' ||
    $('suggestBaseUrl').value.trim() !== baseline.suggestBaseUrl ||
    $('suggestModel').value.trim() !== baseline.suggestModel ||
    $('suggestApi').value !== baseline.suggestApi ||
    $('suggestApiKey').value.trim() !== ''
  );
}

window.addEventListener('beforeunload', (e) => {
  if (skipUnloadGuard || !isDirty()) return;
  e.preventDefault();
  e.returnValue = '';
});

const langWrap = $('langWrap');
const langBtn = $('lang');
const langMenu = $('langMenu');
const langOpts = Array.from(langMenu.querySelectorAll('.lang-opt'));

function setLangMenuOpen(open) {
  langMenu.hidden = !open;
  langBtn.setAttribute('aria-expanded', String(open));
}

function openLangMenu(targetOpt) {
  setLangMenuOpen(true);
  const target =
    targetOpt ||
    langOpts.find((o) => o.getAttribute('aria-selected') === 'true') ||
    langOpts[0];
  if (target) target.focus();
}

function closeLangMenu(restoreFocus = false) {
  // Move focus back to the trigger before hiding the menu so activeElement never drops to body.
  if (restoreFocus) langBtn.focus();
  setLangMenuOpen(false);
}

function selectLang(nextLocale) {
  closeLangMenu(true);
  if (!nextLocale || nextLocale === currentLocale) return;
  if (isDirty() && !confirm(m('webui.unsavedConfirm'))) {
    langBtn.focus();
    return;
  }
  skipUnloadGuard = true;
  const url = new URL(location.href);
  url.searchParams.set('lang', nextLocale);
  location.href = url.toString();
}

langBtn.onclick = () => {
  if (langMenu.hidden) openLangMenu();
  else closeLangMenu(true);
};

langBtn.onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    openLangMenu(e.key === 'ArrowUp' ? langOpts[langOpts.length - 1] : langOpts[0]);
  }
};

langOpts.forEach((opt, index) => {
  opt.onclick = () => selectLang(opt.dataset.lang);
  opt.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeLangMenu(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      langOpts[(index + 1) % langOpts.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      langOpts[(index - 1 + langOpts.length) % langOpts.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      langOpts[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      langOpts[langOpts.length - 1].focus();
    } else if (e.key === 'Tab') {
      // Restore focus to #lang before hiding the option so native Tab / Shift+Tab continues from #lang.
      closeLangMenu(true);
    }
  };
});

langWrap.addEventListener('focusout', (e) => {
  if (!langMenu.hidden && (!e.relatedTarget || !langWrap.contains(e.relatedTarget))) {
    closeLangMenu(false);
  }
});

document.addEventListener('pointerdown', (e) => {
  if (!langMenu.hidden && !langWrap.contains(e.target)) closeLangMenu(false);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !langMenu.hidden) {
    e.preventDefault();
    closeLangMenu(true);
  }
});

function syncStateGroup(val) {
  $('state').value = val;
  document.querySelectorAll('#stateGroup .group-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.state === val));
  });
}

document.querySelectorAll('#stateGroup .group-btn').forEach((btn) => {
  btn.onclick = () => syncStateGroup(btn.dataset.state);
});

function syncSuggestApiGroup(val) {
  $('suggestApi').value = val;
  document.querySelectorAll('#suggestApiGroup .group-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.api === val));
  });
}

document.querySelectorAll('#suggestApiGroup .group-btn').forEach((btn) => {
  btn.onclick = () => syncSuggestApiGroup(btn.dataset.api);
});

function m(key, vars) {
  const text = M[key] || key;
  if (!vars) return text;
  return text.replace(/\\{(\\w+)\\}/g, (whole, name) =>
    vars[name] === undefined || vars[name] === null ? whole : String(vars[name]));
}

function setMsg(text, kind) {
  msg.textContent = text || '';
  msg.className = kind ? 'status-msg ' + kind : 'status-msg';
}

function errorText(data, status) {
  if (data && data.code) {
    const key = 'error.' + data.code;
    if (M[key]) return m(key, data.params || {});
  }
  return (data && (data.message || data.error)) || ('HTTP ' + status);
}

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (cause) {
    throw new Error(m('webui.networkFailed', { message: cause && cause.message ? cause.message : String(cause) }));
  }
  const raw = await res.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (!res.ok) {
    const err = new Error(errorText(data, res.status));
    err.status = res.status;
    err.code = data && data.code;
    throw err;
  }
  return data;
}

function fill(view) {
  $('baseUrl').value = view.baseUrl || '';
  $('model').value = view.model || '';
  syncStateGroup(view.state || 'auto');
  $('fileText').textContent = view.settingsFile || '';
  $('apiKey').placeholder = view.hasKey
    ? m('webui.apiKeyPlaceholderSet', { masked: view.apiKeyMasked })
    : m('webui.apiKeyPlaceholderMissing');
  $('keyHint').textContent = view.hasKey ? m('webui.keyHintKeep') : '';
  $('clearKey').hidden = !view.hasKey;
  $('hKey').textContent = view.hasKey ? m('webui.keyConfigured') : m('webui.keyMissing');
  if (view.hasKey) delete $('hKey').dataset.tone;
  else $('hKey').dataset.tone = 'warn';
  $('toolsBaseUrl').value = view.toolsBaseUrl || '';
  $('toolsApiKey').placeholder = view.hasToolKey
    ? m('webui.apiKeyPlaceholderSet', { masked: view.toolApiKeyMasked })
    : m('webui.apiKeyPlaceholderMissing');
  $('toolKeyHint').textContent = view.hasToolKey ? m('webui.keyHintKeep') : m('webui.toolKeyHintInherit');
  $('clearToolKey').hidden = !view.hasToolKey;
  $('suggestBaseUrl').value = view.suggestBaseUrl || '';
  $('suggestModel').value = view.suggestModel || '';
  syncSuggestApiGroup(view.suggestApi || 'responses');
  $('suggestApiKey').placeholder = view.hasSuggestKey
    ? m('webui.apiKeyPlaceholderSet', { masked: view.suggestApiKeyMasked })
    : m('webui.apiKeyPlaceholderMissing');
  $('suggestKeyHint').textContent = view.hasSuggestKey ? m('webui.keyHintKeep') : m('webui.suggestKeyHintInherit');
  $('clearSuggestKey').hidden = !view.hasSuggestKey;
  baseline = {
    baseUrl: view.baseUrl || '',
    model: view.model || '',
    state: view.state || 'auto',
    toolsBaseUrl: view.toolsBaseUrl || '',
    suggestBaseUrl: view.suggestBaseUrl || '',
    suggestModel: view.suggestModel || '',
    suggestApi: view.suggestApi || 'responses',
  };
}

async function refreshHealth() {
  try {
    const h = await api('/health');
    $('hBase').textContent = h.baseUrl || '';
    $('hModel').textContent = h.model || '';
    $('hKey').textContent = h.hasKey ? m('webui.keyConfigured') : m('webui.keyMissing');
    if (h.hasKey) delete $('hKey').dataset.tone;
    else $('hKey').dataset.tone = 'warn';
    $('hState').textContent = h.statefulActive ? m('webui.stateful') : m('webui.stateless');
    // /health reports the resolved tools and suggestions providers (inheritance already applied)
    $('hTools').textContent = h.toolsBaseUrl || '';
    $('hSuggest').textContent = h.suggestBaseUrl
      ? (h.suggestModel ? h.suggestBaseUrl + ' / ' + h.suggestModel : h.suggestBaseUrl) + (h.suggestApi ? ' (' + h.suggestApi + ')' : '')
      : '';
  } catch (err) {
    const text = err.status === 401
      ? m('webui.healthTokenRequired')
      : m('webui.healthUnavailable');
    $('hBase').textContent = text;
    $('hModel').textContent = '';
    $('hState').textContent = '';
    $('hTools').textContent = '';
    $('hSuggest').textContent = '';
  }
}

async function load() {
  try {
    fill(await api('/api/settings'));
  } catch (err) {
    setMsg(m('webui.readFailed', { message: err.message }), 'err');
  }
  await refreshHealth();
}

$('save').onclick = async () => {
  $('save').disabled = true;
  setMsg(m('webui.saving'), '');
  try {
    const view = await api('/api/settings', {
      baseUrl: $('baseUrl').value,
      model: $('model').value,
      state: $('state').value,
      apiKey: $('apiKey').value,
      toolsBaseUrl: $('toolsBaseUrl').value,
      toolsApiKey: $('toolsApiKey').value,
      suggestBaseUrl: $('suggestBaseUrl').value,
      suggestModel: $('suggestModel').value,
      suggestApi: $('suggestApi').value,
      suggestApiKey: $('suggestApiKey').value,
    });
    $('apiKey').value = '';
    $('toolsApiKey').value = '';
    $('suggestApiKey').value = '';
    fill(view);
    await refreshHealth();
    setMsg(m('webui.saved'), 'ok');
  } catch (err) {
    setMsg(m('webui.saveFailed', { message: err.message }), 'err');
  } finally {
    $('save').disabled = false;
  }
};

$('test').onclick = async () => {
  $('test').disabled = true;
  setMsg(m('webui.testing'), '');
  try {
    const r = await api('/api/settings/test', {
      baseUrl: $('baseUrl').value,
      model: $('model').value,
      apiKey: $('apiKey').value,
    });
    if (r.ok) {
      setMsg(m('webui.testOk', { detail: r.detail }), 'ok');
    } else {
      const detail = r.code && M['error.' + r.code] ? m('error.' + r.code, r.params || {}) : r.detail;
      setMsg(m('webui.testFail', { detail }), 'err');
    }
  } catch (err) {
    setMsg(m('webui.testError', { message: err.message }), 'err');
  } finally {
    $('test').disabled = false;
  }
};

$('clearKey').onclick = async () => {
  if (!confirm(m('webui.clearConfirm'))) return;
  $('clearKey').disabled = true;
  try {
    const view = await api('/api/settings', { clearApiKey: true });
    $('apiKey').value = '';
    fill(view);
    await refreshHealth();
    setMsg(m('webui.cleared'), 'ok');
  } catch (err) {
    setMsg(m('webui.clearFailed', { message: err.message }), 'err');
  } finally {
    $('clearKey').disabled = false;
  }
};

const toolMsg = $('toolMsg');
function setToolMsg(text, kind) {
  toolMsg.textContent = text || '';
  toolMsg.className = kind ? 'status-msg inline-msg ' + kind : 'status-msg inline-msg';
}

$('testTools').onclick = async () => {
  $('testTools').disabled = true;
  setToolMsg(m('webui.testing'), '');
  try {
    const r = await api('/api/settings/test-tools', {
      toolsBaseUrl: $('toolsBaseUrl').value,
      toolsApiKey: $('toolsApiKey').value,
    });
    if (r.ok) {
      setToolMsg(m('webui.testOk', { detail: r.detail }), 'ok');
    } else {
      const detail = r.code && M['error.' + r.code] ? m('error.' + r.code, r.params || {}) : r.detail;
      setToolMsg(m('webui.testFail', { detail }), 'err');
    }
  } catch (err) {
    setToolMsg(m('webui.testError', { message: err.message }), 'err');
  } finally {
    $('testTools').disabled = false;
  }
};

$('clearToolKey').onclick = async () => {
  if (!confirm(m('webui.clearConfirm'))) return;
  $('clearToolKey').disabled = true;
  try {
    const view = await api('/api/settings', { clearToolsApiKey: true });
    $('toolsApiKey').value = '';
    fill(view);
    await refreshHealth();
    setToolMsg(m('webui.cleared'), 'ok');
  } catch (err) {
    setToolMsg(m('webui.clearFailed', { message: err.message }), 'err');
  } finally {
    $('clearToolKey').disabled = false;
  }
};

const suggestMsg = $('suggestMsg');
function setSuggestMsg(text, kind) {
  suggestMsg.textContent = text || '';
  suggestMsg.className = kind ? 'status-msg inline-msg ' + kind : 'status-msg inline-msg';
}

$('testSuggest').onclick = async () => {
  $('testSuggest').disabled = true;
  setSuggestMsg(m('webui.testing'), '');
  try {
    const r = await api('/api/settings/test-suggest', {
      suggestBaseUrl: $('suggestBaseUrl').value,
      suggestModel: $('suggestModel').value,
      suggestApi: $('suggestApi').value,
      suggestApiKey: $('suggestApiKey').value,
    });
    if (r.ok) {
      setSuggestMsg(m('webui.testOk', { detail: r.detail }), 'ok');
    } else {
      const detail = r.code && M['error.' + r.code] ? m('error.' + r.code, r.params || {}) : r.detail;
      setSuggestMsg(m('webui.testFail', { detail }), 'err');
    }
  } catch (err) {
    setSuggestMsg(m('webui.testError', { message: err.message }), 'err');
  } finally {
    $('testSuggest').disabled = false;
  }
};

$('clearSuggestKey').onclick = async () => {
  if (!confirm(m('webui.clearConfirm'))) return;
  $('clearSuggestKey').disabled = true;
  try {
    const view = await api('/api/settings', { clearSuggestApiKey: true });
    $('suggestApiKey').value = '';
    fill(view);
    await refreshHealth();
    setSuggestMsg(m('webui.cleared'), 'ok');
  } catch (err) {
    setSuggestMsg(m('webui.clearFailed', { message: err.message }), 'err');
  } finally {
    $('clearSuggestKey').disabled = false;
  }
};

// The path is a button rather than a link: Chromium blocks http -> file:// navigation, so the
// backend opens the file. Same-origin only, like every other /api/settings write.
$('file').onclick = async () => {
  $('file').disabled = true;
  try {
    await api('/api/settings/open', {});
  } catch (err) {
    setMsg(m('webui.openFailed', { message: err.message }), 'err');
  } finally {
    $('file').disabled = false;
  }
};

load();
</script>
</body>
</html>`;
}
