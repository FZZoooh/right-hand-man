// PDF extraction, outline/metadata inspection, page rendering, and embedded image extraction (Node side, server only).
//
// Uses the legacy pdfjs-dist build (CMaps + standard_fonts for CJK/CID fonts, plus pdfjs's bundled
// NodeCanvasFactory for headless page rendering and image extraction). Never import settings.mjs or db.mjs here.
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PDFJS_ROOT = dirname(require.resolve('pdfjs-dist/package.json'));
const CMAP_URL = join(PDFJS_ROOT, 'cmaps') + '/';
const FONT_URL = join(PDFJS_ROOT, 'standard_fonts') + '/';

let pdfjs = null;
let pdfjsLoading = null;

// Defer loading pdfjs-dist (~100 ms) until a PDF operation actually runs so backend startup and
// non-PDF callers/tests do not pay the import cost.
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  if (!pdfjsLoading) {
    pdfjsLoading = import('pdfjs-dist/legacy/build/pdf.mjs')
      .then((mod) => {
        pdfjs = mod;
        return mod;
      })
      .catch((err) => {
        pdfjsLoading = null;
        throw err;
      });
  }
  return pdfjsLoading;
}

/** Hard caps on initial extraction pages and total chars so one oversized PDF cannot blow up memory/context. */
export const MAX_PAGES = 400;
export const MAX_CHARS = 400_000;

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u3000-\u303f\uff00-\uffef]/;
const LIST_START_RE = /^([•●◦▪▸‣\-–—*]|\d+[.)]|[（(]\d+[)）])\s+/;
const PAGE_NUM_ONLY_RE = /^(?:page\s*)?\d+(?:\s*(?:\/|of)\s*\d+)?$|^[-–—]\s*\d+\s*[-–—]$/i;

export class PdfError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Clamp caller-provided limits to the hard caps. The HTTP layer passes request values straight through,
 * so without this a caller could ask for 1e9 pages/characters and pin the CPU on one PDF.
 */
export function normalizePdfLimits(opts = {}) {
  const pick = (value, fallback, max) => {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n < 1) return fallback;
    return Math.min(Math.floor(n), max);
  };
  return {
    maxPages: pick(opts.maxPages, MAX_PAGES, MAX_PAGES),
    maxChars: pick(opts.maxChars, MAX_CHARS, MAX_CHARS),
  };
}

function cancelledError() {
  return new PdfError('cancelled', 'PDF parsing cancelled');
}

function throwIfCancelled(signal) {
  if (signal?.aborted) throw cancelledError();
}

async function openPdfDocument(bytes, signal) {
  throwIfCancelled(signal);
  const lib = await loadPdfjs();
  throwIfCancelled(signal);
  let loadingTask;
  try {
    loadingTask = lib.getDocument({
      // Always copy into a fresh Uint8Array: pdfjs can transfer/detach the underlying ArrayBuffer.
      data: new Uint8Array(bytes),
      cMapUrl: CMAP_URL,
      cMapPacked: true,
      standardFontDataUrl: FONT_URL,
      // Never fetch fonts/CMaps over the network; the extension store wouldn't allow it either.
      useSystemFonts: false,
      isEvalSupported: false,
      verbosity: 0,
    });
    const doc = await loadingTask.promise;
    return { doc, loadingTask };
  } catch (err) {
    await loadingTask?.destroy().catch(() => {});
    if (err?.name === 'PasswordException' || err?.code === 1 || err?.code === 2) {
      throw new PdfError('pdf_encrypted', 'PDF is password-protected');
    }
    throw new PdfError('bad_pdf', `Failed to parse PDF: ${err?.message ?? err}`);
  }
}

function cleanSingleLine(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\r\n\t]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

async function readMetadata(doc) {
  const meta = await doc.getMetadata().catch(() => null);
  const info = meta?.info;
  if (!info || typeof info !== 'object') return {};
  const out = {};
  const fields = [
    ['title', info.Title, 200],
    ['author', info.Author, 160],
    ['subject', info.Subject, 200],
    ['creator', info.Creator, 120],
    ['creationDate', info.CreationDate, 64],
  ];
  for (const [key, raw, max] of fields) {
    const clean = cleanSingleLine(raw, max);
    if (clean) out[key] = clean;
  }
  return out;
}

