import { useEffect, useState } from 'react';
import { IconCheck, IconOpenInNew } from '@/components/icons';
import { checkHealth } from '@/lib/chat';
import { t, type LocalePreference } from '@/lib/i18n';
import {
  DEFAULT_SETTINGS,
  saveSettings,
  validPasteWords,
  type FontSize,
  type MathClickAction,
  type SearchEngine,
  type Settings,
  type ThemePreference,
} from '@/lib/settings';

interface Props {
  value: Settings;
  onDone: (next: Settings) => void;
  /** Notify the host shell whether the draft differs from saved settings */
  onDirtyChange?: (dirty: boolean) => void;
  /** Probe results and validation errors go through the app-level toast instead of inline text */
  showToast: (message: string) => void;
}

/** Accept http(s) URLs only; null on parse failure, so page content is never posted to a bogus address */
function parseBackendUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return null;
    // Must match the backend's own baseUrl validation: no credentials, query or hash.
    if (url.username || url.password || url.search || url.hash) return null;
    // `localhost.` / `127.0.0.1.` are valid forms; strip the trailing dot before the loopback check
    url.hostname = url.hostname.replace(/\.+$/, '');
    return url;
  } catch {
    return null;
  }
}

/** Trust the local backend by default; any other host needs a second confirmation from the user */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const THEME_OPTIONS: Array<{ value: ThemePreference; labelKey: 'settings.themeAuto' | 'settings.themeLight' | 'settings.themeDark' }> = [
  { value: 'auto', labelKey: 'settings.themeAuto' },
  { value: 'light', labelKey: 'settings.themeLight' },
  { value: 'dark', labelKey: 'settings.themeDark' },
];

const FONT_SIZE_OPTIONS: Array<{ value: FontSize; labelKey: 'settings.fontSizeSmall' | 'settings.fontSizeNormal' | 'settings.fontSizeLarge' | 'settings.fontSizeXLarge' }> = [
  { value: 'small', labelKey: 'settings.fontSizeSmall' },
  { value: 'normal', labelKey: 'settings.fontSizeNormal' },
  { value: 'large', labelKey: 'settings.fontSizeLarge' },
  { value: 'xlarge', labelKey: 'settings.fontSizeXLarge' },
];

const LOCALE_OPTIONS: Array<{ value: LocalePreference; labelKey: 'settings.languageAuto' | 'settings.languageZh' | 'settings.languageEn' }> = [
  { value: 'auto', labelKey: 'settings.languageAuto' },
  { value: 'zh-CN', labelKey: 'settings.languageZh' },
  { value: 'en-US', labelKey: 'settings.languageEn' },
];

const MATH_CLICK_OPTIONS: Array<{ value: MathClickAction; labelKey: 'settings.mathClickPopup' | 'settings.mathClickDirect' }> = [
  { value: 'popup', labelKey: 'settings.mathClickPopup' },
  { value: 'direct', labelKey: 'settings.mathClickDirect' },
];

const SEARCH_ENGINE_OPTIONS: Array<{
  value: SearchEngine;
  labelKey:
    | 'settings.searchEngineGoogle'
    | 'settings.searchEngineBing'
    | 'settings.searchEngineDuckDuckGo'
    | 'settings.searchEngineBaidu';
}> = [
  { value: 'google', labelKey: 'settings.searchEngineGoogle' },
  { value: 'bing', labelKey: 'settings.searchEngineBing' },
  { value: 'duckduckgo', labelKey: 'settings.searchEngineDuckDuckGo' },
  { value: 'baidu', labelKey: 'settings.searchEngineBaidu' },
];

function M3SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="m3-switch-row">
      <span className="m3-switch-copy">
        <span className="m3-switch-label">{label}</span>
        <small className="m3-switch-hint">{hint}</small>
      </span>
      <span className="m3-switch">
        <input
          type="checkbox"
          role="switch"
          className="m3-switch-input"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="m3-switch-track" aria-hidden="true">
          <span className="m3-switch-thumb">{checked && <IconCheck />}</span>
        </span>
      </span>
    </label>
  );
}

