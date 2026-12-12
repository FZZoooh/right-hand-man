// Content-addressed raw PDF store + in-memory LRU cache for parsed text, outlines, and lazy page reads.
// Keeps pdfjs-dist calls confined to server/pdf.mjs while sharing cached PDFs across tab switches,
// attachments, fetch_url, GET /pdf/:id/page/:n, and render_pdf_page.
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { storeImageBuffer } from './images.mjs';
import {
  extractPdfPageImages,
  extractPdfRange,
  extractPdfText,
  inspectPdfStructure,
  normalizePdfLimits,
  renderPdfPage,
} from './pdf.mjs';
import { dataDir } from './settings.mjs';

export const MAX_PDF_BYTES = 64 * 1024 * 1024;
const STORE_MAX_BYTES = 256 * 1024 * 1024;
const PARSED_CACHE_MAX = 16;
const FILE_STAT_CACHE_MAX = 32;
const URL_CACHE_MAX = 16;
const URL_TTL_MS = 10 * 60_000;
const PDF_ID_RE = /^[a-f0-9]{32}$/;
const TMP_SUFFIX = /\.tmp-\d+$/;

export const pdfsDir = join(dataDir, 'pdfs');

/** Keyed by pdfId (32 hex chars) or explicit cacheKey (e.g. att:<file_id>) */
const parsedCache = new Map();
/** Keyed by realpath -> { mtimeMs, size, pdfId } */
const fileStatCache = new Map();
/** Keyed by url -> { pdfId, at } */
const urlPdfCache = new Map();

function touchLru(map, key, value, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  return value;
}

function getLru(map, key) {
  if (!map.has(key)) return null;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

export function isValidPdfId(pdfId) {
  return typeof pdfId === 'string' && PDF_ID_RE.test(pdfId);
}

export function hashPdfBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 32);
}

/**
 * Write raw PDF bytes to data/pdfs/<sha256-32>.pdf atomically.
 * Returns the pdfId even when disk persistence fails or exceeds MAX_PDF_BYTES,
 * unless invalid input was passed.
 */
export function storePdfBytes(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pdfId = hashPdfBytes(buf);
  if (!buf.length || buf.length > MAX_PDF_BYTES) return pdfId;

  const target = join(pdfsDir, `${pdfId}.pdf`);
  try {
    if (existsSync(target)) return pdfId;
    mkdirSync(pdfsDir, { recursive: true });
    const tmp = `${target}.tmp-${process.pid}`;
    writeFileSync(tmp, buf, { mode: 0o600 });
    renameSync(tmp, target);
  } catch (err) {
    try {
      unlinkSync(`${target}.tmp-${process.pid}`);
    } catch {
      /* nothing written */
    }
    console.error(`[pageask] pdf store failed for ${pdfId}:`, err?.message ?? err);
  }
  return pdfId;
}

export function readStoredPdfBytes(pdfId) {
  if (!isValidPdfId(pdfId)) return null;
  try {
    const buf = readFileSync(join(pdfsDir, `${pdfId}.pdf`));
    return buf.length ? new Uint8Array(buf) : null;
  } catch {
    return null;
  }
}

export function prunePdfStore({ maxBytes = STORE_MAX_BYTES } = {}) {
  let names;
  try {
    names = readdirSync(pdfsDir);
  } catch {
    return 0;
  }
  const entries = [];
  for (const name of names) {
    try {
      const st = statSync(join(pdfsDir, name));
      entries.push({ name, size: st.size, at: st.mtimeMs });
    } catch {
      /* deleted concurrently */
    }
  }
  entries.sort((a, b) => b.at - a.at);

  let total = 0;
  let removed = 0;
  for (const entry of entries) {
    const staleTmp = TMP_SUFFIX.test(entry.name);
    total += entry.size;
    if (!staleTmp && total <= maxBytes) continue;
    try {
      unlinkSync(join(pdfsDir, entry.name));
      removed += 1;
    } catch {
      /* already gone */
    }
  }
  return removed;
}

export function rememberUrlPdfId(url, pdfId) {
  if (!url || !isValidPdfId(pdfId)) return;
  touchLru(urlPdfCache, url, { pdfId, at: Date.now() }, URL_CACHE_MAX);
}