async function resolveDestPage(doc, dest) {
  try {
    const resolved = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || !resolved.length) return null;
    const ref = resolved[0];
    if (typeof ref === 'number' && Number.isInteger(ref) && ref >= 0) return ref + 1;
    if (ref && typeof ref === 'object') {
      const idx = await doc.getPageIndex(ref);
      return Number.isInteger(idx) && idx >= 0 ? idx + 1 : null;
    }
  } catch {
    /* broken destination ref; return title without page */
  }
  return null;
}

async function readOutline(doc, signal) {
  const raw = await doc.getOutline().catch(() => null);
  if (!Array.isArray(raw) || !raw.length) return [];
  const out = [];
  const MAX_DEPTH = 5;
  const MAX_ENTRIES = 300;

  async function walk(items, level) {
    if (!Array.isArray(items) || level > MAX_DEPTH || out.length >= MAX_ENTRIES) return;
    for (const item of items) {
      throwIfCancelled(signal);
      if (out.length >= MAX_ENTRIES) break;
      const title = cleanSingleLine(item?.title, 160);
      if (title) {
        const page = item?.dest ? await resolveDestPage(doc, item.dest) : null;
        out.push({ title, page, level });
      }
      if (Array.isArray(item?.items) && item.items.length) {
        await walk(item.items, level + 1);
      }
    }
  }

  await walk(raw, 1);
  return out;
}

/** Convert pdfjs text items into top-down viewport-coordinate items, preserving layout geometry. */
function collectViewportItems(items, viewport) {
  const out = [];
  for (const item of items ?? []) {
    const str = typeof item?.str === 'string' ? item.str : '';
    if (!str) continue;
    const t = pdfjs.Util.transform(viewport.transform, item.transform);
    const fontSize = Math.hypot(t[0], t[1]) || item.height || 10;
    const width = Math.max(0, Number(item.width) || 0);
    out.push({
      str,
      x: t[4],
      y: t[5],
      endX: t[4] + width,
      fontSize,
      width,
      spaceOnly: !str.trim(),
    });
  }
  return out;
}

/** Join horizontally sorted items within a visual line (or column segment) into one clean text object. */
function assembleLineText(items, pageWidth, pageHeight) {
  const visible = items.filter((it) => !it.spaceOnly);
  if (!visible.length) return null;

  let text = '';
  let prev = null;
  let weightedFs = 0;
  let totalChars = 0;
  let weightedY = 0;

  for (const item of visible) {
    const chunk = item.str.replace(/[ \t\u00a0]+/g, ' ').trim();
    if (!chunk) continue;
    if (prev) {
      const gap = item.x - prev.endX;
      const fs = Math.max(prev.fontSize, item.fontSize);
      const hadSpaceBetween = items.some(
        (it) => it.spaceOnly && it.x >= prev.endX - 1 && it.x <= item.x + 1,
      );
      if ((hadSpaceBetween || gap > Math.max(1.5, fs * 0.18)) && !/\s$/.test(text)) {
        text += ' ';
      }
    }
    text += chunk;
    const weight = chunk.length;
    weightedFs += item.fontSize * weight;
    weightedY += item.y * weight;
    totalChars += weight;
    prev = item;
  }

  text = text.replace(/[ \t\u00a0]+/g, ' ').trim();
  if (!text) return null;

  const first = visible[0];
  const last = visible[visible.length - 1];
  const x = first.x;
  const endX = Math.max(...visible.map((it) => it.endX));
  return {
    text,
    x,
    endX,
    width: Math.max(0, endX - x),
    y: totalChars ? weightedY / totalChars : first.y,
    fontSize: totalChars ? weightedFs / totalChars : first.fontSize,
    pageWidth,
    pageHeight,
  };
}