export function SettingsPanel({ value, onDone, onDirtyChange, showToast }: Props) {
  const [draft, setDraft] = useState<Settings>(value);
  const [pasteWordsText, setPasteWordsText] = useState(String(value.pasteAsFileWords));
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);

  const patch = (p: Partial<Settings>) => setDraft((d) => ({ ...d, ...p }));

  const pasteWords = /^\d+$/.test(pasteWordsText.trim()) ? Number(pasteWordsText.trim()) : NaN;
  const pasteWordsOk = validPasteWords(pasteWords);

  const isDirty =
    draft.backendUrl.trim() !== value.backendUrl.trim() ||
    draft.verbose !== value.verbose ||
    draft.token.trim() !== value.token.trim() ||
    draft.locale !== value.locale ||
    draft.theme !== value.theme ||
    draft.fontSize !== value.fontSize ||
    draft.pasteAsFile !== value.pasteAsFile ||
    (draft.pasteAsFile && pasteWordsText.trim() !== String(value.pasteAsFileWords)) ||
    draft.mathClickAction !== value.mathClickAction ||
    draft.renderUserMarkdown !== value.renderUserMarkdown ||
    draft.codeWrap !== value.codeWrap ||
    draft.suggestQueries !== value.suggestQueries ||
    draft.searchEngine !== value.searchEngine;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const normalized = (): Settings => {
    const raw = draft.backendUrl.trim() || DEFAULT_SETTINGS.backendUrl;
    const parsed = parseBackendUrl(raw);
    return {
      // Persist the canonical form, so `localhost.` cannot be saved and then fail the exact-origin CORS check.
      backendUrl: parsed ? parsed.href.replace(/\/+$/, '') : raw,
      verbose: draft.verbose,
      token: draft.token.trim(),
      locale: draft.locale,
      theme: draft.theme,
      fontSize: draft.fontSize,
      pasteAsFile: draft.pasteAsFile,
      pasteAsFileWords: pasteWordsOk ? pasteWords : value.pasteAsFileWords,
      mathClickAction: draft.mathClickAction,
      renderUserMarkdown: draft.renderUserMarkdown,
      codeWrap: draft.codeWrap,
      suggestQueries: draft.suggestQueries,
      searchEngine: draft.searchEngine,
    };
  };

  /** Validate the draft URL; on failure it raises a toast itself, so callers only need to return */
  const validated = (): URL | null => {
    const parsed = parseBackendUrl(normalized().backendUrl);
    if (!parsed) showToast(t('settings.invalidUrl'));
    return parsed;
  };

  const parsedDraft = parseBackendUrl(normalized().backendUrl);
  const remoteHost = parsedDraft && !LOOPBACK_HOSTS.has(parsedDraft.hostname) ? parsedDraft.host : null;

  const handleSave = async () => {
    const parsed = validated();
    if (!parsed) return;
    if (draft.pasteAsFile && !pasteWordsOk) {
      showToast(t('settings.pasteAsFileWordsInvalid'));
      return;
    }
    if (!LOOPBACK_HOSTS.has(parsed.hostname) && !window.confirm(t('settings.remoteConfirm', { host: parsed.host }))) {
      return;
    }
    setSaving(true);
    const next = normalized();
    try {
      await saveSettings(next);
      onDirtyChange?.(false);
      onDone(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    const parsed = validated();
    if (!parsed) return;
    // The connection test sends the current token to that address: confirm first for non-local hosts
    if (!LOOPBACK_HOSTS.has(parsed.hostname) && !window.confirm(t('settings.remoteConfirm', { host: parsed.host }))) {
      return;
    }
    setProbing(true);
    try {
      const info = await checkHealth(normalized());
      showToast(t('settings.probeOk', { model: info.model }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  return (
    <section className="settings-view">
      {/* The fields scroll; the action row below is pinned, so Save never scrolls out of reach */}
      <div className="settings-body">
        <div className="settings-section">
          <h2 className="settings-heading">{t('settings.section.appearance')}</h2>

          <div className="field">
            <span>{t('settings.theme')}</span>
            <div className="m3-btn-group" role="group" aria-label={t('settings.theme')}>
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="m3-group-btn"
                  aria-pressed={draft.theme === opt.value}
                  onClick={() => patch({ theme: opt.value })}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span>{t('settings.fontSize')}</span>
            <div className="m3-btn-group" role="group" aria-label={t('settings.fontSize')}>
              {FONT_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="m3-group-btn"
                  aria-pressed={draft.fontSize === opt.value}
                  onClick={() => patch({ fontSize: opt.value })}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span>{t('settings.language')}</span>
            <div className="m3-btn-group" role="group" aria-label={t('settings.language')}>
              {LOCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="m3-group-btn"
                  aria-pressed={draft.locale === opt.value}
                  onClick={() => patch({ locale: opt.value })}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <M3SwitchRow
            label={t('settings.verbose')}
            hint={t('settings.verboseHint')}
            checked={draft.verbose}
            onChange={(checked) => patch({ verbose: checked })}
          />

          <M3SwitchRow
            label={t('settings.renderUserMarkdown')}
            hint={t('settings.renderUserMarkdownHint')}
            checked={draft.renderUserMarkdown}
            onChange={(checked) => patch({ renderUserMarkdown: checked })}
          />

          <M3SwitchRow
            label={t('settings.codeWrap')}
            hint={t('settings.codeWrapHint')}
            checked={draft.codeWrap}
            onChange={(checked) => patch({ codeWrap: checked })}
          />

          <M3SwitchRow
            label={t('settings.suggestQueries')}
            hint={t('settings.suggestQueriesHint')}
            checked={draft.suggestQueries}
            onChange={(checked) => patch({ suggestQueries: checked })}
          />

          <div className="field">
            <span>{t('settings.searchEngine')}</span>
            <div className="m3-btn-group auto-fit" role="group" aria-label={t('settings.searchEngine')}>
              {SEARCH_ENGINE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="m3-group-btn"
                  aria-pressed={draft.searchEngine === opt.value}
                  onClick={() => patch({ searchEngine: opt.value })}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span>{t('settings.mathClickAction')}</span>
            <div className="m3-btn-group" role="group" aria-label={t('settings.mathClickAction')}>
              {MATH_CLICK_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="m3-group-btn"
                  aria-pressed={draft.mathClickAction === opt.value}
                  onClick={() => patch({ mathClickAction: opt.value })}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="settings-section">
          <h2 className="settings-heading">{t('settings.section.input')}</h2>

          <M3SwitchRow
            label={t('settings.pasteAsFile')}
            hint={t('settings.pasteAsFileHint')}
            checked={draft.pasteAsFile}
            onChange={(checked) => patch({ pasteAsFile: checked })}
          />

          {draft.pasteAsFile && (
            <label className="field">
              <span>{t('settings.pasteAsFileWords')}</span>
              <input
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={pasteWordsText}
                aria-invalid={!pasteWordsOk}
                onChange={(e) => setPasteWordsText(e.target.value)}
              />
            </label>
          )}
        </div>

        <div className="settings-section">
          <h2 className="settings-heading">{t('settings.section.connection')}</h2>

          <label className="field">
            <span>{t('settings.backendUrl')}</span>
            <input
              value={draft.backendUrl}
              onChange={(e) => patch({ backendUrl: e.target.value })}
              spellCheck={false}
              placeholder={DEFAULT_SETTINGS.backendUrl}
            />
            {remoteHost && <small className="warn">{t('settings.remoteHint', { host: remoteHost })}</small>}
          </label>

          <label className="field">
            <span>{t('settings.token')}</span>
            <input
              type="password"
              value={draft.token}
              onChange={(e) => patch({ token: e.target.value })}
              spellCheck={false}
              autoComplete="off"
              placeholder={t('settings.tokenPlaceholder')}
            />
          </label>

          {/* API key / upstream URL / default model live in the backend; this is only the way in */}
          <button
            type="button"
            className="console-link"
            onClick={() => {
              const parsed = validated();
              if (!parsed) return;
              const base = parsed.origin + parsed.pathname.replace(/\/+$/, '');
              void browser.tabs.create({ url: `${base}/settings` });
            }}
          >
            <span className="console-link-copy">
              <span className="console-link-title">{t('settings.console')}</span>
              <small>{t('settings.consoleHint')}</small>
            </span>
            <IconOpenInNew className="console-link-ico" />
          </button>
        </div>
      </div>

      <div className="row actions settings-footer">
        <button type="button" className="m3-btn m3-btn-filled" onClick={() => void handleSave()} disabled={saving}>
          {saving ? t('settings.saving') : t('settings.save')}
        </button>
        <button type="button" className="m3-btn m3-btn-tonal" onClick={() => void handleTest()} disabled={probing}>
          {probing ? t('settings.testing') : t('settings.test')}
        </button>
        <button
          type="button"
          className="m3-btn m3-btn-text settings-reset"
          onClick={() => {
            setDraft({ ...DEFAULT_SETTINGS });
            setPasteWordsText(String(DEFAULT_SETTINGS.pasteAsFileWords));
          }}
        >
          {t('settings.reset')}
        </button>
      </div>
    </section>
  );
}