export function lookupUrlPdfId(url) {
  if (!url) return null;
  const hit = getLru(urlPdfCache, url);
  if (!hit) return null;
  if (Date.now() - hit.at >= URL_TTL_MS) {
    urlPdfCache.delete(url);
    return null;
  }
  return hit.pdfId;
}

export function rememberFileStat(realPath, mtimeMs, size, pdfId) {
  if (!realPath || !isValidPdfId(pdfId)) return;
  touchLru(fileStatCache, realPath, { mtimeMs, size, pdfId }, FILE_STAT_CACHE_MAX);
}

export function lookupFileStatCache(realPath, mtimeMs, size) {
  if (!realPath) return null;
  const hit = getLru(fileStatCache, realPath);
  if (!hit) return null;
  if (hit.mtimeMs !== mtimeMs || hit.size !== size) return null;
  return hit.pdfId;
}

export function getCachedPdfExtract(pdfId, opts = {}) {
  if (!isValidPdfId(pdfId)) return null;
  const hit = getLru(parsedCache, pdfId);
  if (!hit?.extract) return null;
  const { maxPages, maxChars } = normalizePdfLimits(opts);
  if (hit.maxPages !== maxPages || hit.maxChars !== maxChars) return null;
  return hit.extract;
}

function getOrCreateEntry(key) {
  let entry = getLru(parsedCache, key);
  if (!entry) {
    entry = touchLru(
      parsedCache,
      key,
      {
        key,
        pageCount: null,
        pagesMap: new Map(),
        pageChars: null,
        metadata: undefined,
        outline: undefined,
        hasText: null,
        truncated: false,
        maxPages: null,
        maxChars: null,
        extract: null,
        pageImages: new Map(),
      },
      PARSED_CACHE_MAX,
    );
  }
  return entry;
}

function resolveSourceKey(source) {
  if (source?.pdfId && isValidPdfId(source.pdfId)) return source.pdfId;
  if (typeof source?.cacheKey === 'string' && source.cacheKey) return source.cacheKey;
  if (source?.bytes) return hashPdfBytes(source.bytes);
  return null;
}

function resolveSourceBytes(source) {
  if (source?.bytes) return source.bytes;
  if (source?.pdfId && isValidPdfId(source.pdfId)) return readStoredPdfBytes(source.pdfId);
  return null;
}

/**
 * Store raw bytes in data/pdfs/, extract text (or return cached extract for matching limits),
 * and optionally bind url / local fileKey caches.
 */
export async function ingestPdfBytes(bytes, opts = {}) {
  const { maxPages: normPages, maxChars: normChars } = normalizePdfLimits(opts);
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const pdfId = storePdfBytes(raw);

  const cached = getCachedPdfExtract(pdfId, { maxPages: normPages, maxChars: normChars });
  if (cached) {
    if (opts.url) rememberUrlPdfId(opts.url, pdfId);
    if (opts.fileStat) {
      rememberFileStat(opts.fileStat.realPath, opts.fileStat.mtimeMs, opts.fileStat.size, pdfId);
    }
    return cached;
  }

  // Always hand pdfjs a fresh copy so raw remains intact even if pdfjs transfers its ArrayBuffer.
  const out = await extractPdfText(new Uint8Array(raw), {
    maxPages: normPages,
    maxChars: normChars,
    onProgress: opts.onProgress,
    signal: opts.signal,
  });

  const entry = getOrCreateEntry(pdfId);
  entry.pageCount = out.pageCount;
  entry.pageChars = out.pageChars;
  entry.metadata = out.metadata;
  entry.outline = out.outline;
  entry.hasText = out.hasText;
  entry.truncated = out.truncated;
  entry.maxPages = normPages;
  entry.maxChars = normChars;
  for (const p of out.pages) entry.pagesMap.set(p.n, p.text);

  const result = { pdfId, ...out };
  entry.extract = result;

  if (opts.url) rememberUrlPdfId(opts.url, pdfId);
  if (opts.fileStat) {
    rememberFileStat(opts.fileStat.realPath, opts.fileStat.mtimeMs, opts.fileStat.size, pdfId);
  }
  return result;
}