/** Group items on the same horizontal baseline into lines, splitting across wide column gaps when needed. */
function buildLineRows(items, pageWidth, pageHeight) {
  if (!items.length) return [];
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);

  const bands = [];
  for (const item of sorted) {
    const last = bands.at(-1);
    const tol = last ? Math.max(2, 0.4 * Math.max(last.fontSize, item.fontSize)) : 0;
    if (last && Math.abs(item.y - last.y) <= tol) {
      last.items.push(item);
      if (!item.spaceOnly) {
        const count = last.count + 1;
        last.y = (last.y * last.count + item.y) / count;
        last.fontSize = Math.max(last.fontSize, item.fontSize);
        last.count = count;
      }
    } else {
      bands.push({
        y: item.y,
        fontSize: item.fontSize,
        count: item.spaceOnly ? 0 : 1,
        items: [item],
      });
    }
  }

  const rows = [];
  for (const band of bands) {
    const byX = [...band.items].sort((a, b) => a.x - b.x);
    const whole = assembleLineText(byX, pageWidth, pageHeight);
    if (!whole) continue;

    // Also compute gap-split segments for two-column prose detection without breaking normal table rows.
    const visible = byX.filter((it) => !it.spaceOnly);
    const segments = [];
    let current = [];
    for (const item of byX) {
      if (item.spaceOnly) {
        current.push(item);
        continue;
      }
      const prevVis = [...current].reverse().find((it) => !it.spaceOnly);
      if (prevVis) {
        const gap = item.x - prevVis.endX;
        const fs = Math.max(prevVis.fontSize, item.fontSize);
        if (gap > Math.max(12, fs * 1.6)) {
          const seg = assembleLineText(current, pageWidth, pageHeight);
          if (seg) segments.push(seg);
          current = [];
        }
      }
      current.push(item);
    }
    if (current.length) {
      const seg = assembleLineText(current, pageWidth, pageHeight);
      if (seg) segments.push(seg);
    }
    rows.push({ whole, segments: segments.length ? segments : [whole], visibleCount: visible.length });
  }
  return rows;
}

