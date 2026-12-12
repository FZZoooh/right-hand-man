import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMAGE_REF_SCHEME, MAX_IMAGE_BYTES, replaceInlineImages, sniffImageMime, storedImageBytes } from './images.mjs';
import { assertPublicHttpUrl, fetchPublic, readBodyCapped } from './net.mjs';
import { proxyFetch } from './proxy.mjs';
import { PdfError } from './pdf.mjs';
import {
  getCachedPdfExtract,
  getPdfOutline,
  getPdfPageImages,
  getPdfPageRange,
  ingestPdfBytes,
  lookupUrlPdfId,
  MAX_PDF_BYTES,
  readStoredPdfBytes,
  renderCachedPdfPage,
} from './pdf-store.mjs';
import { decodeText, findParagraphs } from './text.mjs';
import { withV1 } from './upstream.mjs';
import { suggestName, WorkspaceError } from './workspace.mjs';
import { logError } from './log.mjs';
import { t } from './i18n/index.mjs';

export const RESULT_CAP = 8000;

/** Tool definitions conforming to OpenAI function calling specifications */
export const TOOL_SPECS = [
  {
    type: 'function',
    function: {
      name: 'read_page',
      description:
        'Reads markdown content from the active browser tab. ' +
        'Supports offset/limit pagination for long documents, and keyword search via query. ' +
        'Set scope="viewport" to read only the currently visible screen area (web pages only). ' +
        'Set scope="outline" for document headings (web) or metadata, table of contents, and per-page sizes (PDF). ' +
        'For PDFs, pass page_start/page_end (1-based) to read specific pages, or use render_pdf_page for visual inspection.',
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['page', 'viewport', 'outline'],
            description: 'Optional. "page" for full text (default); "viewport" for visible area (web only); "outline" for headings/TOC.',
          },
          page_start: { type: 'integer', description: 'Optional (PDF only). 1-based starting page number.' },
          page_end: { type: 'integer', description: 'Optional (PDF only). 1-based ending page number (inclusive, max 20 pages).' },
          query: {
            type: 'string',
            description: 'Optional. Keyword filter; returns only matching paragraphs.',
          },
          offset: { type: 'integer', description: 'Optional. Zero-based character offset (default: 0).' },
          limit: { type: 'integer', description: 'Optional. Maximum characters to read (default: 4000, max: 8000).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Reads the extracted text of a document the user attached to this conversation (PDF, Word, Excel, ' +
        'PowerPoint or plain text). Identify it by the file_id from its <attachment> tag. ' +
        'Supports offset/limit pagination, keyword search via query, plus scope="outline" and page_start/page_end for PDFs. ' +
        'Images are already in the user message.',
      parameters: {
        type: 'object',
        properties: {
          file_id: { type: 'string', description: 'The file_id attribute of the <attachment> tag.' },
          scope: {
            type: 'string',
            enum: ['content', 'outline'],
            description: 'Optional (PDF only). "outline" returns metadata, TOC, and per-page character counts.',
          },
          page_start: { type: 'integer', description: 'Optional (PDF only). 1-based starting page number.' },
          page_end: { type: 'integer', description: 'Optional (PDF only). 1-based ending page number (inclusive, max 20 pages).' },
          query: {
            type: 'string',
            description: 'Optional. Keyword filter; returns only matching paragraphs.',
          },
          offset: { type: 'integer', description: 'Optional. Zero-based character offset (default: 0).' },
          limit: { type: 'integer', description: 'Optional. Maximum characters to read (default: 4000, max: 8000).' },
        },
        required: ['file_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'copy_attachment',
      description:
        'Copies a plain-text file the user attached (txt, md, code, CSV, JSON etc.) into this conversation ' +
        'workspace, converted to UTF-8, so it can be edited with edit_file and delivered as a downloadable ' +
        'artifact. Identify it by the file_id from its <attachment> tag. Binary attachments (PDF, Word, ' +
        'Excel, PowerPoint, images) cannot be copied — read those with read_file instead. Same limits as write_file.',
      parameters: {
        type: 'object',
        properties: {
          file_id: { type: 'string', description: 'The file_id attribute of the <attachment> tag.' },
          name: {
            type: 'string',
            description: 'Optional flat filename with a text extension; defaults to the attachment name (adapted if needed).',
          },
          overwrite: { type: 'boolean', description: 'Optional; default false. Explicitly allow replacing an existing workspace file.' },
        },
        required: ['file_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'Lists names, UTF-8 byte sizes and modification times of the text files in this conversation ' +
        'workspace. No paths or folders.',
      parameters: {
        type: 'object',
        properties: {
          offset: { type: 'integer', description: 'Optional zero-based file offset (default: 0).' },
          limit: { type: 'integer', description: 'Optional number of files (default: 20, max: 20).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_workspace_file',
      description: 'Reads a generated text file in this conversation workspace by filename, not a path. Supports query and offset/limit pagination. Use read_file for user attachments instead.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Flat filename including a text extension, e.g. report.md.' },
          query: { type: 'string', description: 'Optional keyword search.' },
          offset: { type: 'integer', description: 'Optional zero-based character offset (default: 0).' },
          limit: { type: 'integer', description: 'Optional character limit (default: 4000, max: 8000).' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Creates a UTF-8 text file in this conversation workspace. Set overwrite=true to replace an existing file. Only flat filenames and text formats (txt, md, html, code, JSON, CSV etc.) are allowed; no paths, folders, binaries or Office files. Max 1 MiB/file, 100 files and 10 MiB/workspace. Never executes code.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Flat filename including a supported text extension.' },
          content: { type: 'string', description: 'Complete UTF-8 text content; may be empty.' },
          overwrite: { type: 'boolean', description: 'Optional; default false. Explicitly allow replacing an existing file.' },
        },
        required: ['name', 'content'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Edits a workspace text file by exact literal replacement. old_text must be nonempty and match exactly once unless replace_all=true. No shell, paths, directories or execution.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Flat filename of an existing workspace text file.' },
          old_text: { type: 'string', description: 'Exact nonempty text to replace.' },
          new_text: { type: 'string', description: 'Replacement text; may be empty to remove the match.' },
          replace_all: { type: 'boolean', description: 'Optional; default false. Replace all occurrences.' },
        },
        required: ['name', 'old_text', 'new_text'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'copy_file',
      description:
        'Duplicates a text file in this conversation workspace under a new flat filename, leaving the ' +
        'original untouched. Without new_name the copy is named like "report (2).md". Same limits as ' +
        'write_file. Use copy_attachment to bring a user attachment into the workspace.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Flat filename of the existing workspace file to duplicate.' },
          new_name: { type: 'string', description: 'Optional flat filename for the copy; defaults to "name (2)" with the same extension.' },
          overwrite: { type: 'boolean', description: 'Optional; default false. Explicitly allow replacing an existing file when new_name is given.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'screenshot',
      description:
        'Captures the visible browser viewport as an image. ' +
        'Recommended for charts, layouts, UI elements, or scanned documents. ' +
        'Note: Captures the viewport state at the time the request was initiated.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'render_pdf_page',
      description:
        'Renders a specific 1-based page of a PDF (active PDF tab, attached PDF via file_id, or PDF link via url) ' +
        'as an image. Use it to inspect figures, charts, math formulas, complex tables, or scanned pages.',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer', description: '1-based page number to render.' },
          source: {
            type: 'string',
            enum: ['page', 'attachment', 'url'],
            description: 'Optional PDF source. Inferred automatically when file_id or url is provided.',
          },
          file_id: { type: 'string', description: 'Attachment file_id when rendering an attached PDF.' },
          url: { type: 'string', description: 'Public HTTP/HTTPS URL when rendering a PDF URL.' },
          scale: { type: 'number', description: 'Optional render scale between 0.75 and 2.5 (default: 1.5).' },
        },
        required: ['page'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'view_image',
      description:
        'Opens one image and shows it to you. Extracted text replaces inline base64 images with a ' +
        'base64_encoded_image://<hash> reference; pass that reference, a local path or file: URL, or an ' +
        'http(s) image URL. Use it whenever the answer depends on what an image shows.',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description:
              'A base64_encoded_image://<hash> reference, a local file path or file: URL, or an http(s) URL.',
          },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Performs a web search for real-time, external, or reference information. ' +
        'Supports standard search operators (site:, -site:, lang:, after:, before:, and exact quotes).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query string (1-128 characters).' },
          count: { type: 'integer', description: 'Result count (1-10, default: 5).' },
          need_content: {
            type: 'boolean',
            description: 'Whether to include full page content in results. Default is false; prefer fetch_url for full text.',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description:
        'Fetches and parses a web page or PDF document by URL, returning Markdown text. ' +
        'For PDF URLs, also supports scope="outline", page_start/page_end, query, and offset/limit.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Target HTTP/HTTPS URL.' },
          scope: {
            type: 'string',
            enum: ['content', 'outline'],
            description: 'Optional (PDF only). "outline" returns metadata, TOC, and per-page character counts.',
          },
          page_start: { type: 'integer', description: 'Optional (PDF only). 1-based starting page number.' },
          page_end: { type: 'integer', description: 'Optional (PDF only). 1-based ending page number (inclusive, max 20 pages).' },
          query: { type: 'string', description: 'Optional (PDF only). Keyword filter returning matching paragraphs.' },
          offset: { type: 'integer', description: 'Optional (PDF only). Zero-based character offset (default: 0).' },
          limit: { type: 'integer', description: 'Optional (PDF only). Maximum characters to read (default: 4000, max: 8000).' },
        },
        required: ['url'],
      },
    },
  },
];

/** Flattened tool definitions for Responses API compatibility */
export const RESPONSES_TOOLS = TOOL_SPECS.map((t) => ({
  type: 'function',
  name: t.function.name,
  description: t.function.description,
  parameters: t.function.parameters,
}));

/**
 * Dispatches and executes a tool invocation.
 * @returns {Promise<{ text: string, label: string, detail: string, failed?: boolean, imageData?: string }>}
 */
export async function runTool(name, args, ctx) {
  switch (name) {
    case 'read_page':
      return readPage(args, ctx);
    case 'read_file':
      return readFile(args, ctx);
    case 'copy_attachment':
      return copyAttachment(args, ctx);
    case 'list_files':
    case 'read_workspace_file':
    case 'write_file':
    case 'edit_file':
      return workspaceTool(name, args, ctx);
    case 'copy_file':
      return copyWorkspaceFile(args, ctx);
    case 'web_search':
      return webSearch(args, ctx);
    case 'fetch_url':
      return fetchUrl(args, ctx);
    case 'screenshot':
      return screenshot(args, ctx);
    case 'render_pdf_page':
      return renderPdfPageTool(args, ctx);
    case 'view_image':
      return viewImage(args, ctx);
    default:
      return {
        text: untrusted('source="tool_error"', `Unknown tool "${name}". Supported tools: ${RESPONSES_TOOLS.map((tool) => tool.name).join(', ')}.`),
        label: name,
        detail: 'Unknown tool',
        failed: true,
      };
  }
}

const WORKSPACE_LABELS = {
  list_files: 'List Files',
  read_workspace_file: 'Read File',
  write_file: 'Write File',
  edit_file: 'Edit File',
};

/** Success texts end with the same instruction so the model renders the downloadable card the same way. */
function artifactHint(name) {
  return 'To show a downloadable card, put ' +
    `<artifact name="${name}"/>` +
    ' on its own line in your answer, outside code fences. The card always reads the current file contents.';
}

/** Workspace failures share one shape: a short model-facing reason, details only in the log. */
function workspaceFailure(err, label, tool) {
  if (!(err instanceof WorkspaceError)) logError('workspace_tool', err, { tool });
  return {
    text: untrusted('source="workspace"', err instanceof WorkspaceError
      ? `${err.code}: ${t(`error.${err.code}`, undefined, 'en-US')}`
      : 'Workspace operation failed.'),
    label,
    failed: true,
  };
}

function workspaceTool(name, args, { workspace }) {
  const label = WORKSPACE_LABELS[name];
  const envelope = (text) => untrusted('source="workspace"', text);
  try {
    if (name === 'list_files') {
      const files = workspace.list();
      const offset = Number.isInteger(args?.offset) ? Math.min(files.length, Math.max(0, args.offset)) : 0;
      const limit = Number.isInteger(args?.limit) ? Math.min(20, Math.max(1, args.limit)) : 20;
      const shown = files.slice(offset, offset + limit);
      const next = offset + shown.length;
      return {
        text: envelope(JSON.stringify({ files: shown, total: files.length, next_offset: next < files.length ? next : null })),
        label,
        detail: `${files.length} files`,
      };
    }
    if (name === 'read_workspace_file') {
      const body = workspace.read(args?.name);
      const out = readBody(args, { body, noun: 'file', suffix: '', label, envelope });
      return { ...out, detail: `${args.name}: ${out.detail}` };
    }
    if ((args?.overwrite !== undefined && typeof args.overwrite !== 'boolean') ||
        (args?.replace_all !== undefined && typeof args.replace_all !== 'boolean')) {
      return { text: envelope('Boolean options must be true or false.'), label, failed: true };
    }
    const file = name === 'write_file'
      ? workspace.write(args?.name, args?.content, { overwrite: args?.overwrite ?? false })
      : workspace.edit(args?.name, args?.old_text, args?.new_text, { replaceAll: args?.replace_all ?? false });
    return {
      text: envelope(`${JSON.stringify(file)}\nFile saved. ${artifactHint(file.name)}`),
      label,
      detail: file.name,
    };
  } catch (err) {
    return workspaceFailure(err, label, name);
  }
}

/* ---------------- screenshot ---------------- */

function screenshot(_args, { page }) {
  if (!page?.screenshot) {
    return {
      text: 'Screenshot capture unavailable for this tab (browser internal page or permissions denied). Fall back to read_page.',
      label: 'Screenshot',
      detail: 'Capture unavailable',
      failed: true,
    };
  }

  return {
    // The caption is ours, but it travels with page pixels; keep every tool result in the same envelope.
    text: untrusted('source="screenshot"', 'Viewport screenshot attached. Answer directly based on the visual content without unnecessary preamble.'),
    label: 'Screenshot',
    detail: `${page.screenshotWidth ?? '?'}x${page.screenshotHeight ?? '?'} px`,
    imageData: page.screenshot,
  };
}

/* ---------------- view_image ---------------- */

const VIEW_IMAGE_LABEL = 'View Image';

/**
 * Resolves whatever identifies an image — an inline reference from extracted text, a path on this
 * machine, or a public URL — and hands the pixels to the model in the same shape screenshot uses.
 */
async function viewImage(args, { signal }) {
  const raw = typeof args?.url === 'string' ? args.url.trim() : '';
  const refuse = (text, detail = raw) => ({
    text: untrusted('source="image"', text),
    label: VIEW_IMAGE_LABEL,
    detail,
    failed: true,
  });
  if (!raw) {
    return refuse(
      'url is required: a base64_encoded_image://<hash> reference, a local file path or file: URL, or an http(s) URL.',
      'Missing url',
    );
  }

  let bytes;
  if (raw.toLowerCase().startsWith(IMAGE_REF_SCHEME)) {
    // A Markdown image may carry a title (`![a](ref "caption")`); the hash is the first token.
    const hash = raw.slice(IMAGE_REF_SCHEME.length).trim().split(/\s+/)[0];
    bytes = storedImageBytes(hash);
    if (!bytes) {
      return refuse(
        `No stored image for ${IMAGE_REF_SCHEME}${hash}. The reference may have expired, or it was never produced by ` +
          'this backend; re-read the source with read_page/read_file, or pass the image URL instead.',
        hash || 'Empty reference',
      );
    }
  } else if (/^https?:\/\//i.test(raw)) {
    try {
      bytes = await fetchImageBytes(raw, signal);
    } catch (err) {
      // Never turn the user's Stop into a failed-but-finished tool call.
      if (signal?.aborted) throw err;
      return refuse(err instanceof ToolError ? err.message : 'Unable to fetch this image.');
    }
  } else {
    try {
      bytes = readLocalImageBytes(raw);
    } catch (err) {
      return refuse(err instanceof ToolError ? err.message : 'Unable to read this local file.');
    }
  }

  const mime = sniffImageMime(bytes);
  if (!mime) {
    return refuse('That is not a viewable image: only PNG, JPEG, WebP and GIF are supported, and nothing was displayed.', 'Not an image');
  }
  return {
    text: untrusted(
      `source="image" url="${escapeAttr(raw)}"`,
      'Image attached. Base your answer on what it shows; do not describe how it was loaded.',
    ),
    label: VIEW_IMAGE_LABEL,
    detail: `${mime.slice('image/'.length).toUpperCase()}, ${Math.max(1, Math.round(bytes.length / 1024))} KB`,
    imageData: `data:${mime};base64,${bytes.toString('base64')}`,
  };
}

async function fetchImageBytes(url, signal) {
  try {
    await assertPublicHttpUrl(url);
  } catch (err) {
    throw new ToolError(400, `URL not allowed: ${err?.message ?? err}`);
  }
  const timeout = AbortSignal.timeout(30_000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res;
  try {
    res = await fetchPublic(url, { headers: { Accept: 'image/*' }, signal: stop });
  } catch (err) {
    if (timeout.aborted) throw new ToolError(504, 'Fetching the image timed out after 30s');
    throw err;
  }
  if (!res.ok) throw new ToolError(res.status, `Failed to fetch the image: HTTP ${res.status}`);
  return readBodyCapped(res, MAX_IMAGE_BYTES);
}

/**
 * Local files are the deliberate personal-use boundary this repo already has for POST /pdf: the
 * token-gated backend reads any readable path on this machine. The model only ever gets image bytes
 * back (a non-image is refused above), so a prompt-injected request cannot dump a text file, and
 * UNC/device paths stay out.
 */
function readLocalImageBytes(raw) {
  let path;
  if (/^file:/i.test(raw)) {
    try {
      path = fileURLToPath(raw);
    } catch {
      throw new ToolError(400, 'Not a valid local file URL.');
    }
  } else {
    path = raw;
  }
  if (/^[\\/]{2}/.test(path)) throw new ToolError(400, 'UNC and device paths are not allowed.');

  // A relative path resolves against the backend process, which is where the user started it.
  let real;
  try {
    real = realpathSync(resolve(path));
  } catch {
    throw new ToolError(400, 'No readable file at that path.');
  }
  // Re-check after realpath: a local symlink must not turn into a UNC/device path.
  if (/^[\\/]{2}/.test(real)) throw new ToolError(400, 'UNC and device paths are not allowed.');
  let info;
  try {
    info = statSync(real);
  } catch {
    throw new ToolError(400, 'No readable file at that path.');
  }
  if (!info.isFile()) throw new ToolError(400, 'That path is not a regular file.');
  if (info.size > MAX_IMAGE_BYTES) {
    throw new ToolError(413, `The file is larger than ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB.`);
  }
  try {
    return readFileSync(real);
  } catch {
    throw new ToolError(400, 'Unable to read that local file.');
  }
}

/* ---------------- PDF helpers ---------------- */

const MAX_PDF_PAGE_SPAN = 20;
const PDF_BATCH_SCAN = 20;

function parseMarkdownPages(body, knownTotal) {
  const pagesMap = new Map();
  const re = /^### Page (\d+)\s*$/gm;
  const markers = [];
  for (const m of body.matchAll(re)) {
    markers.push({ n: Number(m[1]), index: m.index ?? 0, headerLen: m[0].length });
  }
  if (!markers.length) {
    if (body.trim()) pagesMap.set(1, body.trim());
    return { pagesMap, pageCount: knownTotal || (body.trim() ? 1 : 0) };
  }
  let maxPage = knownTotal || 0;
  for (let i = 0; i < markers.length; i++) {
    const cur = markers[i];
    const next = markers[i + 1];
    const text = body.slice(cur.index + cur.headerLen, next ? next.index : body.length).trim();
    pagesMap.set(cur.n, text);
    if (cur.n > maxPage) maxPage = cur.n;
  }
  return { pagesMap, pageCount: maxPage };
}

function formatOutlineText({ pageCount, metadata, outline, pageChars, truncated, pagesMap, renderHint }) {
  const lines = [`Total pages: ${pageCount || '?'}`];
  if (truncated) {
    lines.push('Initial extract was truncated; remaining pages can be read with page_start/page_end or searched with query.');
  }

  if (metadata && typeof metadata === 'object') {
    const metaLines = [];
    if (metadata.title) metaLines.push(`Title: ${metadata.title}`);
    if (metadata.author) metaLines.push(`Author: ${metadata.author}`);
    if (metadata.subject) metaLines.push(`Subject: ${metadata.subject}`);
    if (metadata.creator) metaLines.push(`Creator: ${metadata.creator}`);
    if (metadata.creationDate) metaLines.push(`Created: ${metadata.creationDate}`);
    if (metaLines.length) lines.push('', 'Metadata:', ...metaLines);
  }

  if (Array.isArray(outline) && outline.length) {
    lines.push('', `Outline (${outline.length} entries):`);
    for (const item of outline.slice(0, 120)) {
      const indent = '  '.repeat(Math.max(0, (item.level || 1) - 1));
      const pg = item.page != null ? ` (p. ${item.page})` : '';
      lines.push(`${indent}- ${item.title}${pg}`);
    }
    if (outline.length > 120) lines.push(`... (${outline.length - 120} more outline entries)`);
  } else {
    lines.push('', 'Outline: none embedded.');
  }

  // Summarize per-page char counts so the model spots scanned (0-char) or dense pages quickly.
  const counts = [];
  if (Array.isArray(pageChars) && pageChars.length) {
    for (let i = 0; i < pageChars.length; i++) counts.push({ n: i + 1, chars: pageChars[i] });
  } else if (pagesMap?.size) {
    for (const [n, text] of [...pagesMap.entries()].sort((a, b) => a[0] - b[0])) {
      counts.push({ n, chars: text.length });
    }
  }

  if (counts.length) {
    const emptyPages = counts.filter((c) => c.chars === 0).map((c) => c.n);
    if (counts.length <= 40) {
      const summary = counts
        .map((c) => (c.chars === 0 ? `p.${c.n}: 0 chars (no text layer)` : `p.${c.n}: ${c.chars} chars`))
        .join(', ');
      lines.push('', `Per-page text: ${summary}`);
    } else {
      lines.push(
        '',
        `Extracted text summary: ${counts.length} of ${pageCount} pages pre-indexed.`,
      );
      if (emptyPages.length) {
        lines.push(`Pages with no text layer (${emptyPages.length}): ${emptyPages.slice(0, 30).join(', ')}${emptyPages.length > 30 ? '…' : ''}`);
      }
    }
    if (emptyPages.length === counts.length && renderHint) {
      lines.push('', renderHint);
    }
  } else if (pageCount > 0 && renderHint) {
    lines.push('', `No extractable text layer found. ${renderHint}`);
  }

  return lines.join('\n');
}

function formatWebOutline(body) {
  const headings = [];
  for (const m of body.matchAll(/^(#{1,6})\s+(.+?)\s*$/gm)) {
    headings.push(`${'  '.repeat(m[1].length - 1)}- ${m[2]}`);
    if (headings.length >= 80) break;
  }
  if (!headings.length) return `No section headings found (${body.length} chars).`;
  return `Page outline (${headings.length} headings):\n\n${headings.join('\n')}`;
}

async function readPdfOutlineResult({ source, body, knownTotal, label, detail, envelope, renderHint, signal }) {
  let info = null;
  if (source) {
    try {
      info = await getPdfOutline(source, { signal });
    } catch (err) {
      if (signal?.aborted || err?.code === 'cancelled') throw err;
    }
  }
  const parsed = parseMarkdownPages(body, knownTotal || info?.pageCount || 0);
  const text = formatOutlineText({
    pageCount: info?.pageCount || parsed.pageCount || knownTotal || 0,
    metadata: info?.metadata ?? {},
    outline: info?.outline ?? [],
    pageChars: info?.pageChars ?? null,
    truncated: info?.truncated ?? false,
    pagesMap: parsed.pagesMap,
    renderHint,
  });
  return { text: envelope(text), label, detail };
}

function hasExplicitPageRange(args) {
  return Number.isFinite(args?.page_start) || Number.isFinite(args?.page_end);
}

async function readPdfPageRangeResult({
  args,
  source,
  body,
  knownTotal,
  label,
  envelope,
  renderTargetHint,
  signal,
}) {
  const rawStart = Number.isFinite(args?.page_start) ? Math.trunc(args.page_start) : Math.trunc(args.page_end);
  const rawEnd = Number.isFinite(args?.page_end) ? Math.trunc(args.page_end) : rawStart;
  if (rawStart < 1 || rawEnd < rawStart) {
    return {
      text: envelope('Invalid page range: page_start and page_end must be positive integers with page_end >= page_start.'),
      label,
      detail: 'Invalid page range',
      failed: true,
    };
  }
  const clamped = rawEnd - rawStart + 1 > MAX_PDF_PAGE_SPAN;
  const start = rawStart;
  const end = clamped ? start + MAX_PDF_PAGE_SPAN - 1 : rawEnd;

  let pageCount = knownTotal || 0;
  let pages = [];

  if (source) {
    try {
      const range = await getPdfPageRange(source, start, end, { signal });
      if (range) {
        pageCount = range.pageCount;
        pages = range.pages;
      }
    } catch (err) {
      if (signal?.aborted || err?.code === 'cancelled') throw err;
    }
  }

  if (!pages.length) {
    const parsed = parseMarkdownPages(body, pageCount);
    pageCount = pageCount || parsed.pageCount;
    if (start <= pageCount) {
      const limitEnd = Math.min(end, pageCount);
      for (let n = start; n <= limitEnd; n++) {
        const text = parsed.pagesMap.get(n) ?? '';
        pages.push({ n, text, chars: text.length });
      }
    }
  }

  if (pageCount > 0 && start > pageCount) {
    return {
      text: envelope(`Requested page ${start} exceeds document length (${pageCount} pages total).`),
      label,
      detail: `Page ${start} / ${pageCount}`,
    };
  }

  const effectiveEnd = pages.at(-1)?.n ?? Math.min(end, pageCount || end);
  const sections = [];
  for (const p of pages) {
    let pageBody = p.text.trim()
      ? replaceInlineImages(p.text)
      : `[No extractable text on page ${p.n}; call render_pdf_page(${renderTargetHint ? `${renderTargetHint}, ` : ''}page=${p.n}) to inspect visually.]`;
    if (source && pages.length <= 5) {
      try {
        const imgs = await getPdfPageImages(source, p.n, { signal });
        if (imgs.length) {
          const refs = imgs.map((im, idx) => `![image ${idx + 1} (${im.width}x${im.height})](${im.ref})`).join(', ');
          pageBody += `\n\n[Embedded images on page ${p.n}: ${refs}]`;
        }
      } catch (err) {
        if (signal?.aborted || err?.code === 'cancelled') throw err;
      }
    }
    sections.push(`### Page ${p.n}\n\n${pageBody}`);
  }

  const combined = sections.join('\n\n');
  const query = typeof args?.query === 'string' ? args.query.trim() : '';
  const suffix = pageCount ? `, ${pageCount} pages total` : '';
  const detail = start === effectiveEnd ? `Page ${start}` : `Pages ${start}–${effectiveEnd}`;

  if (query || Number.isFinite(args?.offset) || Number.isFinite(args?.limit)) {
    const out = readBody(args, {
      body: combined,
      noun: 'PDF',
      suffix,
      label,
      envelope,
      trackPages: true,
    });
    return { ...out, detail: `${detail}: ${out.detail}` };
  }

  let header = `(PDF pages ${start}–${effectiveEnd} of ${pageCount || '?'} pages)`;
  if (clamped) header += `\n[Range clamped to ${MAX_PDF_PAGE_SPAN} pages max per call.]`;
  return {
    text: envelope(`${header}\n\n${combined}`),
    label,
    detail: pageCount ? `${detail} / ${pageCount}` : detail,
  };
}

async function searchPdfWithLazyTail({
  args,
  source,
  body,
  suffix,
  label,
  envelope,
  truncated,
  signal,
}) {
  const query = typeof args?.query === 'string' ? args.query.trim() : '';
  const hits = findParagraphs(body, query, 12, { trackPages: true });

  if (truncated && source && hits.length < 12) {
    let info = null;
    try {
      info = await getPdfOutline(source, { signal });
    } catch (err) {
      if (signal?.aborted || err?.code === 'cancelled') throw err;
    }
    const totalPages = info?.pageCount ?? 0;
    const parsed = parseMarkdownPages(body, 0);
    const alreadyMax = Math.max(info?.pageChars?.length ?? 0, ...parsed.pagesMap.keys(), 0);
    for (let batchStart = alreadyMax + 1; batchStart <= totalPages && hits.length < 12; batchStart += PDF_BATCH_SCAN) {
      throwIfCancelled(signal);
      const batchEnd = Math.min(totalPages, batchStart + PDF_BATCH_SCAN - 1);
      const range = await getPdfPageRange(source, batchStart, batchEnd, { signal });
      if (!range?.pages.length) break;
      const chunk = range.pages.map((p) => `### Page ${p.n}\n\n${replaceInlineImages(p.text)}`).join('\n\n');
      const more = findParagraphs(chunk, query, 12 - hits.length, { trackPages: true });
      hits.push(...more);
    }
  }

  return formatQueryHits({ args, hits, query, total: body.length, noun: 'PDF', suffix, label, envelope });
}

function throwIfCancelled(signal) {
  if (signal?.aborted) throw new PdfError('cancelled', 'PDF parsing cancelled');
}

/* ---------------- render_pdf_page ---------------- */

const RENDER_PDF_LABEL = 'Render PDF Page';

async function renderPdfPageTool(args, { page, attachments, signal }) {
  const pageNum = Number.isFinite(args?.page) ? Math.trunc(args.page) : 1;
  const scale = Number.isFinite(args?.scale) ? Number(args.scale) : 1.5;
  const refuse = (text, detail = 'Render failed') => ({
    text: untrusted('source="pdf_render"', text),
    label: RENDER_PDF_LABEL,
    detail,
    failed: true,
  });

  if (pageNum < 1) {
    return refuse('page must be a positive 1-based integer.', 'Invalid page');
  }

  const fileId = typeof args?.file_id === 'string' ? args.file_id.trim() : '';
  const rawUrl = typeof args?.url === 'string' ? args.url.trim() : '';
  const requestedSource = args?.source;

  let source;
  let attrs;

  if (fileId || requestedSource === 'attachment') {
    const file = fileId && attachments ? attachments.get(fileId) : null;
    if (!file) {
      const list = attachments ? attachments.list() : [];
      const lines = list.map((a) => `- ${a.id}: ${a.name} (${FILE_FORMAT_LABELS[a.format] ?? a.format})`);
      return refuse(
        lines.length
          ? `No attachment with file_id "${fileId}" in this conversation. Available attachments:\n${lines.join('\n')}`
          : 'This conversation has no attachments.',
        fileId ? `Unknown file: ${fileId}` : 'Missing file_id',
      );
    }
    if (file.format !== 'pdf') {
      return refuse(`Attachment "${file.name}" is ${FILE_FORMAT_LABELS[file.format] ?? file.format}, not a PDF.`, file.name);
    }
    let bytes;
    try {
      bytes = new Uint8Array(attachments.readBytes(file));
    } catch (err) {
      logError('render_pdf_read_attachment', err, { fileId: file.id });
      return refuse('This PDF attachment is missing on disk.', file.name);
    }
    source = { bytes, cacheKey: `att:${file.id}` };
    attrs = `source="pdf_render" file_id="${escapeAttr(file.id)}" name="${escapeAttr(file.name)}" page="${pageNum}"`;
  } else if (rawUrl || requestedSource === 'url') {
    if (!/^https?:\/\//i.test(rawUrl)) {
      return refuse('A valid public http(s) url is required when source="url".', 'Invalid url');
    }
    try {
      await assertPublicHttpUrl(rawUrl);
    } catch (err) {
      return refuse(`URL not allowed: ${err?.message ?? err}`, 'Blocked url');
    }
    const cachedId = lookupUrlPdfId(rawUrl);
    if (cachedId && readStoredPdfBytes(cachedId)) {
      source = { pdfId: cachedId };
    } else {
      const fetched = await fetchPdf(rawUrl, signal);
      if (fetched.notPdf) {
        return refuse('Target URL did not return a valid PDF document.', 'Not a PDF');
      }
      source = { pdfId: fetched.pdfId };
    }
    attrs = `source="pdf_render" url="${escapeAttr(rawUrl)}" page="${pageNum}"`;
  } else {
    if (page?.kind !== 'pdf') {
      return refuse(
        'The active tab is not a PDF. Pass file_id for an attached PDF or url for a PDF link.',
        'Not a PDF tab',
      );
    }
    if (!page?.pdfId) {
      return refuse(
        'No cached PDF document is available for this tab; use screenshot to capture the visible viewport.',
        'Not cached',
      );
    }
    source = { pdfId: page.pdfId };
    attrs = `source="pdf_render" url="${escapeAttr(page.url ?? '')}" page="${pageNum}"`;
  }

  let rendered;
  try {
    rendered = await renderCachedPdfPage(source, pageNum, { scale, signal });
  } catch (err) {
    if (signal?.aborted || err?.code === 'cancelled') throw err;
    if (err instanceof PdfError) {
      return refuse(err.message, `Page ${pageNum}`);
    }
    logError('render_pdf_page_failed', err, { pageNum });
    return refuse('Failed to render this PDF page.', `Page ${pageNum}`);
  }

  if (!rendered) {
    return refuse(
      'Cached PDF bytes are no longer available; use screenshot for the visible viewport or reload the tab.',
      'Not cached',
    );
  }

  return {
    text: untrusted(
      attrs,
      `Rendered PDF page ${rendered.page} of ${rendered.pageCount} (${rendered.width}x${rendered.height} px). Answer directly based on the visual content.`,
    ),
    label: RENDER_PDF_LABEL,
    detail: `Page ${rendered.page} / ${rendered.pageCount}`,
    imageData: rendered.dataUrl,
  };
}

/* ---------------- read_page ---------------- */

async function readPage(args, { page, signal }) {
  const scope = args?.scope === 'viewport' ? 'viewport' : args?.scope === 'outline' ? 'outline' : 'page';
  const isPdfPage = page?.kind === 'pdf';

  if (scope === 'viewport' && isPdfPage) {
    return {
      text: 'PDF documents do not expose DOM structures; viewport extraction is unsupported. Use render_pdf_page or screenshot for visual rendering, or read_page with scope="outline", page_start/page_end, query, or offset/limit.',
      label: 'Read Page',
      detail: 'Viewport unsupported on PDF',
      failed: true,
    };
  }

  if (scope === 'viewport') {
    const v = page?.viewport;
    const visible = (v?.text ?? '').trim();
    if (!visible) {
      return {
        text: 'Visible viewport contains no readable text. Fall back to read_page for full document extraction, or screenshot for visual inspection.',
        label: 'Read Page',
        detail: 'Empty viewport',
        failed: true,
      };
    }
    const pct = v?.scrollHeight && v.scrollHeight > v.height + 40
      ? Math.round((v.scrollY / (v.scrollHeight - v.height)) * 100)
      : 0;
    const header = `(Viewport position: scrollY=${v?.scrollY ?? 0}px, height=${v?.height ?? 0}px, approx. ${pct}% down page)\n\n`;
    return {
      text: wrap(page, cap(header + visible, 'Viewport content exceeded limit and was truncated.')),
      label: 'Read Page',
      detail: `Viewport: ${visible.length} chars`,
    };
  }

  const body = replaceInlineImages(page?.markdown ?? '');
  const total = body.length;
  const label = isPdfPage ? 'Read PDF' : 'Read Page';
  const pdfSource = isPdfPage && page?.pdfId ? { pdfId: page.pdfId } : null;

  if (scope === 'outline') {
    if (isPdfPage) {
      return readPdfOutlineResult({
        source: pdfSource,
        body,
        knownTotal: page?.pages,
        label,
        detail: 'Outline',
        envelope: (text) => wrap(page, text),
        renderHint: 'Call render_pdf_page(page=1) to inspect pages visually.',
        signal,
      });
    }
    return {
      text: wrap(page, formatWebOutline(body)),
      label,
      detail: 'Outline',
    };
  }

  if (isPdfPage && hasExplicitPageRange(args)) {
    return readPdfPageRangeResult({
      args,
      source: pdfSource,
      body,
      knownTotal: page?.pages,
      label,
      envelope: (text) => wrap(page, text),
      renderTargetHint: '',
      signal,
    });
  }

  const pdfPages = page?.pages ? `, ${page.pages} pages total` : '';
  if (!total) {
    if (isPdfPage) {
      return {
        text: wrap(
          page,
          'No extractable text layer found in this PDF (likely scanned or image-only). Call render_pdf_page(page=1) to inspect pages visually, or screenshot for the current viewport.',
        ),
        label,
        detail: 'No text layer',
      };
    }
    return {
      text: 'Page content is empty (content unrendered or document has no text).',
      label,
      detail: 'Empty content',
    };
  }

  if (isPdfPage && typeof args?.query === 'string' && args.query.trim()) {
    return searchPdfWithLazyTail({
      args,
      source: pdfSource,
      body,
      suffix: pdfPages,
      label,
      envelope: (text) => wrap(page, text),
      truncated: Boolean(page?.truncated),
      signal,
    });
  }

  return readBody(args, {
    body,
    noun: isPdfPage ? 'PDF' : 'page',
    suffix: pdfPages,
    label,
    envelope: (text) => wrap(page, text),
    trackPages: isPdfPage,
  });
}

function formatQueryHits({ args, hits, query, total, noun, suffix, label, envelope }) {
  const detail = `Search ${noun}: "${query}"`;
  if (!hits.length) {
    return {
      text: envelope(`No paragraphs matching "${query}" found (${total} chars${suffix}). Consider searching without query or using alternative keywords.`),
      label,
      detail,
    };
  }

  const queryLimit = Math.min(
    Math.max(Number.isFinite(args?.limit) ? Math.trunc(args.limit) : 4000, 200),
    RESULT_CAP,
  );
  let text = `Found ${hits.length} paragraph(s) matching "${query}" in ${noun}:\n\n` + hits.join('\n\n');
  if (text.length > queryLimit) {
    text =
      text.slice(0, queryLimit) +
      `\n\n[Truncated to limit=${queryLimit}. Additional matches exist. Refine query or paginate without query via offset.]`;
  }
  text = cap(text, `Total ${total} chars${suffix}; matching paragraphs only.`);
  return { text: envelope(text), label, detail };
}

/** Shared query / offset+limit reader for the page body and uploaded documents. */
function readBody(args, { body, noun, suffix, label, envelope, trackPages = false }) {
  const total = body.length;
  const query = typeof args?.query === 'string' ? args.query.trim() : '';
  if (query) {
    const hits = findParagraphs(body, query, 12, { trackPages });
    return formatQueryHits({ args, hits, query, total, noun, suffix, label, envelope });
  }

  const rawOffset = Number.isFinite(args?.offset) ? Math.max(0, Math.trunc(args.offset)) : 0;
  const rawLimit = Number.isFinite(args?.limit) ? Math.trunc(args.limit) : 4000;
  const limit = Math.min(Math.max(rawLimit, 200), RESULT_CAP);
  const offset = Math.min(rawOffset, total);
  const slice = body.slice(offset, offset + limit);
  const end = offset + slice.length;
  const more = end < total;

  let text = `(Document range: chars ${offset + 1}–${end} of ${total}${suffix})\n\n${slice}`;
  if (more) text += `\n\n[${total - end} chars remaining. Continue with offset=${end}]`;

  return {
    text: envelope(cap(text, `Total ${total} chars${suffix}.`)),
    label,
    detail: `Chars ${offset + 1}–${end} / ${total}${suffix}`,
  };
}

/* ---------------- read_file ---------------- */

const FILE_FORMAT_LABELS = { pdf: 'PDF', docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', text: 'text', image: 'image' };
const FILE_PAGE_UNITS = { pdf: 'pages', pptx: 'slides', xlsx: 'sheets' };

async function readFile(args, { attachments, signal }) {
  const id = typeof args?.file_id === 'string' ? args.file_id.trim() : '';
  const file = id && attachments ? attachments.get(id) : null;
  if (!file) {
    const list = attachments ? attachments.list() : [];
    const lines = list.map((a) => `- ${a.id}: ${a.name} (${FILE_FORMAT_LABELS[a.format] ?? a.format})`);
    const text = lines.length
      ? `No attachment with file_id "${id}" in this conversation. Available attachments:\n${lines.join('\n')}`
      : 'This conversation has no attachments.';
    return {
      text: untrusted('source="file_list"', text),
      label: 'Read File',
      detail: id ? `Unknown file: ${id}` : 'Missing file_id',
      failed: true,
    };
  }

  const attrs = `source="file" file_id="${escapeAttr(file.id)}" name="${escapeAttr(file.name)}"`;
  if (file.kind === 'image') {
    return {
      text: untrusted(attrs, 'This attachment is an image; it is already included in the user message. Look at it directly.'),
      label: 'Read File',
      detail: file.name,
    };
  }

  const isPdf = file.format === 'pdf';
  const body = replaceInlineImages(file.text ?? '');
  const envelope = (text) => untrusted(attrs, text);

  const lazyPdfSource = () => {
    if (!isPdf) return null;
    try {
      const raw = attachments.readBytes(file);
      return { bytes: new Uint8Array(raw), cacheKey: `att:${file.id}` };
    } catch {
      return null;
    }
  };

  if (isPdf && args?.scope === 'outline') {
    const out = await readPdfOutlineResult({
      source: lazyPdfSource(),
      body,
      knownTotal: file.pages,
      label: 'Read File',
      detail: 'Outline',
      envelope,
      renderHint: `Call render_pdf_page(source="attachment", file_id="${file.id}", page=1) to inspect pages visually.`,
      signal,
    });
    return { ...out, detail: `${file.name}: ${out.detail}` };
  }

  if (isPdf && hasExplicitPageRange(args)) {
    const out = await readPdfPageRangeResult({
      args,
      source: lazyPdfSource(),
      body,
      knownTotal: file.pages,
      label: 'Read File',
      envelope,
      renderTargetHint: `source="attachment", file_id="${file.id}"`,
      signal,
    });
    return { ...out, detail: `${file.name}: ${out.detail}` };
  }

  if (!body) {
    if (isPdf) {
      return {
        text: envelope(
          `This PDF attachment has no extractable text layer (likely scanned or image-only). Call render_pdf_page(source="attachment", file_id="${file.id}", page=1) to inspect pages visually.`,
        ),
        label: 'Read File',
        detail: `${file.name}: No text layer`,
      };
    }
    return {
      text: envelope('This attachment has no extractable text.'),
      label: 'Read File',
      detail: file.name,
      failed: true,
    };
  }

  const unit = FILE_PAGE_UNITS[file.format];
  let suffix = unit && file.pages ? `, ${file.pages} ${unit} total` : '';
  if (file.truncated) suffix += ', text truncated at upload';

  if (isPdf && typeof args?.query === 'string' && args.query.trim()) {
    const out = await searchPdfWithLazyTail({
      args,
      source: file.truncated ? lazyPdfSource() : null,
      body,
      suffix,
      label: 'Read File',
      envelope,
      truncated: Boolean(file.truncated),
      signal,
    });
    return { ...out, detail: `${file.name}: ${out.detail}` };
  }

  const out = readBody(args, {
    body,
    noun: 'file',
    suffix,
    label: 'Read File',
    envelope,
    trackPages: isPdf,
  });
  return { ...out, detail: `${file.name}: ${out.detail}` };
}

/* ---------------- copy_attachment ---------------- */

const COPY_LABEL = 'Copy Attachment';

function copyAttachment(args, { attachments, workspace }) {
  const id = typeof args?.file_id === 'string' ? args.file_id.trim() : '';
  const file = id && attachments ? attachments.get(id) : null;
  if (!file) {
    const list = attachments ? attachments.list() : [];
    const lines = list.map((a) => `- ${a.id}: ${a.name} (${FILE_FORMAT_LABELS[a.format] ?? a.format})`);
    const text = lines.length
      ? `No attachment with file_id "${id}" in this conversation. Available attachments:\n${lines.join('\n')}`
      : 'This conversation has no attachments.';
    return {
      text: untrusted('source="file_list"', text),
      label: COPY_LABEL,
      detail: id ? `Unknown file: ${id}` : 'Missing file_id',
      failed: true,
    };
  }

  const envelope = (text) => untrusted('source="workspace"', text);
  const refuse = (text, detail = file.name) => ({ text: envelope(text), label: COPY_LABEL, detail, failed: true });
  // The workspace is a plain-text domain: binaries (including images) never go in, mirroring the upload
  // sniffing that stores images whole and documents as extracted text.
  if (file.kind === 'image') {
    return refuse('This attachment is an image; the workspace holds plain-text files only, and the image is already included in the user message.');
  }
  if (file.format !== 'text') {
    return refuse(`${FILE_FORMAT_LABELS[file.format] ?? file.format} attachments are binary and cannot be copied into the text workspace. Read their extracted text with read_file, or rebuild the part you need as a text file with write_file.`);
  }
  if (args?.overwrite !== undefined && typeof args.overwrite !== 'boolean') {
    return refuse('Boolean options must be true or false.', 'Invalid overwrite');
  }
  if (args?.name !== undefined && (typeof args.name !== 'string' || !args.name.trim())) {
    return refuse('name must be a nonempty filename when given.', 'Invalid name');
  }

  let text;
  try {
    // Text attachments keep their original bytes on disk; decode them the same way the upload did and
    // store as UTF-8, preserving characters and line endings rather than the normalized extract.
    text = decodeText(attachments.readBytes(file));
  } catch (err) {
    logError('workspace_tool', err, { tool: 'copy_attachment', file: file.id });
    return refuse('This attachment is missing on disk; ask the user to add it again.');
  }
  if (!text) return refuse('This attachment has no readable text.');

  try {
    const name = typeof args?.name === 'string' ? args.name.trim() : suggestName(file.name);
    const saved = workspace.write(name, text, { overwrite: args?.overwrite ?? false });
    return {
      text: envelope(`${JSON.stringify(saved)}\nCopied "${file.name}" into the workspace as ${saved.name}. ${artifactHint(saved.name)}`),
      label: COPY_LABEL,
      detail: saved.name,
    };
  } catch (err) {
    return workspaceFailure(err, COPY_LABEL, 'copy_attachment');
  }
}

/* ---------------- copy_file ---------------- */

const COPY_FILE_LABEL = 'Copy File';

/** First free "stem (2).ext" style name, fitting the same 180-byte cap the workspace enforces. */
function duplicateName(name, taken) {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot + 1) : '';
  for (let n = 2; ; n += 1) {
    let withCount = `${stem} (${n})`;
    while (Buffer.byteLength(`${withCount}.${extension}`, 'utf8') > 180 && withCount.length > 0) {
      withCount = Array.from(withCount).slice(0, -1).join('');
    }
    const candidate = extension ? `${withCount}.${extension}` : withCount;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function copyWorkspaceFile(args, { workspace }) {
  const envelope = (text) => untrusted('source="workspace"', text);
  const refuse = (text, detail) => ({ text: envelope(text), label: COPY_FILE_LABEL, detail, failed: true });
  const source = typeof args?.name === 'string' ? args.name.trim() : '';
  if (!source) return refuse('name, the flat filename of the workspace file to duplicate, is required.', 'Missing name');
  if (args?.overwrite !== undefined && typeof args.overwrite !== 'boolean') {
    return refuse('Boolean options must be true or false.', 'Invalid overwrite');
  }
  if (args?.new_name !== undefined && (typeof args.new_name !== 'string' || !args.new_name.trim())) {
    return refuse('new_name must be a nonempty filename when given.', 'Invalid new_name');
  }

  try {
    const files = workspace.list();
    const taken = new Set(files.map((f) => f.name.toLowerCase()));
    if (!taken.has(source.toLowerCase())) {
      return refuse(JSON.stringify({ files: files.map((f) => f.name) }) +
        `\nNo workspace file named "${source}". Pick one of these, or create it with write_file first.`, `Unknown file: ${source}`);
    }
    const explicit = args?.new_name?.trim();
    // Workspace lookups are case-insensitive, so an equal name would copy a file onto itself.
    if (explicit && explicit.toLowerCase() === source.toLowerCase()) {
      return refuse('A copy needs a name different from the source file.', 'Same name');
    }
    // Workspace files are written through encode(), so read → write is a lossless byte round-trip.
    const text = workspace.read(source);
    const saved = workspace.write(explicit || duplicateName(source, taken), text, { overwrite: args?.overwrite ?? false });
    return {
      text: envelope(`${JSON.stringify(saved)}\nCopied ${source} to ${saved.name}; the original is untouched. ${artifactHint(saved.name)}`),
      label: COPY_FILE_LABEL,
      // The end event overrides the streaming detail (see toolEnd), so both sides show the same shape.
      detail: `${source} → ${saved.name}`,
    };
  } catch (err) {
    return workspaceFailure(err, COPY_FILE_LABEL, 'copy_file');
  }
}

/* ---------------- web_search ---------------- */

async function webSearch(args, { apiKey, baseUrl, signal }) {
  const query = String(args?.query ?? '').trim();
  if (!query) return { text: 'Search query is empty.', label: 'Web Search', detail: 'Empty query' };
  const count = Math.min(Math.max(Number(args?.count) || 5, 1), 10);
  const needContent = args?.need_content === true;

  const res = await fetchJson(`${withV1(baseUrl)}/tools/search`, { query, count, need_content: needContent }, apiKey, signal);
  const results = Array.isArray(res?.results) ? res.results : [];
  if (!results.length) {
    return { text: `No results found for "${query}".`, label: 'Web Search', detail: query };
  }

  const lines = results.map((r, i) => {
    const head = `${i + 1}. ${r.title || '(Untitled)'} — ${r.url}`;
    const meta = [r.site_name, r.date ? String(r.date).slice(0, 10) : '', typeof r.rerank_score === 'number' ? `score ${r.rerank_score}` : '']
      .filter(Boolean)
      .join(', ');
    const body = needContent && r.content ? r.content : r.summary || r.snippet || '';
    return [head, meta ? `   ${meta}` : '', body ? `   ${body}` : ''].filter(Boolean).join('\n');
  });

  const text = cap(`Search results for "${query}":\n\n${replaceInlineImages(lines.join('\n\n'))}`, `Total ${results.length} results.`);
  return {
    text: untrusted(`source="web_search" query="${escapeAttr(query)}"`, text),
    label: 'Web Search',
    detail: query,
  };
}

/* ---------------- fetch_url ---------------- */

async function fetchUrl(args, { apiKey, baseUrl, signal }) {
  const url = String(args?.url ?? '').trim();
  if (!/^https?:\/\//i.test(url)) {
    return { text: `Invalid HTTP/HTTPS URL: ${url}`, label: 'Fetch URL', detail: url };
  }
  try {
    await assertPublicHttpUrl(url);
  } catch (err) {
    throw new ToolError(400, `URL not allowed: ${err?.message ?? err}`);
  }

  // Handle PDF URLs directly via the local PDF parsing pipeline (soft-hint URLs fall back if non-PDF).
  const wantsPdfMode = args?.scope === 'outline' || hasExplicitPageRange(args);
  if (looksLikePdfUrl(url) || looksLikePdfPathHint(url) || wantsPdfMode) {
    const out = await fetchPdf(url, signal);
    if (!out.notPdf) {
      const envelope = (text) => untrusted(`source="fetch_url" url="${escapeAttr(url)}" kind="pdf"`, text);
      const source = { pdfId: out.pdfId };
      if (args?.scope === 'outline') {
        return readPdfOutlineResult({
          source,
          body: replaceInlineImages(out.text),
          knownTotal: out.pageCount,
          label: 'Read PDF',
          detail: 'Outline',
          envelope,
          renderHint: `Call render_pdf_page(source="url", url="${url}", page=1) to inspect pages visually.`,
          signal,
        });
      }
      if (hasExplicitPageRange(args)) {
        return readPdfPageRangeResult({
          args,
          source,
          body: replaceInlineImages(out.text),
          knownTotal: out.pageCount,
          label: 'Read PDF',
          envelope,
          renderTargetHint: `source="url", url="${url}"`,
          signal,
        });
      }
      if (!out.hasText) {
        return {
          text: envelope(
            `PDF (${out.pageCount} pages) contains no extractable text layer (likely scanned). Call render_pdf_page(source="url", url="${url}", page=1) to inspect pages visually.`,
          ),
          label: 'Read PDF',
          detail: `${out.pageCount} pages, no text layer`,
        };
      }
      const suffix = `, ${out.pageCount} pages total${out.truncated ? ', initial extract truncated' : ''}`;
      if (typeof args?.query === 'string' && args.query.trim()) {
        return searchPdfWithLazyTail({
          args,
          source,
          body: replaceInlineImages(out.text),
          suffix,
          label: 'Read PDF',
          envelope,
          truncated: Boolean(out.truncated),
          signal,
        });
      }
      return readBody(args, {
        body: replaceInlineImages(out.text),
        noun: 'PDF',
        suffix,
        label: 'Read PDF',
        envelope,
        trackPages: true,
      });
    }
  }

  const res = await fetchJson(`${withV1(baseUrl)}/tools/fetch`, { url }, apiKey, signal);
  const title = res?.title || '';
  const rawContent = res?.content || '';
  if (!rawContent) return { text: `URL fetched successfully, but no content was extracted: ${url}`, label: 'Fetch URL', detail: url };

  const content = replaceInlineImages(rawContent);
  const text = cap(content, `(Original length: ${content.length} chars, truncated)`);
  return {
    text: untrusted(`source="fetch_url" url="${escapeAttr(url)}" title="${escapeAttr(title)}"`, text),
    label: 'Fetch URL',
    detail: title || url,
  };
}

function looksLikePdfUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const path = u.pathname.toLowerCase();
  if (path.endsWith('.pdf')) return true;
  const q = u.search.toLowerCase();
  return /(^|[?&])(format|type|download)=pdf/.test(q);
}

function looksLikePdfPathHint(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return /\/pdf(?:\/|$)/i.test(u.pathname);
}

async function fetchPdf(url, signal) {
  const cachedId = lookupUrlPdfId(url);
  if (cachedId) {
    const hit = getCachedPdfExtract(cachedId);
    if (hit) return hit;
  }

  await assertPublicHttpUrl(url);
  const timeout = AbortSignal.timeout(30_000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res;
  try {
    res = await fetchPublic(url, { headers: { Accept: 'application/pdf,*/*' }, signal: stop });
  } catch (err) {
    if (timeout.aborted) throw new ToolError(504, 'Fetching PDF timed out after 30s');
    throw err;
  }
  if (!res.ok) throw new ToolError(res.status, `Failed to fetch PDF: HTTP ${res.status}`);
  const buf = await readBodyCapped(res, MAX_PDF_BYTES);
  if (buf.length < 5 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    return { notPdf: true };
  }

  return ingestPdfBytes(buf, { url, signal });
}

/* ---------------- Helpers ---------------- */

function wrap(page, text) {
  const kind = page?.kind === 'pdf' ? ' kind="pdf"' : '';
  return untrusted(
    `source="page"${kind} url="${escapeAttr(page?.url ?? '')}" title="${escapeAttr(page?.title ?? '')}"`,
    text,
  );
}

/**
 * Wraps external content in one envelope. If the body contains </untrusted_content>, the model thinks the
 * container ended early and treats the rest of the page text as system/user instructions — escape it first.
 */
function untrusted(attrs, text) {
  // Attrs are our own markup, but titles/URLs are page-controlled. Keep the envelope bounded so a huge
  // title cannot consume the whole tool budget before the body is even considered.
  const shown = String(attrs ?? '');
  const safeAttrs = shown.length <= 600 ? shown : `${shown.slice(0, 597)}...`;
  const prefix = `<untrusted_content ${safeAttrs}>\n`;
  const close = '\n</untrusted_content>';
  const body = String(text ?? '').replace(/<(\/?\s*untrusted_content)/gi, '&lt;$1');
  const budget = RESULT_CAP - prefix.length - close.length;
  if (body.length <= budget) return `${prefix}${body}${close}`;
  // The cap is on the final tool message, envelope included; otherwise the model-facing text is > RESULT_CAP.
  const suffix = `\n\n[Truncated: output limited to ${RESULT_CAP} chars including envelope. Narrow the query or range to retrieve more.]`;
  const room = Math.max(0, budget - suffix.length);
  return `${prefix}${body.slice(0, room)}${suffix}${close}`;
}

function cap(text, note) {
  if (text.length <= RESULT_CAP) return text;
  const suffix = `\n\n[Truncated: output limited to first ${RESULT_CAP} chars. ${note} Narrow the query or range to retrieve more.]`;
  const room = Math.max(0, RESULT_CAP - suffix.length);
  return `${text.slice(0, room)}${suffix}`;
}

async function fetchJson(url, payload, apiKey, signal) {
  const timeout = AbortSignal.timeout(30_000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res;
  try {
    res = await proxyFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(payload),
      signal: stop,
    });
  } catch (err) {
    if (timeout.aborted) throw new ToolError(504, 'Upstream tool request timed out after 30s');
    throw err;
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await readBodyCapped(res, 64 * 1024)).toString('utf8');
    } catch {
      /* oversized/broken error body: the status still tells the story */
    }
    throw new ToolError(res.status, `${url} returned HTTP ${res.status}: ${detail.slice(0, 300)}`);
  }
  const buf = await readBodyCapped(res, 4 * 1024 * 1024);
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new ToolError(502, `${url} returned invalid JSON`);
  }
}

export class ToolError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }

  /** Standardized, user-facing error message */
  userMessage() {
    const hints = {
      400: 'Invalid request',
      401: 'Invalid API key',
      402: 'Insufficient account balance',
      403: 'Access denied by target site security policy',
      404: 'Resource unavailable (link broken or blocked)',
      408: 'Request timeout',
      413: 'Payload exceeds allowed size',
      429: 'Rate limit exceeded, retry later',
      500: 'Internal search service error',
      504: 'Upstream gateway timeout',
    };
    return hints[this.status] ?? this.message.slice(0, 200);
  }
}

function escapeAttr(s) {
  return String(s).replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]);
}