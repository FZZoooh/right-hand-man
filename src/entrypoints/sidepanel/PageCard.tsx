import { useEffect, useMemo, useRef, useState } from 'react';
import { MarkdownView } from '@/components/MarkdownView';
import { IconArrowBack, IconCheck, IconChevron, IconCopy, Spinner } from '@/components/icons';
import { estimateTokens, type ExtractedPage } from '@/lib/extract';
import { getLocale, t } from '@/lib/i18n';
import { replaceInlineImages } from '@/lib/image-ref.mjs';
import { fetchPdfPageText } from '@/lib/pdf';
import type { MathClickAction } from '@/lib/settings';

interface PageCardProps {
  page: ExtractedPage;
  open: boolean;
  copied: boolean;
  backendUrl?: string;
  token?: string;
  mathClickAction?: MathClickAction;
  codeWrap?: boolean;
  showToast?: (message: string) => void;
  onToggle: () => void;
  onClose: () => void;
  onCopy: (text: string) => void;
}

function splitPdfPages(text: string): Map<number, string> {
  const map = new Map<number, string>();
  const markers = [...text.matchAll(/^### Page (\d+)\s*$/gm)];
  if (!markers.length) {
    if (text.trim()) map.set(1, text.trim());
    return map;
  }
  for (let i = 0; i < markers.length; i++) {
    const cur = markers[i]!;
    const next = markers[i + 1];
    const pageNum = Number(cur[1]);
    const start = (cur.index ?? 0) + cur[0].length;
    const end = next?.index ?? text.length;
    map.set(pageNum, text.slice(start, end).trim());
  }
  return map;
}

/** Flat edge-to-edge page context bar + full-bleed readable text view when expanded */
export function PageCard({
  page,
  open,
  copied,
  backendUrl,
  token,
  mathClickAction,
  codeWrap,
  showToast,
  onToggle,
  onClose,
  onCopy,
}: PageCardProps) {
  // The preview and the copy button show what the model actually reads: inline base64 images become
  // base64_encoded_image:// references (src/lib/image-ref.mjs), so one image cannot swamp the card,
  // and the char/token counts describe the text read_page returns rather than the raw data URLs.
  const text = useMemo(() => replaceInlineImages(page.markdown), [page.markdown]);
  const chars = text.length;
  const tokens = estimateTokens(chars);
  const isPdf = page.kind === 'pdf';
  const totalPages = page.pages ?? 0;
  const isScannedPdf = isPdf && page.hasText === false;
  const isMultiPagePdf = isPdf && !isScannedPdf && totalPages > 1;
  const title = page.title || t('page.title.untitled');

  const preloadedPages = useMemo(() => (isMultiPagePdf ? splitPdfPages(text) : null), [isMultiPagePdf, text]);
  const [currentPage, setCurrentPage] = useState(page.currentPage ?? 1);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [lazyPages, setLazyPages] = useState<Record<number, string>>({});
  const [loadingPage, setLoadingPage] = useState<number | null>(null);
  const [lazyError, setLazyError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCurrentPage(page.currentPage ?? 1);
    setOutlineOpen(false);
    setLazyPages({});
    setLoadingPage(null);
    setLazyError(null);
  }, [page.url, page.pdfId, page.currentPage]);

  useEffect(() => {
    if (!open || !isMultiPagePdf || outlineOpen) return;
    if (preloadedPages?.has(currentPage) || currentPage in lazyPages) {
      setLazyError(null);
      return;
    }
    if (!page.pdfId || !backendUrl) return;
    let alive = true;
    setLoadingPage(currentPage);
    setLazyError(null);
    fetchPdfPageText(backendUrl, token, page.pdfId, currentPage)
      .then((res) => {
        if (!alive) return;
        setLazyPages((prev) => ({ ...prev, [currentPage]: replaceInlineImages(res.text) }));
      })
      .catch((err) => {
        if (!alive) return;
        setLazyError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoadingPage((cur) => (cur === currentPage ? null : cur));
      });
    return () => {
      alive = false;
    };
  }, [open, isMultiPagePdf, outlineOpen, currentPage, preloadedPages, lazyPages, page.pdfId, backendUrl, token]);

  useEffect(() => {
    if (!open) return;
    // Capture phase: Escape closes the reader before reaching an inline edit underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.math-pop-scrim')) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const jumpToPage = (target: number) => {
    const clamped = Math.min(Math.max(1, target), Math.max(1, totalPages));
    setCurrentPage(clamped);
    setOutlineOpen(false);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  const displayedText = isMultiPagePdf
    ? (preloadedPages?.get(currentPage) ?? lazyPages[currentPage] ?? '')
    : text;

  const outlineItems = page.outline ?? [];
  const hasOutline = isMultiPagePdf && outlineItems.length > 0;

  return (
    <>
      <div className="page-bar">
        <button
          type="button"
          className="page-toggle"
          onClick={onToggle}
          title={open ? t('page.text.hide') : t('page.text')}
          aria-label={open ? t('page.text.hide') : t('page.text')}
          aria-expanded={open}
        >
          <span className="page-info">
            <span className="page-title" title={page.title}>
              {title}
            </span>
            <span className="meta">
              <span>{page.site}</span>
              {isPdf && totalPages > 0 ? <span>{t('page.pdf', { pages: totalPages })}</span> : null}
              {isScannedPdf ? (
                <span>{t('page.pdf.noText')}</span>
              ) : (
                <>
                  <span>{t('page.chars', { count: chars.toLocaleString(getLocale()) })}</span>
                  <span>{t('page.tokens', { count: tokens.toLocaleString(getLocale()) })}</span>
                </>
              )}
            </span>
          </span>
          <span className="chev">
            <IconChevron open={open} />
          </span>
        </button>
      </div>

      {open && (
        <section className="page-reader" role="region" aria-label={t('page.text.title')}>
          <div className="page-reader-head">
            <button
              type="button"
              className="icon-btn page-reader-back"
              onClick={onClose}
              title={t('page.text.close')}
              aria-label={t('page.text.close')}
            >
              <IconArrowBack />
            </button>
            <div className="page-reader-meta">
              <div className="page-reader-title" title={page.title}>
                {title}
              </div>
              <div className="meta">
                {isScannedPdf && totalPages > 0 ? (
                  <span>{t('page.pdf', { pages: totalPages })}</span>
                ) : (
                  <>
                    <span>{t('page.chars', { count: chars.toLocaleString(getLocale()) })}</span>
                    <span>{t('page.tokens', { count: tokens.toLocaleString(getLocale()) })}</span>
                  </>
                )}
              </div>
            </div>
            {!isScannedPdf && (
              <button type="button" className="m3-btn m3-btn-tonal m3-btn-sm" onClick={() => onCopy(displayedText)}>
                {copied ? <IconCheck /> : <IconCopy />}
                <span>{copied ? t('page.copied') : t('page.copy')}</span>
              </button>
            )}
          </div>

          {isMultiPagePdf && (
            <div className="pdf-nav">
              <div className="pdf-nav-pager">
                <button
                  type="button"
                  className="icon-btn pdf-nav-btn"
                  disabled={currentPage <= 1}
                  title={t('page.pdf.prevPage')}
                  aria-label={t('page.pdf.prevPage')}
                  onClick={() => jumpToPage(currentPage - 1)}
                >
                  <IconChevron className="pdf-prev-chev" />
                </button>
                <span className="pdf-nav-label">
                  {t('page.pdf.pageOf', { page: currentPage, total: totalPages })}
                </span>
                <button
                  type="button"
                  className="icon-btn pdf-nav-btn"
                  disabled={currentPage >= totalPages}
                  title={t('page.pdf.nextPage')}
                  aria-label={t('page.pdf.nextPage')}
                  onClick={() => jumpToPage(currentPage + 1)}
                >
                  <IconChevron />
                </button>
              </div>
              {hasOutline && (
                <button
                  type="button"
                  className={`ghost pdf-outline-btn${outlineOpen ? ' active' : ''}`}
                  aria-expanded={outlineOpen}
                  onClick={() => setOutlineOpen((v) => !v)}
                >
                  {t('page.pdf.outline')}
                </button>
              )}
            </div>
          )}

          <div ref={bodyRef} className="page-reader-body" tabIndex={0}>
            {isScannedPdf ? (
              <div className="page-reader-empty">{t('page.pdf.scannedHint')}</div>
            ) : outlineOpen && hasOutline ? (
              <div className="pdf-outline">
                {outlineItems.map((item, idx) => (
                  <button
                    key={`${idx}-${item.title}`}
                    type="button"
                    className="pdf-outline-item"
                    style={{ paddingLeft: `${14 + Math.max(0, item.level - 1) * 14}px` }}
                    disabled={item.page == null}
                    onClick={() => item.page != null && jumpToPage(item.page)}
                  >
                    <span className="pdf-outline-title">{item.title}</span>
                    {item.page != null && <span className="pdf-outline-page">{item.page}</span>}
                  </button>
                ))}
              </div>
            ) : loadingPage === currentPage ? (
              <div className="page-reader-empty pdf-loading-row">
                <Spinner size={16} />
                <span>{t('page.pdf.loadingPage', { page: currentPage })}</span>
              </div>
            ) : lazyError ? (
              <div className="page-reader-empty">{lazyError}</div>
            ) : displayedText.trim() ? (
              <>
                <MarkdownView
                  text={displayedText}
                  baseUrl={page.url}
                  mathClickAction={mathClickAction}
                  codeWrap={codeWrap}
                  showToast={showToast}
                />
                {page.truncated && !page.pdfId && (
                  <p className="pdf-truncated-note">{t('page.pdf.truncatedNote')}</p>
                )}
              </>
            ) : (
              <div className="page-reader-empty">{t('page.text.empty')}</div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