function median(values, fallback) {
  if (!values.length) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Detect genuine two-column prose pages and re-order into top -> left column -> right column -> bottom.
 * Narrow multi-column tables (few lines, short cells, low vertical overlap) stay row-by-row.
 */
function orderPageLines(rows, pageWidth, pageHeight) {
  const wholeLines = rows.map((r) => r.whole);
  const allSegments = rows.flatMap((r) => r.segments);
  if (allSegments.length < 12 || pageWidth <= 200) return wholeLines;

  const bodyFs = median(allSegments.map((s) => s.fontSize), 11);
  const midSegments = allSegments.filter(
    (s) => s.fontSize <= bodyFs * 1.35 && s.y >= pageHeight * 0.1 && s.y <= pageHeight * 0.9,
  );
  if (midSegments.length < 10) return wholeLines;

  let best = null;
  for (let frac = 0.42; frac <= 0.581; frac += 0.02) {
    const gx = pageWidth * frac;
    const left = [];
    const right = [];
    let crossing = 0;
    for (const seg of midSegments) {
      if (seg.x < gx - 4 && seg.endX > gx + 4) crossing += 1;
      else if (seg.endX <= gx + 4) left.push(seg);
      else if (seg.x >= gx - 4) right.push(seg);
    }
    if (crossing / midSegments.length >= 0.05) continue;
    if (left.length < 5 || right.length < 5) continue;

    const avgLen = (list) => list.reduce((sum, s) => sum + s.text.length, 0) / list.length;
    if (avgLen(left) < 15 || avgLen(right) < 15) continue;

    const lMin = Math.min(...left.map((s) => s.y));
    const lMax = Math.max(...left.map((s) => s.y));
    const rMin = Math.min(...right.map((s) => s.y));
    const rMax = Math.max(...right.map((s) => s.y));
    const overlap = Math.min(lMax, rMax) - Math.max(lMin, rMin);
    if (overlap < pageHeight * 0.25) continue;

    const score = left.length + right.length - crossing * 5;
    if (!best || score > best.score) best = { gx, score };
  }

  if (!best) return wholeLines;

  // Determine the vertical range where both columns overlap so full-width headers/footnotes stay in order.
  const gx = best.gx;
  const colSegs = allSegments.filter((s) => s.y >= pageHeight * 0.08 && s.y <= pageHeight * 0.92);
  const leftSegs = colSegs.filter((s) => s.endX <= gx + 4);
  const rightSegs = colSegs.filter((s) => s.x >= gx - 4);
  const colTop = Math.min(Math.min(...leftSegs.map((s) => s.y)), Math.min(...rightSegs.map((s) => s.y))) - bodyFs * 0.5;
  const colBottom = Math.max(Math.max(...leftSegs.map((s) => s.y)), Math.max(...rightSegs.map((s) => s.y))) + bodyFs * 0.5;

  const top = [];
  const left = [];
  const right = [];
  const bottom = [];

  for (const row of rows) {
    const y = row.whole.y;
    if (y < colTop) {
      top.push(row.whole);
      continue;
    }
    if (y > colBottom) {
      bottom.push(row.whole);
      continue;
    }
    for (const seg of row.segments) {
      if (seg.endX <= gx + 4) left.push(seg);
      else if (seg.x >= gx - 4) right.push(seg);
      else if (seg.x + seg.width / 2 < gx) left.push(seg);
      else right.push(seg);
    }
  }

  const markBreak = (list) => list.map((line, i) => (i === 0 ? { ...line, columnBreak: true } : line));
  return [...top, ...markBreak(left), ...markBreak(right), ...markBreak(bottom)];
}

async function readPageAnnotations(page) {
  const annots = await page.getAnnotations().catch(() => []);
  if (!Array.isArray(annots) || !annots.length) return { links: [], notes: [] };

  const links = [];
  const seenLinks = new Set();
  const notes = [];
  const seenNotes = new Set();

  for (const annot of annots) {
    if (annot?.subtype === 'Link' && typeof annot.url === 'string' && /^https?:\/\//i.test(annot.url)) {
      const url = annot.url.trim().slice(0, 500);
      if (url && !seenLinks.has(url) && links.length < 15) {
        seenLinks.add(url);
        links.push(url);
      }
    }
    const rawNote = annot?.contentsObj?.str ?? annot?.contents ?? '';
    const note = cleanSingleLine(rawNote, 300);
    if (note && !seenNotes.has(note) && notes.length < 15) {
      seenNotes.add(note);
      notes.push(note);
    }
  }
  return { links, notes };
}

async function extractRawPage(page, signal) {
  throwIfCancelled(signal);
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  throwIfCancelled(signal);
  const items = collectViewportItems(content.items, vp);
  const rows = buildLineRows(items, vp.width, vp.height);
  const lines = orderPageLines(rows, vp.width, vp.height);
  const annotations = await readPageAnnotations(page);
  return { lines, pageWidth: vp.width, pageHeight: vp.height, annotations };
}

/** Character-weighted median font size across pages to anchor heading detection. */
function estimateBodyFontSize(rawPages) {
  const buckets = new Map();
  let totalWeight = 0;
  for (const p of rawPages) {
    for (const l of p.lines) {
      const fs = Math.round(l.fontSize * 2) / 2;
      const w = l.text.length;
      if (fs <= 0 || w <= 0) continue;
      buckets.set(fs, (buckets.get(fs) ?? 0) + w);
      totalWeight += w;
    }
  }
  if (!totalWeight) return 11;
  const entries = [...buckets.entries()].sort((a, b) => a[0] - b[0]);
  let acc = 0;
  for (const [fs, w] of entries) {
    acc += w;
    if (acc >= totalWeight / 2) return fs;
  }
  return 11;
}

/** Strip repeating page headers, footers, and isolated page numbers across multi-page documents. */
function stripRepeatedEdgeLines(rawPages) {
  if (rawPages.length < 3) return;
  const minPages = Math.max(3, Math.ceil(rawPages.length * 0.5));
  const normalizeEdge = (text) => text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();

  const topCounts = new Map();
  const bottomCounts = new Map();

  for (const p of rawPages) {
    const seenTop = new Set();
    const seenBottom = new Set();
    for (const l of p.lines) {
      if (l.text.length > 100) continue;
      const sig = normalizeEdge(l.text);
      if (!sig) continue;
      if (l.y <= p.pageHeight * 0.12 && !seenTop.has(sig)) {
        seenTop.add(sig);
        topCounts.set(sig, (topCounts.get(sig) ?? 0) + 1);
      }
      if (l.y >= p.pageHeight * 0.88 && !seenBottom.has(sig)) {
        seenBottom.add(sig);
        bottomCounts.set(sig, (bottomCounts.get(sig) ?? 0) + 1);
      }
    }
  }

  for (const p of rawPages) {
    p.lines = p.lines.filter((l) => {
      const inTop = l.y <= p.pageHeight * 0.12;
      const inBottom = l.y >= p.pageHeight * 0.88;
      if (!inTop && !inBottom) return true;
      if (PAGE_NUM_ONLY_RE.test(l.text.trim())) return false;
      if (l.text.length <= 100) {
        const sig = normalizeEdge(l.text);
        if (inTop && (topCounts.get(sig) ?? 0) >= minPages) return false;
        if (inBottom && (bottomCounts.get(sig) ?? 0) >= minPages) return false;
      }
      return true;
    });
  }
}

function isHeadingLine(line, bodyFontSize) {
  if (line.fontSize < bodyFontSize * 1.45) return false;
  if (line.text.length > 120 || line.text.length < 2) return false;
  if (/[,;，；]$/.test(line.text)) return false;
  return true;
}

function joinWrappedText(prevText, nextText) {
  if (/[A-Za-z]-$/.test(prevText) && /^[a-z]/.test(nextText)) {
    return prevText.slice(0, -1) + nextText;
  }
  const prevLast = prevText.at(-1) ?? '';
  const nextFirst = nextText[0] ?? '';
  if (CJK_CHAR_RE.test(prevLast) && CJK_CHAR_RE.test(nextFirst)) {
    return prevText + nextText;
  }
  return `${prevText} ${nextText}`;
}

/** Format one page's ordered lines into paragraphs with `\n\n` breaks, headings, and annotations. */
function formatPageText(rawPage, bodyFontSize) {
  const lines = rawPage.lines;
  if (!lines.length && !rawPage.annotations.links.length && !rawPage.annotations.notes.length) return '';

  const dys = [];
  for (let i = 1; i < lines.length; i++) {
    const dy = lines[i].y - lines[i - 1].y;
    if (dy > 0 && dy <= bodyFontSize * 2.3) dys.push(dy);
  }
  const medianDy = median(dys, bodyFontSize * 1.25);

  const widths = lines.map((l) => l.width).filter((w) => w > 0);
  const typicalWidth = widths.length ? Math.max(...widths) : rawPage.pageWidth * 0.75;

  const paragraphs = [];
  let current = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = isHeadingLine(line, bodyFontSize);
    const prev = i > 0 ? lines[i - 1] : null;
    const prevHeading = prev ? isHeadingLine(prev, bodyFontSize) : false;
    const fontShift = prev
      ? Math.abs(line.fontSize - prev.fontSize) > Math.max(1.5, Math.min(line.fontSize, prev.fontSize) * 0.15)
      : false;

    if (!current || line.columnBreak || heading || prevHeading || fontShift || LIST_START_RE.test(line.text)) {
      if (current) paragraphs.push(current);
      current = { text: heading ? `#### ${line.text}` : line.text, heading };
      continue;
    }

    const dy = line.y - prev.y;
    const gapBreak = dy < -bodyFontSize * 0.5 || dy > medianDy * 1.35;
    const shortEnded =
      typicalWidth > 0 &&
      prev.width < typicalWidth * 0.72 &&
      /[.!?。！？:：;；]$/.test(prev.text);

    if (gapBreak || shortEnded) {
      paragraphs.push(current);
      current = { text: line.text, heading: false };
    } else {
      current.text = joinWrappedText(current.text, line.text);
    }
  }
  if (current) paragraphs.push(current);

  const blocks = paragraphs.map((p) => p.text);
  if (rawPage.annotations.links.length) {
    blocks.push(`[Links]\n${rawPage.annotations.links.join('\n')}`);
  }
  if (rawPage.annotations.notes.length) {
    blocks.push(`[Notes]\n${rawPage.annotations.notes.join('\n')}`);
  }
  return blocks.join('\n\n').trim();
}

