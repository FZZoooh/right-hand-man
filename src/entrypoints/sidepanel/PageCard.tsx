import { useEffect, useMemo } from 'react';
import { MarkdownView } from '@/components/MarkdownView';
import { IconArrowBack, IconCheck, IconChevron, IconCopy, IconPdf, IconWeb } from '@/components/icons';
import { estimateTokens, type ExtractedPage } from '@/lib/extract';
import { getLocale, t } from '@/lib/i18n';
import { replaceInlineImages } from '@/lib/image-ref.mjs';

interface PageCardProps {
  page: ExtractedPage;
  open: boolean;
  copied: boolean;
  onToggle: () => void;
  onClose: () => void;
  onCopy: (text: string) => void;
}

/** Flat edge-to-edge page context bar + full-bleed readable text view when expanded */
export function PageCard({ page, open, copied, onToggle, onClose, onCopy }: PageCardProps) {
  // The preview and the copy button show what the model actually reads: inline base64 images become
  // base64_encoded_image:// references (src/lib/image-ref.mjs), so one image cannot swamp the card,
  // and the char/token counts describe the text read_page returns rather than the raw data URLs.
  const text = useMemo(() => replaceInlineImages(page.markdown), [page.markdown]);
  const chars = text.length;
  const tokens = estimateTokens(chars);
  const isPdf = page.kind === 'pdf';
  const title = page.title || t('page.title.untitled');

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
          <span className={`page-badge${isPdf ? ' is-pdf' : ''}`} aria-hidden="true">
            {isPdf ? <IconPdf /> : <IconWeb />}
          </span>
          <span className="page-info">
            <span className="page-title" title={page.title}>
              {title}
            </span>
            <span className="meta">
              <span>{page.site}</span>
              {isPdf && page.pages ? (
                <>
                  <span className="meta-dot" aria-hidden="true">·</span>
                  <span className="tag">{t('page.pdf', { pages: page.pages })}</span>
                </>
              ) : null}
              <span className="meta-dot" aria-hidden="true">·</span>
              <span>{t('page.chars', { count: chars.toLocaleString(getLocale()) })}</span>
              <span className="meta-dot" aria-hidden="true">·</span>
              <span>{t('page.tokens', { count: tokens.toLocaleString(getLocale()) })}</span>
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
                <span>{t('page.chars', { count: chars.toLocaleString(getLocale()) })}</span>
                <span className="meta-dot" aria-hidden="true">·</span>
                <span>{t('page.tokens', { count: tokens.toLocaleString(getLocale()) })}</span>
              </div>
            </div>
            <button type="button" className="m3-btn m3-btn-tonal m3-btn-sm" onClick={() => onCopy(text)}>
              {copied ? <IconCheck /> : <IconCopy />}
              <span>{copied ? t('page.copied') : t('page.copy')}</span>
            </button>
          </div>
          <div className="page-reader-body" tabIndex={0}>
            {text.trim() ? (
              <MarkdownView text={text} baseUrl={page.url} />
            ) : (
              <div className="page-reader-empty">{t('page.text.empty')}</div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
