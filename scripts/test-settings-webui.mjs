// Regression for the settings page (GET /settings) and /api/settings*: externalized copy, error codes,
// draft tests, clearing the key, and same-origin access when a token is set.
// Uses a temporary HOME / DATA_DIR plus a fake upstream, never touching real config.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import zhCN from '../server/i18n/zh-CN.mjs';
import enXA from '../server/i18n/en-XA.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const temp = mkdtempSync(join(tmpdir(), 'pageask-webui-'));
const dataDir = join(temp, 'data');
const home = join(temp, 'home');
const KEY = 'sk-test-1234567890';
let failures = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL ${name}: ${err?.message ?? err}`);
  }
}

async function freePort() {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function waitFor(fn, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if (await fn()) return true;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
}

// Fake upstream: accepts only the correct Bearer, proving "test connection" really uses the form key
const upstream = http.createServer((req, res) => {
  if (req.url !== '/v1/models') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
    return;
  }
  if (req.headers.authorization !== `Bearer ${KEY}`) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'bad key' } }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ data: [{ id: 'fake-model' }] }));
});

const upstreamPort = await freePort();
await new Promise((resolve) => upstream.listen(upstreamPort, '127.0.0.1', resolve));
const upstreamBase = `http://127.0.0.1:${upstreamPort}`;

const port = await freePort();
// No environment variables: the isolated home's settings.json is the only config the child sees.
mkdirSync(join(home, '.config', 'righthandman'), { recursive: true });
writeFileSync(
  join(home, '.config', 'righthandman', 'settings.json'),
  JSON.stringify({
    baseUrl: upstreamBase,
    model: 'fake-model',
    apiKey: KEY,
    state: 'auto',
    port,
    token: 'secret',
    dataDir,
  }),
);
const child = spawn(process.execPath, ['server/index.mjs'], {
  cwd: root,
  env: { ...process.env, HOME: home, USERPROFILE: home },
  // Piped stdio hits EPERM under the sandbox, and we never read the child's output anyway
  stdio: 'ignore',
});

const sameOrigin = `http://127.0.0.1:${port}`;

async function request(path, init = {}) {
  const res = await fetch(`${sameOrigin}${path}`, init);
  const raw = await res.text();
  let body = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    /* HTML or plain text */
  }
  return { status: res.status, body, raw };
}