/** Give each page a small heading so the model and page reader can address pages directly. */
function renderMarkdown(pages) {
  if (!pages.length) return '';
  if (pages.length === 1) return pages[0].text;
  return pages.map((p) => `\n\n### Page ${p.n}\n\n${p.text}`).join('').trim();
}

/**
 * Extract text, metadata, outline, and per-page char stats from a PDF byte stream.
 * @param {Uint8Array} bytes
 * @param {{maxPages?: number, maxChars?: number, onProgress?: (done:number,total:number)=>void, signal?: AbortSignal}} [opts]
 */
export async function extractPdfText(bytes, opts = {}) {
  const { maxPages, maxChars } = normalizePdfLimits(opts);
  const { doc, loadingTask } = await openPdfDocument(bytes, opts.signal);

  const pageCount = doc.numPages;
  const rawPages = [];
  let approxChars = 0;
  let truncated = false;
  let metadata = {};
  let outline = [];

  try {
    metadata = await readMetadata(doc);
    throwIfCancelled(opts.signal);
    outline = await readOutline(doc, opts.signal);

    const limit = Math.min(pageCount, maxPages);
    for (let n = 1; n <= limit; n++) {
      throwIfCancelled(opts.signal);
      if (approxChars >= maxChars) {
        truncated = true;
        break;
      }
      let rawPage = null;
      let page;
      let errorText = '';
      try {
        page = await doc.getPage(n);
        throwIfCancelled(opts.signal);
        rawPage = await extractRawPage(page, opts.signal);
      } catch (err) {
        if (opts.signal?.aborted || err?.code === 'cancelled') throw cancelledError();
        errorText = `(Page ${n} failed to parse: ${err?.message ?? err})`;
      } finally {
        try {
          page?.cleanup();
        } catch {
          /* cleanup is best-effort; a failed page must not mask cancellation */
        }
      }

      if (rawPage) {
        const roughLen = rawPage.lines.reduce((sum, l) => sum + l.text.length + 1, 0);
        approxChars += roughLen;
        rawPages.push({ n, ...rawPage, errorText: '' });
      } else if (errorText) {
        approxChars += errorText.length;
        rawPages.push({
          n,
          lines: [],
          pageWidth: 0,
          pageHeight: 0,
          annotations: { links: [], notes: [] },
          errorText,
        });
      }
      opts.onProgress?.(n, limit);
    }
    if (limit < pageCount) truncated = true;
  } finally {
    await loadingTask.destroy().catch(() => {});
  }

  stripRepeatedEdgeLines(rawPages);
  const bodyFontSize = estimateBodyFontSize(rawPages);
  const pages = [];
  const pageChars = [];
  for (const raw of rawPages) {
    const formatted = raw.errorText || formatPageText(raw, bodyFontSize);
    pageChars.push(formatted.length);
    if (formatted) pages.push({ n: raw.n, text: formatted });
  }

  const combined = renderMarkdown(pages);
  if (combined.length > maxChars) truncated = true;
  const text = combined.slice(0, maxChars);
  return {
    pageCount,
    pages,
    pageChars,
    text,
    chars: text.length,
    truncated,
    hasText: text.trim().length > 0,
    metadata,
    outline,
  };
}

