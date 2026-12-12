// Regression: enhanced PDF pipeline — pure pdf.mjs metadata/paragraphs/lazy-range/rendering/images,
// raw binary POST /pdf + caching, lazy GET /pdf/:id/page/:n, scanned PDF acceptance on /pdf and
// /attachments, outline + page_start/page_end + [Page N] lazy search on read_page/read_file, and
// render_pdf_page + view_image integration. Run: node scripts/test-pdf-enhanced.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePdfCode } from '../server/errors.mjs';
import {
  extractPdfPageImages,
  extractPdfRange,
  extractPdfText,
  PdfError,
  renderPdfPage,
} from '../server/pdf.mjs';
import { makeTestConfig } from './temp-config.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sampleBytes = new Uint8Array(readFileSync(join(root, 'test', 'sample.pdf')));
const scannedBytes = new Uint8Array(readFileSync(join(root, 'test', 'scanned.pdf')));

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !extra ? '' : ` — ${extra}`}`);
  if (!ok) failures += 1;
};

/* ---------- 1. Pure server/pdf.mjs checks (no config/db touched) ---------- */

const sampleOut = await extractPdfText(sampleBytes);
check('sample.pdf extracts 2 pages', sampleOut.pageCount === 2, String(sampleOut.pageCount));
check('sample.pdf hasText is true', sampleOut.hasText === true);
check('sample.pdf extracts metadata title', typeof sampleOut.metadata?.title === 'string' && sampleOut.metadata.title.length > 0, JSON.stringify(sampleOut.metadata));
check('sample.pdf restores paragraph blank lines', sampleOut.text.includes('\n\n'), sampleOut.text.slice(0, 200));
check('sample.pdf reports per-page char stats', Array.isArray(sampleOut.pageChars) && sampleOut.pageChars.length === 2, JSON.stringify(sampleOut.pageChars));

const rangeOut = await extractPdfRange(sampleBytes, [2]);
check('extractPdfRange extracts only page 2', rangeOut.pageCount === 2 && rangeOut.pages.length === 1 && rangeOut.pages[0].n === 2 && rangeOut.pages[0].text.includes('Readability'));

const scannedOut = await extractPdfText(scannedBytes);
check('scanned.pdf reports pageCount=1 and hasText=false', scannedOut.pageCount === 1 && scannedOut.hasText === false, JSON.stringify({ pageCount: scannedOut.pageCount, hasText: scannedOut.hasText }));

const renderedSample = await renderPdfPage(sampleBytes, 1);
check('renderPdfPage renders sample.pdf page 1 as JPEG data URL', renderedSample.dataUrl.startsWith('data:image/jpeg;base64,') && renderedSample.width > 100 && renderedSample.height > 100, `${renderedSample.width}x${renderedSample.height}`);

const renderedScanned = await renderPdfPage(scannedBytes, 1);
check('renderPdfPage renders scanned.pdf page 1 as JPEG data URL', renderedScanned.dataUrl.startsWith('data:image/jpeg;base64,') && renderedScanned.width > 100);

const extractedImgs = await extractPdfPageImages(scannedBytes, 1, {
  storeImage: (buf) => `base64_encoded_image://test_${buf.length}`,
});
check('extractPdfPageImages finds the 600x800 embedded image in scanned.pdf', extractedImgs.length === 1 && extractedImgs[0].width === 600 && extractedImgs[0].height === 800, JSON.stringify(extractedImgs));

let badCode = '';
try {
  await extractPdfText(new Uint8Array(Buffer.from('not a pdf')));
} catch (err) {
  badCode = err instanceof PdfError ? err.code : '';
}
check('corrupt PDF throws PdfError bad_pdf', badCode === 'bad_pdf', badCode);
check('pdf_encrypted normalizes to pdf.encrypted', normalizePdfCode('pdf_encrypted') === 'pdf.encrypted');

/* ---------- 2. End-to-end backend HTTP & tool loop checks ---------- */

const steps = [];
const streamBodies = [];
const upstream = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!req.url.endsWith('/responses')) return res.writeHead(404).end();
  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'resp_title', output: [{ type: 'message', content: [{ type: 'output_text', text: 'PDF Test' }] }] }));
    return;
  }
  streamBodies.push(body);
  const step = steps.shift() ?? { text: 'done' };
  const n = streamBodies.length;
  const output = step.call
    ? [{ type: 'function_call', call_id: `call_${n}`, name: step.call.name, arguments: JSON.stringify(step.call.args ?? {}) }]
    : [{ type: 'message', content: [{ type: 'output_text', text: step.text }] }];
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  if (!step.call) {
    res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ delta: step.text })}\n\n`);
  }
  res.write(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: { id: `resp_${n}`, status: 'completed', output } })}\n\n`);
  res.end();
});
await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));

const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));

const TOKEN = 'pdf-enhanced-token';
const cfg = makeTestConfig({
  port,
  token: TOKEN,
  state: 'off',
  baseUrl: `http://127.0.0.1:${upstream.address().port}`,
});

