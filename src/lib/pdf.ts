/**
 * PDF support.
 *
 * The browser renders PDFs in its own embedded viewer (pdf.js in a chrome-extension),
 * so the page exposes no readable DOM and `scripting.executeScript` cannot get in.
 * Reading one therefore means: extension fetches bytes with the user's cookies → local backend parses.
 *
 * Split: this file downloads/probes bytes (the browser has the cookies) and asks the backend
 * for cached parsing and lazy per-page reads.
 */
import { t, tError } from '@/lib/i18n';
import { normalizeUrl } from '@/lib/settings';

export interface PdfOutlineItem {
  title: string;
  page: number | null;
  level: number;
}

export interface PdfMetadata {
  title?: string;
  author?: string;
  subject?: string;
  creator?: string;
  creationDate?: string;
}

/** What the backend's /pdf returns */
export interface PdfExtract {
  pdfId?: string;
  pageCount: number;
  chars: number;
  truncated: boolean;
  hasText?: boolean;
  text: string;
  pageChars?: number[];
  metadata?: PdfMetadata;
  outline?: PdfOutlineItem[];
}

export class PdfReadError extends Error {
  /** Stable code lets the caller distinguish "not actually a PDF" from a transient read failure */
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_RAW_LABEL = '64 MB';

const PDF_FETCH_TIMEOUT_MS = 30_000;
const PDF_PROBE_TIMEOUT_MS = 5_000;
const PDF_BACKEND_TIMEOUT_MS = 120_000;
const TAB_CACHE_MAX = 8;
const TAB_CACHE_TTL_MS = 10 * 60_000;

const tabPdfCache = new Map<string, { at: number; value: PdfExtract }>();

function getCachedTabPdf(key: string): PdfExtract | null {
  const hit = tabPdfCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= TAB_CACHE_TTL_MS) {
    tabPdfCache.delete(key);
    return null;
  }
  tabPdfCache.delete(key);
  tabPdfCache.set(key, hit);
  return hit.value;
}

function setCachedTabPdf(key: string, value: PdfExtract): void {
  if (tabPdfCache.has(key)) tabPdfCache.delete(key);
  tabPdfCache.set(key, { at: Date.now(), value });
  while (tabPdfCache.size > TAB_CACHE_MAX) {
    const oldest = tabPdfCache.keys().next().value;
    if (oldest !== undefined) tabPdfCache.delete(oldest);
  }
}

/** AbortSignal.timeout() rejects with a DOMException named TimeoutError */
function isTimeout(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: string }).name === 'TimeoutError';
}

function tooBig(size: string): PdfReadError {
  return new PdfReadError(t('page.failure.pdfTooBig', { size, limit: MAX_RAW_LABEL }));
}