/**
 * Retrieve pages [startPage..endPage] (1-based inclusive) for a cached or supplied PDF,
 * parsing only pages not already cached in memory.
 */
export async function getPdfPageRange(source, startPage, endPage, { signal } = {}) {
  const key = resolveSourceKey(source);
  if (!key) return null;

  const entry = getOrCreateEntry(key);
  const start = Math.max(1, Math.trunc(startPage));
  let end = Math.max(start, Math.trunc(endPage));
  if (entry.pageCount != null) {
    if (start > entry.pageCount) return { pageCount: entry.pageCount, pages: [] };
    end = Math.min(end, entry.pageCount);
  }

  const missing = [];
  for (let n = start; n <= end; n++) {
    if (!entry.pagesMap.has(n)) missing.push(n);
  }

  if (entry.pageCount == null || missing.length > 0) {
    const rawBytes = resolveSourceBytes(source);
    if (!rawBytes) return null;
    const nums = [];
    for (let n = start; n <= end; n++) {
      if (!entry.pagesMap.has(n)) nums.push(n);
    }
    const parsed = await extractPdfRange(new Uint8Array(rawBytes), nums, { signal });
    entry.pageCount = parsed.pageCount;
    for (const p of parsed.pages) entry.pagesMap.set(p.n, p.text);
    // Mark empty/scanned pages inside the extracted range so repeat calls do not re-open the PDF.
    const clampedEnd = Math.min(end, parsed.pageCount);
    for (const n of nums) {
      if (n <= clampedEnd && !entry.pagesMap.has(n)) entry.pagesMap.set(n, '');
    }
  }

  const clampedEnd = Math.min(end, entry.pageCount ?? end);
  const pages = [];
  for (let n = start; n <= clampedEnd; n++) {
    const text = entry.pagesMap.get(n) ?? '';
    pages.push({ n, text, chars: text.length });
  }
  return { pageCount: entry.pageCount, pages };
}

/** Retrieve document metadata, outline/TOC, and per-page character stats when known. */
export async function getPdfOutline(source, { signal } = {}) {
  const key = resolveSourceKey(source);
  if (!key) return null;

  const entry = getOrCreateEntry(key);
  if (entry.pageCount != null && entry.metadata !== undefined && entry.outline !== undefined) {
    return {
      pageCount: entry.pageCount,
      metadata: entry.metadata,
      outline: entry.outline,
      pageChars: entry.pageChars,
      hasText: entry.hasText,
      truncated: entry.truncated,
    };
  }

  const rawBytes = resolveSourceBytes(source);
  if (!rawBytes) return null;
  const info = await inspectPdfStructure(new Uint8Array(rawBytes), { signal });
  entry.pageCount = info.pageCount;
  entry.metadata = info.metadata;
  entry.outline = info.outline;
  return {
    pageCount: info.pageCount,
    metadata: info.metadata,
    outline: info.outline,
    pageChars: entry.pageChars,
    hasText: entry.hasText,
    truncated: entry.truncated,
  };
}

/** Render one PDF page as a JPEG data URL for visual inspection. */
export async function renderCachedPdfPage(source, pageNum, opts = {}) {
  const rawBytes = resolveSourceBytes(source);
  if (!rawBytes) return null;
  return renderPdfPage(new Uint8Array(rawBytes), pageNum, opts);
}

/** Extract and cache embedded raster image refs (`base64_encoded_image://<hash>`) for one page. */
export async function getPdfPageImages(source, pageNum, opts = {}) {
  const key = resolveSourceKey(source);
  if (!key) return [];
  const entry = getOrCreateEntry(key);
  if (entry.pageImages.has(pageNum)) return entry.pageImages.get(pageNum);

  const rawBytes = resolveSourceBytes(source);
  if (!rawBytes) return [];
  const imgs = await extractPdfPageImages(new Uint8Array(rawBytes), pageNum, {
    ...opts,
    storeImage: storeImageBuffer,
  });
  entry.pageImages.set(pageNum, imgs);
  return imgs;
}