const child = spawn(process.execPath, [join(root, 'server', 'index.mjs')], {
  env: process.env,
  stdio: ['ignore', 'pipe', 'pipe'],
});
const exited = once(child, 'exit');

const base = `http://127.0.0.1:${port}`;
const auth = { Authorization: `Bearer ${TOKEN}` };

let diagnostic = '';
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`backend start timeout: ${diagnostic}`)), 12_000);
  child.stdout.on('data', (c) => {
    diagnostic += c;
    if (diagnostic.includes('backend listening')) {
      clearTimeout(timer);
      resolve();
    }
  });
  child.stderr.on('data', (c) => { diagnostic += c; });
  child.on('exit', (code) => {
    clearTimeout(timer);
    reject(new Error(`backend exited ${code}: ${diagnostic}`));
  });
});

const chatSse = async (payload) => {
  const res = await fetch(`${base}/chat`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  return { status: res.status, text };
};

const toolOutputOf = (reqBody) => {
  const item = (reqBody?.input ?? []).findLast((it) => it.type === 'function_call_output');
  return item?.output;
};

try {
  // Binary POST /pdf with maxPages=1
  const binRes = await fetch(`${base}/pdf?maxPages=1&url=${encodeURIComponent('https://example.com/sample.pdf')}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/pdf' },
    body: sampleBytes,
  });
  const binBody = await binRes.json();
  check('binary POST /pdf succeeds', binRes.status === 200 && Boolean(binBody.pdfId), JSON.stringify(binBody).slice(0, 200));
  check('binary POST /pdf respects maxPages=1 and sets truncated=true', binBody.pageCount === 2 && binBody.truncated === true && !binBody.text.includes('Readability'));
  check('binary POST /pdf stores raw PDF in data/pdfs/', existsSync(join(cfg.dataDir, 'pdfs', `${binBody.pdfId}.pdf`)));

  // Auth & lazy GET /pdf/:id/page/:n beyond maxPages=1
  const noAuthPage = await fetch(`${base}/pdf/${binBody.pdfId}/page/2`);
  check('GET /pdf/:id/page/2 requires token', noAuthPage.status === 401);
  const badIdPage = await fetch(`${base}/pdf/not-a-hash/page/1`, { headers: auth });
  check('GET /pdf/:id/page/1 rejects bad id', badIdPage.status === 400);
  const page2Res = await fetch(`${base}/pdf/${binBody.pdfId}/page/2`, { headers: auth });
  const page2Body = await page2Res.json();
  check('GET /pdf/:id/page/2 lazily parses page 2 beyond maxPages=1', page2Res.status === 200 && page2Body.page === 2 && page2Body.text.includes('Readability'), JSON.stringify(page2Body).slice(0, 200));

  // Scanned PDF accepted on /pdf and /attachments
  const scannedPdfRes = await fetch(`${base}/pdf`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/pdf' },
    body: scannedBytes,
  });
  const scannedPdfBody = await scannedPdfRes.json();
  check('scanned.pdf accepted by POST /pdf with hasText=false', scannedPdfRes.status === 200 && scannedPdfBody.pageCount === 1 && scannedPdfBody.hasText === false, JSON.stringify(scannedPdfBody));

  const uploadPdf = async (bytes, name) => {
    const r = await fetch(`${base}/attachments`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) },
      body: bytes,
    });
    return { status: r.status, body: await r.json() };
  };

  const attScanned = await uploadPdf(scannedBytes, 'scanned.pdf');
  check('scanned.pdf accepted as PDF attachment', attScanned.status === 200 && attScanned.body.format === 'pdf' && attScanned.body.pages === 1 && attScanned.body.chars === 0, JSON.stringify(attScanned));
  const attSample = await uploadPdf(sampleBytes, 'sample.pdf');
  check('sample.pdf accepted as PDF attachment', attSample.status === 200 && attSample.body.pages === 2, JSON.stringify(attSample));

  // Tool loop on tab PDF (uploaded with maxPages=1)
  const tabPage = {
    url: 'https://example.com/sample.pdf',
    pageUrl: 'https://example.com/sample.pdf',
    title: binBody.metadata?.title || 'sample.pdf',
    markdown: binBody.text,
    kind: 'pdf',
    pages: binBody.pageCount,
    pdfId: binBody.pdfId,
    truncated: true,
    hasText: true,
  };

  steps.push(
    { call: { name: 'read_page', args: { scope: 'outline' } } },
    { call: { name: 'read_page', args: { page_start: 2, page_end: 2 } } },
    { call: { name: 'read_page', args: { query: 'Readability' } } },
    { call: { name: 'render_pdf_page', args: { page: 1 } } },
    { text: 'Checked outline, page 2, search, and visual render.' },
  );

  const tabChat = await chatSse({ page: tabPage, text: 'Inspect this PDF', locale: 'en-US' });
  check('tab PDF multi-tool turn completes', tabChat.status === 200 && tabChat.text.includes('event: done') && !tabChat.text.includes('event: error'), tabChat.text.slice(-300));

  const outlineOut = String(toolOutputOf(streamBodies[1]) ?? '');
  check('read_page(scope="outline") includes total pages and title metadata', outlineOut.includes('Total pages: 2') && outlineOut.includes('Metadata:'), outlineOut.slice(0, 300));

  const p2Out = String(toolOutputOf(streamBodies[2]) ?? '');
  check('read_page(page_start=2, page_end=2) lazily returns page 2', p2Out.includes('### Page 2') && p2Out.includes('Readability'), p2Out.slice(0, 300));

  const qOut = String(toolOutputOf(streamBodies[3]) ?? '');
  check('read_page(query="Readability") lazily searches page 2 and tags [Page 2]', qOut.includes('[Page 2]') && qOut.includes('Readability'), qOut.slice(0, 300));

  const renderOut = toolOutputOf(streamBodies[4]);
  check('render_pdf_page(page=1) attaches input_image JPEG', Array.isArray(renderOut) && renderOut.some((p) => p.type === 'input_image' && String(p.image_url).startsWith('data:image/jpeg;base64,')), JSON.stringify(renderOut).slice(0, 200));

  // Check shot persisted
  const shotFiles = readdirSync(join(cfg.dataDir, 'shots'));
  check('render_pdf_page persists JPEG in data/shots/', shotFiles.some((f) => f.endsWith('.jpg')), shotFiles.join(','));

  // Tool loop on attached PDFs + embedded image extraction -> view_image
  const baseCount = streamBodies.length;
  steps.push(
    { call: { name: 'read_file', args: { file_id: attSample.body.id, scope: 'outline' } } },
    { call: { name: 'read_file', args: { file_id: attSample.body.id, page_start: 2, page_end: 2 } } },
    { call: { name: 'read_file', args: { file_id: attScanned.body.id, page_start: 1, page_end: 1 } } },
    { call: { name: 'render_pdf_page', args: { source: 'attachment', file_id: attScanned.body.id, page: 1 } } },
    { text: 'Inspected attached PDFs.' },
  );

  const attChat = await chatSse({
    page: { url: 'https://example.com/web', title: 'Web', markdown: 'Body', kind: 'web' },
    text: 'Check attached PDFs',
    attachments: [attSample.body.id, attScanned.body.id],
    locale: 'en-US',
  });
  check('attachment PDF multi-tool turn completes', attChat.status === 200 && attChat.text.includes('event: done') && !attChat.text.includes('event: error'), attChat.text.slice(-300));

  const attOutline = String(toolOutputOf(streamBodies[baseCount + 1]) ?? '');
  check('read_file(scope="outline") on PDF attachment works', attOutline.includes('Total pages: 2'), attOutline.slice(0, 200));

  const attP2 = String(toolOutputOf(streamBodies[baseCount + 2]) ?? '');
  check('read_file(page_start=2) on PDF attachment reads page 2', attP2.includes('Readability'), attP2.slice(0, 200));

  const attScannedP1 = String(toolOutputOf(streamBodies[baseCount + 3]) ?? '');
  const refMatch = /base64_encoded_image:\/\/[a-f0-9]{32}/.exec(attScannedP1);
  check('read_file(page_start=1) on scanned PDF attachment surfaces embedded image ref', Boolean(refMatch), attScannedP1.slice(0, 300));

  const attRendered = toolOutputOf(streamBodies[baseCount + 4]);
  check('render_pdf_page on scanned PDF attachment attaches input_image', Array.isArray(attRendered) && attRendered.some((p) => p.type === 'input_image' && String(p.image_url).startsWith('data:image/jpeg;base64,')), JSON.stringify(attRendered).slice(0, 200));

  if (refMatch) {
    const refBase = streamBodies.length;
    steps.push(
      { call: { name: 'view_image', args: { url: refMatch[0] } } },
      { text: 'Viewed embedded image.' },
    );
    const refChat = await chatSse({
      page: { url: 'https://example.com/web2', title: 'Web2', markdown: 'Body', kind: 'web' },
      text: 'Open that extracted image',
      locale: 'en-US',
    });
    const viewOut = toolOutputOf(streamBodies[refBase + 1]);
    check('view_image resolves extracted PDF embedded image ref', refChat.status === 200 && Array.isArray(viewOut) && viewOut.some((p) => p.type === 'input_image'), JSON.stringify(viewOut).slice(0, 200));
  }
} finally {
  if (child.exitCode === null) {
    await fetch(`${base}/api/shutdown`, { method: 'POST', headers: auth }).catch(() => {});
    await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
    if (child.exitCode === null) child.kill();
  }
  upstream.closeAllConnections?.();
  await new Promise((r) => upstream.close(r));
  try {
    cfg.cleanup();
  } catch {
    /* Windows sqlite handle release delay */
  }
}

console.log(failures ? `\n${failures} failure(s)` : '\nall good');
process.exitCode = failures ? 1 : 0;