/** Read a response body without ever buffering more than MAX_BYTES; content-length only shortcuts the common case. */
async function readCappedBody(res: Response): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BYTES) {
    await res.body?.cancel().catch(() => {});
    throw tooBig(`${Math.round(declared / 1024 / 1024)} MB`);
  }

  if (!res.body) {
    throw new PdfReadError(t('page.failure.pdfFetch', { message: 'empty response' }), 'pdf.fetch');
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw tooBig(`${Math.round(total / 1024 / 1024)} MB`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** The backend token is optional, but when configured every endpoint (including /pdf) requires it */
function tokenHeader(token?: string): Record<string, string> {
  const value = token?.trim();
  return value ? { Authorization: `Bearer ${value}` } : {};
}

/** Strong PDF URL signal (.pdf extension or explicit pdf download query param). */
export function looksLikePdfUrl(url?: string): boolean {
  if (!url) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const path = u.pathname.toLowerCase();
  if (path.endsWith('.pdf')) return true;
  return /(^|[?&])(format|type|download)=pdf/.test(u.search.toLowerCase());
}

/** Soft PDF hint (arXiv /pdf/... paths or tab title ending with .pdf); falls back if bytes are HTML. */
export function looksLikePdfHint(url?: string, title?: string): boolean {
  if (/\.pdf\s*$/i.test((title ?? '').trim())) return true;
  if (!url) return false;
  try {
    const u = new URL(url);
    return /\/pdf(?:\/|$)/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** Lightweight header/magic probe for extensionless PDF routes when DOM scripting fails or yields empty. */
export async function probePdfUrl(url: string): Promise<boolean> {
  if (!/^https?:/i.test(url)) return false;
  try {
    const head = await fetch(url, {
      method: 'HEAD',
      credentials: 'include',
      signal: AbortSignal.timeout(PDF_PROBE_TIMEOUT_MS),
    });
    if (head.ok) {
      const ct = (head.headers.get('content-type') ?? '').toLowerCase();
      if (ct.includes('application/pdf')) return true;
      if (ct.includes('text/html') || ct.includes('application/xhtml')) return false;
    }
    if (head.status !== 405 && head.status !== 501 && head.ok) return false;
  } catch {
    /* some servers block HEAD; fall through to tiny ranged GET */
  }

  try {
    const ranged = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Range: 'bytes=0-4' },
      signal: AbortSignal.timeout(PDF_PROBE_TIMEOUT_MS),
    });
    if (!ranged.ok) {
      await ranged.body?.cancel().catch(() => {});
      return false;
    }
    const ct = (ranged.headers.get('content-type') ?? '').toLowerCase();
    if (ct.includes('application/pdf')) {
      await ranged.body?.cancel().catch(() => {});
      return true;
    }
    const reader = ranged.body?.getReader();
    if (!reader) return false;
    try {
      const { value } = await reader.read();
      if (!value || value.byteLength < 5) return false;
      return String.fromCharCode(...value.subarray(0, 5)) === '%PDF-';
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch {
    return false;
  }
}

/** Derive backend path relative to the configured base, dropping any query/hash. */
function backendPath(backendUrl: string, path: string): string {
  try {
    const u = new URL(backendUrl);
    u.search = '';
    u.hash = '';
    u.pathname = `${u.pathname.replace(/\/+$/, '')}${path}`;
    return u.toString();
  } catch {
    return `${backendUrl.replace(/\/+$/, '')}${path}`;
  }
}

/**
 * Local file:// PDF: extension fetch does not support file:// (even with "Allow access to file URLs" on),
 * so pass the path to the backend and let it read the disk (the backend caches by mtime+size).
 */
async function readLocalPdf(fileUrl: string, backendUrl: string, token?: string): Promise<PdfExtract> {
  const endpoint = backendPath(backendUrl, '/pdf');
  let parsed: Response;
  try {
    parsed = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...tokenHeader(token) },
      body: JSON.stringify({ fileUrl }),
      signal: AbortSignal.timeout(PDF_BACKEND_TIMEOUT_MS),
    });
  } catch (err) {
    if (isTimeout(err)) throw new PdfReadError(t('page.failure.pdfTimeout'), 'pdf.timeout');
    throw new PdfReadError(
      t('error.unreachable', { baseUrl: backendUrl }) + ` (${err instanceof Error ? err.message : String(err)})`,
      'pdf.unreachable',
    );
  }
  if (!parsed.ok) throw await pdfHttpError(parsed);
  return finishPdf(parsed);
}