/**
 * Extract only specific 1-based page numbers without walking the entire document.
 * Used for lazy pagination on huge PDFs and GET /pdf/:id/page/:n.
 */
export async function extractPdfRange(bytes, pageNumbers, opts = {}) {
  const { doc, loadingTask } = await openPdfDocument(bytes, opts.signal);
  const pageCount = doc.numPages;
  const targets = [...new Set(pageNumbers.map((n) => Math.trunc(Number(n))).filter((n) => n >= 1 && n <= pageCount))]
    .sort((a, b) => a - b);

  const rawPages = [];
  try {
    for (const n of targets) {
      throwIfCancelled(opts.signal);
      let page;
      try {
        page = await doc.getPage(n);
        throwIfCancelled(opts.signal);
        const raw = await extractRawPage(page, opts.signal);
        rawPages.push({ n, ...raw, errorText: '' });
      } catch (err) {
        if (opts.signal?.aborted || err?.code === 'cancelled') throw cancelledError();
        rawPages.push({
          n,
          lines: [],
          pageWidth: 0,
          pageHeight: 0,
          annotations: { links: [], notes: [] },
          errorText: `(Page ${n} failed to parse: ${err?.message ?? err})`,
        });
      } finally {
        try {
          page?.cleanup();
        } catch {
          /* best effort */
        }
      }
    }
  } finally {
    await loadingTask.destroy().catch(() => {});
  }

  const bodyFontSize = estimateBodyFontSize(rawPages);
  const pages = rawPages.map((raw) => {
    const text = raw.errorText || formatPageText(raw, bodyFontSize);
    return { n: raw.n, text, chars: text.length };
  });
  return { pageCount, pages };
}

