import { resolveLocale, setLocale, t } from '@/lib/i18n';
import { loadSettings } from '@/lib/settings';

function isDocumentUrl(url?: string): url is string {
  return typeof url === 'string' && /^(https?|file):/i.test(url);
}

export default defineBackground(() => {
  // Clicking the toolbar icon opens the side panel directly.
  const enableActionToOpen = () => {
    browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err: unknown) => {
      console.warn('[pageask] setPanelBehavior failed', err);
    });
  };

  // Context menu: right-click anywhere on a page to open the side panel.
  // A menu click counts as a user gesture, which is what makes sidePanel.open allowed.
  //
  // Use 'all', not ['page','selection']: Edge's built-in PDF viewer is an embedded frame at
  // chrome-extension://mhjfb...; with only page/selection declared the item never shows on
  // PDFs. 'all' fixes that (extensions like WeTab do the same).
  const ensureMenu = async () => {
    // removeAll, then create: on an extension reload a duplicate id would otherwise leave an uncaught rejection
    try {
      await browser.contextMenus.removeAll();
      await browser.contextMenus.create({
        id: 'ask-page',
        title: t('menu.askThisPage'),
        contexts: ['all'],
      });
    } catch (err) {
      console.warn('[pageask] failed to create context menu', err);
    }
  };

  /** The service worker starts before the panel does, so it must load the UI locale itself. */
  const refreshMenuLocale = async () => {
    try {
      const settings = await loadSettings();
      setLocale(resolveLocale(settings.locale));
    } catch {
      /* defaults are fine */
    }
    await ensureMenu();
  };

  enableActionToOpen();
  void refreshMenuLocale();
  browser.runtime.onInstalled.addListener(() => {
    enableActionToOpen();
    void refreshMenuLocale();
  });
  browser.runtime.onStartup.addListener(enableActionToOpen);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes['pageask.settings.v2']) void refreshMenuLocale();
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== 'ask-page') return;
    // ⚠️ Do not await first: sidePanel.open must be called synchronously inside the event —
    // insert one await (even getLastFocused) and the gesture is gone.
    // In the PDF viewer contextMenus reports tab.id = -1 and no usable windowId, so pass the
    // constant WINDOW_ID_CURRENT (-2); no async call is needed to resolve the window.
    // Pick target synchronously, call once: retrying in catch crosses a microtask and the gesture is usually gone.
    const target =
      typeof tab?.id === 'number' && tab.id > 0
        ? { tabId: tab.id }
        : { windowId: browser.windows.WINDOW_ID_CURRENT };
    browser.sidePanel
      .open(target)
      .catch((err: unknown) => console.warn('[pageask] sidePanel.open failed', target, err));

    // When invoked on a PDF selection (where DOM injection cannot read window.getSelection),
    // resolve the real document URL and selection asynchronously after sidePanel.open().
    void (async () => {
      let docUrl = isDocumentUrl(tab?.url) ? tab.url : isDocumentUrl(info.pageUrl) ? info.pageUrl : '';
      let activeTabId = typeof tab?.id === 'number' && tab.id > 0 ? tab.id : undefined;

      if (!docUrl || activeTabId == null) {
        const [active] = await browser.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
        if (!docUrl && isDocumentUrl(active?.url)) docUrl = active.url;
        if (activeTabId == null && typeof active?.id === 'number' && active.id > 0) activeTabId = active.id;
      }

      let selected = info.selectionText?.replace(/\s+/g, ' ').trim() ?? '';
      if (!selected && activeTabId != null) {
        try {
          const results = await browser.scripting.executeScript({
            target: { tabId: activeTabId, allFrames: true },
            func: () => window.getSelection()?.toString() ?? '',
          });
          for (const frame of results) {
            const text = typeof frame?.result === 'string' ? frame.result.replace(/\s+/g, ' ').trim() : '';
            if (text) {
              selected = text;
              break;
            }
          }
        } catch {
          /* built-in PDF viewer frames block executeScript */
        }
      }

      if (!selected) return;
      const payload = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        text: selected.slice(0, 4000),
        url: docUrl,
        ts: Date.now(),
      };
      await browser.storage.session.set({ 'pageask.pendingSelection': payload }).catch(() => {});
    })();
  });
});
