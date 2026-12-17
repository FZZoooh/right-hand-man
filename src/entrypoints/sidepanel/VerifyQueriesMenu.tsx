import { useEffect, useRef, useState } from 'react';
import { IconChevron, IconOpenInNew, IconSearch } from '@/components/icons';
import { t } from '@/lib/i18n';
import { searchEngineUrl, type SearchEngine } from '@/lib/settings';

interface Props {
  queries: string[];
  engine: SearchEngine;
}

/** Compact bottom-right dropdown listing suggested web search queries for verifying an answer. */
export function VerifyQueriesMenu({ queries, engine }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!queries.length) return null;

  return (
    <div ref={wrapRef} className="verify-menu-wrap">
      <button
        type="button"
        className={`verify-trigger${open ? ' open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('answer.verify.title')}
        onClick={() => setOpen((v) => !v)}
      >
        <IconSearch className="verify-trigger-ico" />
        <span>{t('answer.verify')}</span>
        <IconChevron open={open} className="verify-trigger-chev" />
      </button>
      {open && (
        <div className="verify-menu" role="menu" aria-label={t('answer.verify.title')}>
          {queries.map((q) => (
            <a
              key={q}
              role="menuitem"
              className="verify-item"
              href={searchEngineUrl(engine, q)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
            >
              <IconSearch className="verify-item-ico" />
              <span className="verify-item-text">{q}</span>
              <IconOpenInNew className="verify-item-ext" />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