/** Quickly inspect document page count, metadata, and outline without parsing page bodies. */
export async function inspectPdfStructure(bytes, opts = {}) {
  const { doc, loadingTask } = await openPdfDocument(bytes, opts.signal);
  try {
    const metadata = await readMetadata(doc);
    throwIfCancelled(opts.signal);
    const outline = await readOutline(doc, opts.signal);
    return { pageCount: doc.numPages, metadata, outline };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Render one 1-based PDF page as a JPEG data URL using pdfjs's bundled NodeCanvasFactory.
 * Always paints a white page background first so transparent PDFs do not encode as black.
 */
export async function renderPdfPage(bytes, pageNum, { scale = 1.5, maxEdge = 1600, quality = 84, signal } = {}) {
  const requested = Math.trunc(Number(pageNum));
  if (!Number.isFinite(requested) || requested < 1) {
    throw new PdfError('pdf_bad_page', 'Page number must be a positive integer');
  }
  const { doc, loadingTask } = await openPdfDocument(bytes, signal);
  const pageCount = doc.numPages;
  if (requested > pageCount) {
    await loadingTask.destroy().catch(() => {});
    throw new PdfError('pdf_bad_page', `Page ${requested} is out of range (1..${pageCount})`);
  }

  let page;
  let canvasObj;
  try {
    throwIfCancelled(signal);
    page = await doc.getPage(requested);
    throwIfCancelled(signal);

    const clampedScale = Math.min(2.5, Math.max(0.75, Number.isFinite(Number(scale)) ? Number(scale) : 1.5));
    const baseVp = page.getViewport({ scale: clampedScale });
    const edge = Math.max(baseVp.width, baseVp.height);
    const finalScale = edge > maxEdge && edge > 0 ? clampedScale * (maxEdge / edge) : clampedScale;
    const viewport = finalScale === clampedScale ? baseVp : page.getViewport({ scale: finalScale });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));

    try {
      canvasObj = doc.canvasFactory.create(width, height);
    } catch (err) {
      throw new PdfError('pdf_render_unavailable', `PDF rendering unavailable: ${err?.message ?? err}`);
    }

    const { context, canvas } = canvasObj;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    await page.render({ canvasContext: context, viewport }).promise;
    throwIfCancelled(signal);

    const jpeg = canvas.toBuffer('image/jpeg', quality);
    return {
      dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
      width,
      height,
      page: requested,
      pageCount,
      bytes: jpeg.length,
    };
  } catch (err) {
    if (err instanceof PdfError) throw err;
    if (signal?.aborted) throw cancelledError();
    throw new PdfError('pdf_failed', `Failed to render PDF page ${requested}: ${err?.message ?? err}`);
  } finally {
    if (canvasObj) {
      try {
        doc.canvasFactory.destroy(canvasObj);
      } catch {
        /* best effort */
      }
    }
    try {
      page?.cleanup();
    } catch {
      /* best effort */
    }
    await loadingTask.destroy().catch(() => {});
  }
}