function postJson(path, body, headers = {}) {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

// Parse the rendered /settings HTML and execute its real inline <script> inside a minimal DOM
// harness that models browser focus drop on hidden ancestors, focusout, and sequential Tab order.
async function mountSettingsScript(html, { url = `${sameOrigin}/settings`, confirmResult = true } = {}) {
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, 'settings page should include an inline <script>');

  const optTags = [...html.matchAll(/<button\b([^>]*\bclass="lang-opt"[^>]*)>/g)].map((m) => m[1]);
  assert.equal(optTags.length, 2, 'settings page should render 2 language options');

  function attrOf(tagAttrs, name) {
    const m = tagAttrs.match(new RegExp(`\\b${name}="([^"]*)"`));
    return m ? m[1] : null;
  }

  let focusDropsToBody = 0;
  let activeElement = null;
  const docListeners = new Map();
  const winListeners = new Map();

  function addListener(map, type, fn) {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(fn);
  }

  function makeEvent(type, props = {}) {
    return {
      type,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...props,
    };
  }

  function makeEl(id, { tag = 'div', hidden = false, tabIndex = null, attrs = {}, dataset = {} } = {}) {
    let isHidden = hidden;
    const listeners = new Map();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      parentNode: null,
      children: [],
      attrs: { ...attrs },
      dataset: { ...dataset },
      value: '',
      textContent: '',
      placeholder: '',
      className: '',
      disabled: false,
      tabIndex,
      onclick: null,
      onkeydown: null,
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      get hidden() {
        return isHidden;
      },
      set hidden(val) {
        const next = Boolean(val);
        if (next === isHidden) return;
        isHidden = next;
        // Mirror Chromium: hiding an ancestor of the focused element immediately drops focus to body.
        if (isHidden && activeElement && this.contains(activeElement)) {
          activeElement = body;
          focusDropsToBody += 1;
        }
      },
      getAttribute(name) {
        return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null;
      },
      setAttribute(name, val) {
        this.attrs[name] = String(val);
      },
      addEventListener(type, fn) {
        addListener(listeners, type, fn);
      },
      dispatch(type, props = {}, { bubbles = true } = {}) {
        const ev = makeEvent(type, { target: this, ...props });
        let cur = this;
        while (cur) {
          if (type === 'keydown' && typeof cur.onkeydown === 'function') cur.onkeydown(ev);
          if (type === 'click' && typeof cur.onclick === 'function') cur.onclick(ev);
          for (const fn of cur._listeners.get(type) ?? []) fn(ev);
          cur = bubbles ? cur.parentNode : null;
        }
        if (bubbles) {
          for (const fn of docListeners.get(type) ?? []) fn(ev);
        }
        return ev;
      },
      focus() {
        if (isNodeHidden(this)) return;
        const prev = activeElement;
        if (prev === this) return;
        activeElement = this;
        if (prev && prev !== body) {
          prev.dispatch('focusout', { relatedTarget: this });
        }
      },
      click() {
        return this.dispatch('click');
      },
      querySelectorAll(selector) {
        if (selector === '.lang-opt') return langOpts;
        return [];
      },
      _listeners: listeners,
    };
    return el;
  }

  function isNodeHidden(node) {
    let cur = node;
    while (cur) {
      if (cur.hidden) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  const body = makeEl('body', { tag: 'body' });
  activeElement = body;

  const langWrap = body.appendChild(makeEl('langWrap'));
  const langBtn = langWrap.appendChild(
    makeEl('lang', {
      tag: 'button',
      tabIndex: 0,
      attrs: { 'aria-expanded': 'false', 'aria-haspopup': 'listbox', 'aria-controls': 'langMenu' },
    }),
  );
  const langMenu = langWrap.appendChild(makeEl('langMenu', { hidden: true }));
  const langOpts = optTags.map((tagAttrs, i) => {
    const rawTabIndex = attrOf(tagAttrs, 'tabindex');
    return langMenu.appendChild(
      makeEl(`langOpt${i}`, {
        tag: 'button',
        tabIndex: rawTabIndex === null ? 0 : Number(rawTabIndex),
        attrs: {
          role: attrOf(tagAttrs, 'role') ?? '',
          'aria-selected': attrOf(tagAttrs, 'aria-selected') ?? 'false',
          ...(rawTabIndex === null ? {} : { tabindex: rawTabIndex }),
        },
        dataset: { lang: attrOf(tagAttrs, 'data-lang') ?? '' },
      }),
    );
  });

  const apiKey = body.appendChild(makeEl('apiKey', { tag: 'input', tabIndex: 0 }));
  const saveBtn = body.appendChild(makeEl('save', { tag: 'button', tabIndex: 0 }));
  const testBtn = body.appendChild(makeEl('test', { tag: 'button', tabIndex: 0 }));
  const outsideEl = body.appendChild(makeEl('outside'));

  const byId = new Map([
    ['langWrap', langWrap],
    ['lang', langBtn],
    ['langMenu', langMenu],
    ['apiKey', apiKey],
    ['save', saveBtn],
    ['test', testBtn],
    ['outside', outsideEl],
  ]);

  function getEl(id) {
    if (!byId.has(id)) byId.set(id, body.appendChild(makeEl(id)));
    return byId.get(id);
  }

  const documentObj = {
    body,
    get activeElement() {
      return activeElement;
    },
    getElementById: getEl,
    querySelectorAll(selector) {
      if (selector === '.lang-opt') return langOpts;
      return [];
    },
    addEventListener(type, fn) {
      addListener(docListeners, type, fn);
    },
  };

  const locationObj = { href: url };
  const confirmCalls = [];
  let nextConfirm = confirmResult;
  let blurOnConfirm = false;

  const sandbox = {
    URL,
    document: documentObj,
    location: locationObj,
    window: {
      addEventListener(type, fn) {
        addListener(winListeners, type, fn);
      },
    },
    confirm(message) {
      confirmCalls.push(message);
      if (blurOnConfirm) activeElement = body;
      return nextConfirm;
    },
    async fetch(path) {
      const payload =
        path === '/api/settings'
          ? {
              baseUrl: upstreamBase,
              model: 'fake-model',
              state: 'auto',
              hasKey: true,
              apiKeyMasked: 'sk-t...7890',
              toolsBaseUrl: '',
              hasToolKey: false,
              suggestBaseUrl: '',
              suggestModel: '',
              suggestApi: 'responses',
              hasSuggestKey: false,
              settingsFile: 'settings.json',
            }
          : {
              baseUrl: upstreamBase,
              model: 'fake-model',
              hasKey: true,
              statefulActive: false,
              toolsBaseUrl: upstreamBase,
              suggestBaseUrl: upstreamBase,
              suggestModel: 'fake-model',
              suggestApi: 'responses',
            };
      return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
    },
  };

  vm.runInNewContext(scriptMatch[1], sandbox);
  // Let initial load() microtasks settle so `baseline` is initialized.
  await new Promise((r) => setImmediate(r));

  function tabbableOrder() {
    return [langBtn, ...langOpts, apiKey, saveBtn, testBtn].filter(
      (el) => !isNodeHidden(el) && typeof el.tabIndex === 'number' && el.tabIndex >= 0,
    );
  }

  function pressTab(shiftKey = false) {
    const start = activeElement ?? body;
    const ev = start.dispatch('keydown', { key: 'Tab', shiftKey });
    if (ev.defaultPrevented) return ev;

    const order = tabbableOrder();
    const cur = activeElement;
    if (!cur || cur === body) {
      // Browser Tab from document.body restarts at the first (or wraps to last on Shift+Tab) tab stop.
      const fallback = shiftKey ? order[order.length - 1] : order[0];
      if (fallback) fallback.focus();
      return ev;
    }
    const idx = order.indexOf(cur);
    const nextIdx = shiftKey ? idx - 1 : idx + 1;
    if (nextIdx >= 0 && nextIdx < order.length) {
      order[nextIdx].focus();
    } else {
      // Focus left the page to browser chrome.
      activeElement = body;
      cur.dispatch('focusout', { relatedTarget: null });
    }
    return ev;
  }

  function dispatchDoc(type, props = {}) {
    const ev = makeEvent(type, props);
    for (const fn of docListeners.get(type) ?? []) fn(ev);
    return ev;
  }

  function dispatchBeforeUnload() {
    const ev = makeEvent('beforeunload', { returnValue: undefined });
    for (const fn of winListeners.get('beforeunload') ?? []) fn(ev);
    return ev;
  }

  return {
    body,
    langWrap,
    langBtn,
    langMenu,
    langOpts,
    apiKey,
    saveBtn,
    testBtn,
    outsideEl,
    getEl,
    locationObj,
    confirmCalls,
    setConfirm(result, { blur = false } = {}) {
      nextConfirm = result;
      blurOnConfirm = blur;
    },
    get activeElement() {
      return activeElement;
    },
    get focusDropsToBody() {
      return focusDropsToBody;
    },
    resetFocusDrops() {
      focusDropsToBody = 0;
    },
    pressTab,
    dispatchDoc,
    dispatchBeforeUnload,
  };
}

try {
  const up = await waitFor(async () => (await fetch(`${sameOrigin}/health/live`)).ok);
  check('backend started', () => assert.ok(up));

  // 1. The page renders from an external dictionary; Accept-Language picks the locale,
  //    and a non-matching language falls back to zh-CN
  const enPage = await request('/settings', { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
  check('en-US settings page returns 200', () => assert.equal(enPage.status, 200));
  check('Accept-Language selects en-US', () => assert.match(enPage.raw, /<html lang="en-US">/));
  check('the English title comes from the dictionary', () => assert.ok(enPage.raw.includes('RightHandMan Settings')));
  check('the English page has no empty placeholders', () => assert.ok(!enPage.raw.includes('>undefined<') && !enPage.raw.includes('>null<')));
  check('the English client receives the whole dictionary', () => assert.ok(enPage.raw.includes('"webui.saved"') && enPage.raw.includes('"Saved"')));

  const page = await request('/settings');
  check('settings page returns 200', () => assert.equal(page.status, 200));
  check('html lang defaults to zh-CN', () => assert.match(page.raw, /<html lang="zh-CN">/));
  check('title comes from the dictionary', () => assert.ok(page.raw.includes('RightHandMan 配置')));
  check('the page has no empty placeholders', () => assert.ok(!page.raw.includes('>undefined<') && !page.raw.includes('>null<')));
  check('client receives the whole dictionary', () => assert.ok(page.raw.includes('"webui.saved"')));
  check('client receives the unsaved-leave prompt copy', () => assert.ok(page.raw.includes('"webui.unsavedConfirm"')));
  check('settings page installs a beforeunload guard', () => assert.ok(page.raw.includes("addEventListener('beforeunload'")));
  check('client receives the error-code strings', () => assert.ok(page.raw.includes('"error.settings.invalid_state"')));

  // 1a. ?lang= wins over Accept-Language; an unsupported language falls back to the default
  const forcedEn = await request('/settings?lang=en-US', { headers: { 'Accept-Language': 'zh-CN' } });
  check('?lang=en-US overrides Accept-Language', () => assert.match(forcedEn.raw, /<html lang="en-US">/));
  const unsupported = await request('/settings?lang=fr-FR');
  check('an unsupported language falls back to zh-CN', () => assert.match(unsupported.raw, /<html lang="zh-CN">/));

  // 1b. Pseudo-localization: ?lang=en-XA reuses the same dictionary, its text is markedly longer,
  //     so layout problems are visible by eye or in a screenshot
  const pseudo = await request('/settings?lang=en-XA');
  check('en-XA settings page returns 200', () => assert.equal(pseudo.status, 200));
  check('en-XA html lang', () => assert.match(pseudo.raw, /<html lang="en-XA">/));
  check('en-XA uses pseudo copy', () => assert.ok(pseudo.raw.includes('[!!') && pseudo.raw.includes('RightHandMan')));
  check('en-XA lengthens every key', () => {
    // Whole-page length can pass while one long dictionary value stayed untranslated.
    for (const [key, value] of Object.entries(zhCN)) {
      assert.ok(Object.hasOwn(enXA, key), `en-XA is missing ${key}`);
      assert.ok(enXA[key].length > value.length, `${key} is not pseudo-localized`);
    }
  });

  // 1c. The config path is a button that asks the backend to open the file (a file:// link cannot
  //     work from an http page). Opening it is a settings write: same origin or the token, like save.
  check('the settings page has a clickable config path', () => assert.ok(page.raw.includes('id="file"')));

  // 1d. Language menu keyboard and focus management regressions
  check('language options are non-tabbable listbox options', () => {
    const optTags = [...page.raw.matchAll(/<button\b([^>]*\bclass="lang-opt"[^>]*)>/g)].map((m) => m[1]);
    assert.equal(optTags.length, 2);
    for (const tag of optTags) {
      assert.match(tag, /\brole="option"/);
      assert.match(tag, /\btabindex="-1"/);
    }
  });

  const ui = await mountSettingsScript(page.raw);
  check('clicking #lang opens the menu and focuses the selected option', () => {
    ui.langBtn.focus();
    ui.langBtn.click();
    assert.equal(ui.langMenu.hidden, false);
    assert.equal(ui.langBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(ui.activeElement, ui.langOpts[0]);
  });

  check('Escape inside the menu closes it and restores focus to #lang without dropping to body', () => {
    ui.resetFocusDrops();
    const ev = ui.langOpts[0].dispatch('keydown', { key: 'Escape' });
    assert.equal(ev.defaultPrevented, true);
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.langBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(ui.activeElement, ui.langBtn);
    assert.equal(ui.focusDropsToBody, 0);
  });

  check('ArrowDown/ArrowUp/Home/End navigate options cleanly', () => {
    const openUp = ui.langBtn.dispatch('keydown', { key: 'ArrowUp' });
    assert.equal(openUp.defaultPrevented, true);
    assert.equal(ui.langMenu.hidden, false);
    assert.equal(ui.activeElement, ui.langOpts[1]);

    const wrapDown = ui.langOpts[1].dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(wrapDown.defaultPrevented, true);
    assert.equal(ui.activeElement, ui.langOpts[0]);

    const endKey = ui.langOpts[0].dispatch('keydown', { key: 'End' });
    assert.equal(endKey.defaultPrevented, true);
    assert.equal(ui.activeElement, ui.langOpts[1]);

    const homeKey = ui.langOpts[1].dispatch('keydown', { key: 'Home' });
    assert.equal(homeKey.defaultPrevented, true);
    assert.equal(ui.activeElement, ui.langOpts[0]);
  });

  check('selecting the already-active language restores focus to #lang without reloading', () => {
    ui.resetFocusDrops();
    const beforeHref = ui.locationObj.href;
    ui.langOpts[0].click();
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.locationObj.href, beforeHref);
    assert.equal(ui.activeElement, ui.langBtn);
    assert.equal(ui.focusDropsToBody, 0);
  });

  check('Tab from an open option closes the menu and advances focus to the next control', () => {
    ui.langBtn.click();
    assert.equal(ui.activeElement, ui.langOpts[0]);
    ui.resetFocusDrops();
    const ev = ui.pressTab(false);
    assert.equal(ev.defaultPrevented, false);
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.langBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(ui.focusDropsToBody, 0);
    assert.equal(ui.activeElement, ui.apiKey);
  });

  check('Shift+Tab from an open option moves backward from #lang instead of wrapping from body', () => {
    ui.langBtn.focus();
    ui.langBtn.dispatch('keydown', { key: 'ArrowUp' });
    assert.equal(ui.activeElement, ui.langOpts[1]);
    ui.resetFocusDrops();
    const ev = ui.pressTab(true);
    assert.equal(ev.defaultPrevented, false);
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.focusDropsToBody, 0);
    // #lang is the first tab stop on the page, so Shift+Tab leaves the page rather than wrapping to #test
    assert.notEqual(ui.activeElement, ui.testBtn);
    assert.notEqual(ui.activeElement, ui.langOpts[0]);
  });

  check('Tab from #lang while open skips -1 options and closes the menu on focusout', () => {
    ui.langBtn.focus();
    ui.langBtn.click();
    ui.langBtn.focus();
    assert.equal(ui.langMenu.hidden, false);
    ui.pressTab(false);
    assert.equal(ui.activeElement, ui.apiKey);
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.langBtn.getAttribute('aria-expanded'), 'false');
  });

  check('focus leaving #langWrap programmatically closes the menu without stealing focus', () => {
    ui.langBtn.focus();
    ui.langBtn.click();
    assert.equal(ui.langMenu.hidden, false);
    ui.apiKey.focus();
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.activeElement, ui.apiKey);
  });

  check('clicking #lang while open closes cleanly without reopening', () => {
    ui.langBtn.focus();
    ui.langBtn.click();
    assert.equal(ui.langMenu.hidden, false);
    ui.dispatchDoc('pointerdown', { target: ui.langBtn });
    ui.langBtn.focus();
    assert.equal(ui.langMenu.hidden, false);
    ui.langBtn.click();
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.activeElement, ui.langBtn);
  });

  check('outside pointerdown closes the menu without stealing focus back to #lang', () => {
    ui.langBtn.focus();
    ui.langBtn.click();
    ui.dispatchDoc('pointerdown', { target: ui.outsideEl });
    assert.equal(ui.langMenu.hidden, true);
    assert.notEqual(ui.activeElement, ui.langBtn);
  });

  check('document-level Escape while open prevents default and restores focus to #lang', () => {
    ui.langBtn.focus();
    ui.langBtn.click();
    ui.langBtn.focus();
    const ev = ui.dispatchDoc('keydown', { key: 'Escape' });
    assert.equal(ev.defaultPrevented, true);
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.activeElement, ui.langBtn);
  });

  check('cancelling unsaved-changes confirm keeps the page and restores focus to #lang', () => {
    ui.getEl('model').value = 'edited-model';
    ui.langBtn.focus();
    ui.langBtn.click();
    ui.setConfirm(false, { blur: true });
    const beforeHref = ui.locationObj.href;
    ui.langOpts[1].click();
    assert.equal(ui.confirmCalls.length, 1);
    assert.equal(ui.locationObj.href, beforeHref);
    assert.equal(ui.langMenu.hidden, true);
    assert.equal(ui.activeElement, ui.langBtn);
    assert.equal(ui.dispatchBeforeUnload().defaultPrevented, true);
  });

  check('confirming unsaved-changes navigates to the new locale and lifts beforeunload', () => {
    ui.langBtn.focus();
    ui.langBtn.click();
    ui.setConfirm(true);
    ui.langOpts[1].click();
    assert.equal(ui.confirmCalls.length, 2);
    assert.equal(ui.locationObj.href, `${sameOrigin}/settings?lang=en-US`);
    assert.equal(ui.dispatchBeforeUnload().defaultPrevented, false);
  });

  const enUi = await mountSettingsScript(enPage.raw, { url: `${sameOrigin}/settings?lang=en-US` });
  check('en-US page focuses the English option when opening the language menu', () => {
    enUi.langBtn.focus();
    enUi.langBtn.click();
    assert.equal(enUi.activeElement, enUi.langOpts[1]);
  });

  const getOpen = await request('/api/settings/open', {
    headers: { Origin: sameOrigin, Authorization: 'Bearer secret' },
  });
  check('GET on open-config returns 404', () => assert.equal(getOpen.status, 404));

  const anonOpen = await postJson('/api/settings/open', {});
  check('opening the config file without Origin returns 403', () => assert.equal(anonOpen.status, 403));
  check('the open-config error code', () => assert.equal(anonOpen.body?.code, 'auth.forbidden'));

  // 2. Error codes: invalid state / invalid baseUrl
  const badState = await postJson('/api/settings', { state: 'maybe' }, { Origin: sameOrigin });
  check('an invalid state returns 400', () => assert.equal(badState.status, 400));
  check('the invalid-state error code', () => assert.equal(badState.body?.code, 'settings.invalid_state'));
  check('the invalid-state copy lists the allowed values', () => assert.match(badState.body?.error ?? '', /auto \/ on \/ off/));

  const badUrl = await postJson('/api/settings', { baseUrl: 'ftp://example.com' }, { Origin: sameOrigin });
  check('an invalid baseUrl returns 400', () => assert.equal(badUrl.status, 400));
  check('the invalid-baseUrl error code', () => assert.equal(badUrl.body?.code, 'settings.invalid_base_url'));

  // 3. Save, masking, draft test, clear
  const saved = await postJson(
    '/api/settings',
    { baseUrl: upstreamBase, model: 'fake-model', state: 'off', apiKey: KEY },
    { Origin: sameOrigin },
  );
  check('save succeeds', () => assert.equal(saved.status, 200));
  check('hasKey after saving', () => assert.equal(saved.body?.hasKey, true));
  check('the key never comes back in plaintext', () => assert.ok(!JSON.stringify(saved.body).includes(KEY)));
  check('the state is saved', () => assert.equal(saved.body?.state, 'off'));

  const draftTest = await postJson(
    '/api/settings/test',
    { baseUrl: upstreamBase, model: 'fake-model' },
    { Origin: sameOrigin },
  );
  check('the connection test uses the stored key', () => assert.equal(draftTest.body?.ok, true));
  check('the connection test returns a status', () => assert.equal(draftTest.body?.status, 200));

  const changedUrlNoKey = await postJson(
    '/api/settings/test',
    { baseUrl: 'http://127.0.0.1:9' },
    { Origin: sameOrigin },
  );
  check('changing the base URL needs no key re-entry', () => assert.equal(changedUrlNoKey.status, 200));
  check('an unreachable address fails the test', () => assert.equal(changedUrlNoKey.body?.code, 'settings.test_failed'));

  const wrongKey = await postJson(
    '/api/settings/test',
    { baseUrl: upstreamBase, apiKey: 'sk-wrong-key-000' },
    { Origin: sameOrigin },
  );
  check('the connection test uses the key from the form', () => assert.equal(wrongKey.body?.ok, false));
  check('the wrong key yields the upstream status', () => assert.equal(wrongKey.body?.status, 401));

  const cleared = await postJson('/api/settings', { clearApiKey: true }, { Origin: sameOrigin });
  check('clearing the key succeeds', () => assert.equal(cleared.status, 200));
  check('hasKey=false after clearing', () => assert.equal(cleared.body?.hasKey, false));

  const noKeyTest = await postJson('/api/settings/test', {}, { Origin: sameOrigin });
  check('a missing key yields an error code', () => assert.equal(noKeyTest.body?.code, 'settings.missing_api_key'));

  // 4. With a token set: /api/settings still needs same origin or the token; /health reads same-origin
  const anonSettings = await request('/api/settings');
  check('reading settings without Origin returns 403', () => assert.equal(anonSettings.status, 403));

  const anonHealth = await request('/health');
  check('reading /health without Origin returns 401', () => assert.equal(anonHealth.status, 401));

  const sameHealth = await request('/health', { headers: { Origin: sameOrigin } });
  check('same-origin /health returns 200', () => assert.equal(sameHealth.status, 200));
  check('/health returns the model', () => assert.ok(sameHealth.body?.model));

  const tokenHealth = await request('/health', { headers: { Authorization: 'Bearer secret' } });
  check('/health with the token returns 200', () => assert.equal(tokenHealth.status, 200));
} finally {
  child.kill();
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    const timer = setTimeout(resolve, 3000);
    timer.unref();
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  upstream.closeAllConnections?.();
  await new Promise((resolve) => upstream.close(resolve));
  for (let i = 0; i < 5; i += 1) {
    try {
      rmSync(temp, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

if (failures > 0) {
  console.error(`${failures} failure(s)`);
  process.exitCode = 1;
} else {
  console.log('all good');
}