/** Fetch the current tab's PDF bytes and send raw binary to the backend for cached parsing. */
export async function readPdfFromTab(
  url: string,
  backendUrl: string,
  token?: string,
  opts?: { force?: boolean },
): Promise<PdfExtract> {
  if (url.startsWith('file://')) return readLocalPdf(url, backendUrl, token);

  const cacheKey = `${normalizeUrl(url)}|${backendPath(backendUrl, '/pdf')}`;
  if (!opts?.force) {
    const hit = getCachedTabPdf(cacheKey);
    if (hit) return hit;
  }

  let res: Response;
  try {
    res = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(PDF_FETCH_TIMEOUT_MS) });
  } catch (err) {
    if (isTimeout(err)) throw new PdfReadError(t('page.failure.pdfTimeout'), 'pdf.timeout');
    throw new PdfReadError(
      t('page.failure.pdfFetch', { message: err instanceof Error ? err.message : String(err) }),
      'pdf.fetch',
    );
  }
  if (!res.ok) {
    throw new PdfReadError(t('page.failure.pdfFetch', { message: `HTTP ${res.status}` }), 'pdf.fetch');
  }

  const buf = await readCappedBody(res);
  // Some sites wrap the PDF behind a login page or viewer HTML, so fall back cleanly when not %PDF-.
  const head = String.fromCharCode(...buf.subarray(0, 5));
  if (head !== '%PDF-') {
    throw new PdfReadError(t('page.failure.pdfNotPdf'), 'pdf.not_pdf');
  }

  const endpointUrl = new URL(backendPath(backendUrl, '/pdf'));
  endpointUrl.searchParams.set('url', normalizeUrl(url));

  let parsed: Response;
  try {
    parsed = await fetch(endpointUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf', ...tokenHeader(token) },
      body: new Blob([new Uint8Array(buf)], { type: 'application/pdf' }),
      signal: AbortSignal.timeout(PDF_BACKEND_TIMEOUT_MS),
    });
  } catch (err) {
    if (isTimeout(err)) throw new PdfReadError(t('page.failure.pdfTimeout'), 'pdf.timeout');
    throw new PdfReadError(
      t('error.unreachable', { baseUrl: backendUrl }) + ` (${err instanceof Error ? err.message : String(err)})`,
      'pdf.unreachable',
    );
  }

  if (!parsed.ok) throw await pdfHttpError(parsed);

  const out = await finishPdf(parsed);
  setCachedTabPdf(cacheKey, out);
  return out;
}

/** Lazy fetch of one page's text for the side panel reader when a truncated PDF is paged past preloaded pages. */
export async function fetchPdfPageText(
  backendUrl: string,
  token: string | undefined,
  pdfId: string,
  page: number,
): Promise<{ page: number; pageCount: number; text: string; chars: number }> {
  const endpoint = backendPath(backendUrl, `/pdf/${encodeURIComponent(pdfId)}/page/${page}`);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'GET',
      headers: tokenHeader(token),
      signal: AbortSignal.timeout(PDF_FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    if (isTimeout(err)) throw new PdfReadError(t('page.failure.pdfTimeout'), 'pdf.timeout');
    throw new PdfReadError(
      t('error.unreachable', { baseUrl: backendUrl }) + ` (${err instanceof Error ? err.message : String(err)})`,
      'pdf.unreachable',
    );
  }
  if (!res.ok) throw await pdfHttpError(res);
  return (await res.json()) as { page: number; pageCount: number; text: string; chars: number };
}

/** Turn the backend's /pdf 4xx/5xx into readable text */
async function pdfHttpError(parsed: Response): Promise<PdfReadError> {
  let detail = `HTTP ${parsed.status}`;
  let code: string | undefined;
  let params: Record<string, string | number> | undefined;
  try {
    const body = (await parsed.json()) as {
      message?: string;
      error?: string;
      code?: string;
      params?: Record<string, string | number>;
    };
    code = body.code;
    params = body.params;
    detail = body.message ?? body.error ?? detail;
  } catch {
    /* backend sent no JSON: keep the status code */
  }
  return new PdfReadError(t('page.failure.pdfParse', { message: tError(code, params, detail) }), code);
}

/** Validate the /pdf response and normalize hasText (scanned PDFs are allowed through). */
async function finishPdf(parsed: Response): Promise<PdfExtract> {
  const out = (await parsed.json()) as PdfExtract;
  return {
    ...out,
    text: out.text ?? '',
    hasText: typeof out.hasText === 'boolean' ? out.hasText : Boolean(out.text?.trim()),
  };
}