function getPageObj(page, name) {
  return new Promise((resolve) => {
    const store = typeof name === 'string' && name.startsWith('g_') ? page.commonObjs : page.objs;
    if (store.has(name)) {
      resolve(store.get(name));
      return;
    }
    const timer = setTimeout(() => resolve(null), 3000);
    try {
      store.get(name, (value) => {
        clearTimeout(timer);
        resolve(value ?? null);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

function encodePdfImageToBuffer(canvasFactory, img) {
  const width = Math.trunc(Number(img?.width));
  const height = Math.trunc(Number(img?.height));
  if (!width || !height) return null;

  let canvasObj;
  try {
    canvasObj = canvasFactory.create(width, height);
    const { canvas, context } = canvasObj;
    if (img.bitmap && !img.data) {
      context.drawImage(img.bitmap, 0, 0, width, height);
    } else if (img.data) {
      const imgData = context.createImageData(width, height);
      const rgba = imgData.data;
      const src = img.data;
      if (img.kind === pdfjs.ImageKind.RGBA_32BPP && src.length >= width * height * 4) {
        rgba.set(src.subarray(0, width * height * 4));
      } else if (img.kind === pdfjs.ImageKind.RGB_24BPP && src.length >= width * height * 3) {
        const total = width * height;
        for (let i = 0, j = 0; i < total; i++, j += 3) {
          const out = i * 4;
          rgba[out] = src[j];
          rgba[out + 1] = src[j + 1];
          rgba[out + 2] = src[j + 2];
          rgba[out + 3] = 255;
        }
      } else if (img.kind === pdfjs.ImageKind.GRAYSCALE_1BPP) {
        const rowBytes = (width + 7) >> 3;
        if (src.length < rowBytes * height) return null;
        for (let y = 0; y < height; y++) {
          const rowOff = y * rowBytes;
          for (let x = 0; x < width; x++) {
            const bit = (src[rowOff + (x >> 3)] >> (7 - (x & 7))) & 1;
            const v = bit ? 255 : 0;
            const out = (y * width + x) * 4;
            rgba[out] = v;
            rgba[out + 1] = v;
            rgba[out + 2] = v;
            rgba[out + 3] = 255;
          }
        }
      } else {
        return null;
      }
      context.putImageData(imgData, 0, 0);
    } else {
      return null;
    }

    const png = canvas.toBuffer('image/png');
    if (png.length <= 500 * 1024) return png;
    return canvas.toBuffer('image/jpeg', 88);
  } catch {
    return null;
  } finally {
    if (canvasObj) {
      try {
        canvasFactory.destroy(canvasObj);
      } catch {
        /* best effort */
      }
    }
  }
}

/**
 * Extract embedded raster images on one PDF page and pass each encoded image buffer to `storeImage(buf)`.
 * Skips tiny icons (< minEdge) and oversized canvases (> 4096px) to avoid noise and OOM.
 */
export async function extractPdfPageImages(
  bytes,
  pageNum,
  { storeImage, maxImages = 8, minEdge = 64, signal } = {},
) {
  if (typeof storeImage !== 'function') return [];
  const requested = Math.trunc(Number(pageNum));
  if (!Number.isFinite(requested) || requested < 1) return [];

  const { doc, loadingTask } = await openPdfDocument(bytes, signal);
  if (requested > doc.numPages) {
    await loadingTask.destroy().catch(() => {});
    return [];
  }

  let page;
  const out = [];
  const seenRefs = new Set();
  const seenNames = new Set();

  try {
    throwIfCancelled(signal);
    page = await doc.getPage(requested);
    throwIfCancelled(signal);
    const ops = await page.getOperatorList();
    throwIfCancelled(signal);

    for (let i = 0; i < ops.fnArray.length && out.length < maxImages; i++) {
      throwIfCancelled(signal);
      const fn = ops.fnArray[i];
      let img = null;
      if (fn === pdfjs.OPS.paintImageXObject) {
        const name = ops.argsArray[i]?.[0];
        if (!name || seenNames.has(name)) continue;
        seenNames.add(name);
        img = await getPageObj(page, name);
      } else if (fn === pdfjs.OPS.paintInlineImageXObject) {
        img = ops.argsArray[i]?.[0] ?? null;
      } else {
        continue;
      }

      if (!img) continue;
      const width = Math.trunc(Number(img.width));
      const height = Math.trunc(Number(img.height));
      if (!width || !height || width < minEdge || height < minEdge || width > 4096 || height > 4096) {
        continue;
      }
      const buf = encodePdfImageToBuffer(doc.canvasFactory, img);
      if (!buf) continue;
      const ref = storeImage(buf);
      if (!ref || seenRefs.has(ref)) continue;
      seenRefs.add(ref);
      out.push({ ref, width, height });
    }
    return out;
  } catch (err) {
    if (signal?.aborted || err?.code === 'cancelled') throw cancelledError();
    return out;
  } finally {
    try {
      page?.cleanup();
    } catch {
      /* best effort */
    }
    await loadingTask.destroy().catch(() => {});
  }
}
