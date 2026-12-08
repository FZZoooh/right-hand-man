// Regression: inline base64 images in extracted text become base64_encoded_image://<hash> references
// (images referenced by URL stay untouched), and the view_image tool resolves such a reference, a
// local path / file: URL, while refusing a non-public URL. Run: node scripts/test-image-ref.mjs
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const home = mkdtempSync(join(tmpdir(), 'pageask-img-home-'));
const data = mkdtempSync(join(tmpdir(), 'pageask-img-data-'));
const configDir = join(home, '.config', 'righthandman');
mkdirSync(configDir, { recursive: true });

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !extra ? '' : ` — ${extra}`}`);
  if (!ok) failures += 1;
};

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });

const readJsonBody = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve({});
      }
    });
  });

/* ---------- fixture: the 1x1 PNG the other regressions use ---------- */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_B64 = PNG.toString('base64');
const PNG_HASH = createHash('sha256').update(PNG_B64).digest('hex').slice(0, 32);
const REF = `base64_encoded_image://${PNG_HASH}`;

// Each streamed upstream request takes the next scripted step: a function call or a text answer.
// A step may be a function of the requests received so far, so a later call can reuse a tool output.
const script = [];
const streamBodies = [];
const sse = (res, event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);

const upstreamPort = await freePort();
const upstream = createServer(async (req, res) => {
  const body = await readJsonBody(req);
  if (!req.url.endsWith('/responses')) return res.writeHead(404).end();
  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'resp_title', output: [{ type: 'message', content: [{ type: 'output_text', text: 'T' }] }] }));
    return;
  }
  streamBodies.push(body);
  const rawStep = script.shift() ?? { text: 'ok' };
  const step = typeof rawStep === 'function' ? rawStep(streamBodies) : rawStep;
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  const n = streamBodies.length;
  if (step.call) {
    sse(res, {
      type: 'response.completed',
      response: {
        id: `resp_${n}`,
        status: 'completed',
        output: [{ type: 'function_call', call_id: `call_${n}`, name: step.call.name, arguments: JSON.stringify(step.call.args ?? {}) }],
      },
    });
  } else {
    sse(res, { type: 'response.output_text.delta', delta: step.text });
    sse(res, {
      type: 'response.completed',
      response: { id: `resp_${n}`, status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: step.text }] }] },
    });
  }
  res.end();
});
await new Promise((r) => upstream.listen(upstreamPort, '127.0.0.1', r));

const port = await freePort();
const token = 'img-token';
writeFileSync(
  join(configDir, 'settings.json'),
  JSON.stringify({
    baseUrl: `http://127.0.0.1:${upstreamPort}`,
    model: 'fake',
    apiKey: 'test-key',
    state: 'off',
    port,
    token,
    dataDir: data,
  }),
);
process.env.USERPROFILE = home;
process.env.HOME = home;

const imagesDir = join(data, 'images');
const shotsDir = join(data, 'shots');
const localPng = join(home, 'local sample.png');
writeFileSync(localPng, PNG);

/* ---------- the text filter, in-process (same data dir the spawned backend uses) ---------- */
const { replaceInlineImages, sniffImageMime, storedImageBytes, pruneImageStore } = await import(
  pathToFileURL(join(root, 'server', 'images.mjs')).href
);
const imageFiles = () => {
  try {
    return readdirSync(imagesDir).filter((f) => !f.endsWith('.tmp')).sort();
  } catch {
    return [];
  }
};

const md = `before\n\n![a cat](data:image/png;base64,${PNG_B64})\n\nafter`;
const filtered = replaceInlineImages(md);
check('a markdown data URL becomes its reference', filtered.includes(`![a cat](${REF})`), filtered.slice(0, 120));
check('no inline base64 survives the filter', !filtered.includes('data:image'), filtered.slice(0, 120));
check('the surrounding text is untouched', filtered.startsWith('before\n\n') && filtered.endsWith('\n\nafter'), JSON.stringify(filtered));
check('the reference hash is sha256(base64) truncated to 32', imageFiles().includes(PNG_HASH), imageFiles().join(','));
check('a stored reference resolves to the original bytes', storedImageBytes(PNG_HASH)?.equals(PNG) === true);
check('the sniffed type is png', sniffImageMime(PNG) === 'image/png');
check('a non-image sniffs as null', sniffImageMime(Buffer.from('hello')) === null);

const twice = replaceInlineImages(`${md}\n\n![again](data:image/png;base64,${PNG_B64})`);
check('the same picture yields the same reference', twice.split(REF).length === 3, twice.slice(0, 80));
check('content-addressed: still one file on disk', imageFiles().length === 1, imageFiles().join(','));

const html = replaceInlineImages(`<img src="data:image/png;base64,${PNG_B64}" alt="p">`);
check('an HTML img src is replaced too', html === `<img src="${REF}" alt="p">`, html);
check('html keeps one file (same bytes)', imageFiles().length === 1, imageFiles().join(','));

const wrapped = `${PNG_B64.slice(0, 24)}\n${PNG_B64.slice(24, 48)}\n${PNG_B64.slice(48)}`;
const wrappedOut = replaceInlineImages(`![w](data:image/png;base64,${wrapped})`);
check('wrapped base64 hashes like the unwrapped form', wrappedOut === `![w](${REF})`, wrappedOut.slice(0, 90));

const byUrl = '![r](https://example.com/a.png) ![f](file:///C:/pics/a.png) ![rel](./a.png)';
check('URL-referenced images are kept as-is', replaceInlineImages(byUrl) === byUrl, replaceInlineImages(byUrl));
check('plain text is returned unchanged', replaceInlineImages('no images here') === 'no images here');
check('a non-image data URL is kept', replaceInlineImages('data:application/pdf;base64,AAAA') === 'data:application/pdf;base64,AAAA');
check('an oversized payload stays inline', replaceInlineImages(md, { maxBytes: 16 }) === md);
check('filtering twice is idempotent', replaceInlineImages(filtered) === filtered);
check('a malformed hash resolves to null', storedImageBytes('../righthandman.db') === null);
check('an unknown hash resolves to null', storedImageBytes('0'.repeat(32)) === null);

/* ---------- the panel's own copy must agree with the backend ---------- */
// The page card runs src/lib/image-ref.mjs (display only). A reference it shows has to be the one
// read_page returns, or an image opened from the card would not resolve.
const client = await import(pathToFileURL(join(root, 'src', 'lib', 'image-ref.mjs')).href);
const nodeSha = (value) => createHash('sha256').update(value).digest('hex');

check('the panel digest matches node:crypto for an empty string', client.sha256Hex('') === nodeSha(''));
check('the panel digest matches node:crypto for "abc"', client.sha256Hex('abc') === nodeSha('abc'));
let digestOk = true;
for (let n = 0; n <= 130; n += 1) {
  // Covers every padding length around the 55/56-byte block boundary, in one and two blocks.
  const sample = 'a'.repeat(n);
  if (client.sha256Hex(sample) !== nodeSha(sample)) digestOk = false;
}
check('the panel digest matches node:crypto across block boundaries', digestOk);
check('the panel digest handles UTF-8 input', client.sha256Hex('图表 🖼') === nodeSha('图表 🖼'));

const corpus = [
  md,
  filtered,
  `<img src="data:image/png;base64,${PNG_B64}" alt="p">`,
  `![w](data:image/png;base64,${wrapped})`,
  byUrl,
  'data:application/pdf;base64,AAAA',
  'plain text with no images',
  `![x](data:image/jpeg;base64,${Buffer.from('not really a jpeg').toString('base64')})`,
  `![bad](data:image/png;base64,AAAAA)`,
  `${md}\n${md}\n${html}`,
];
const disagreements = corpus.filter((doc) => client.replaceInlineImages(doc) !== replaceInlineImages(doc));
check('the panel and the backend produce identical references', disagreements.length === 0, disagreements[0]?.slice(0, 120));
check('the panel reference for the fixture is the expected one', client.replaceInlineImages(md).includes(REF));

/* ---------- end to end: read_page → view_image ---------- */
const child = spawn(process.execPath, [join(root, 'server', 'index.mjs')], {
  env: { ...process.env, USERPROFILE: home, HOME: home },
  stdio: 'ignore',
});

const base = `http://127.0.0.1:${port}`;
const auth = { Authorization: `Bearer ${token}` };
const waitUp = async () => {
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`${base}/health/live`)).ok) return true;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

const toolOutputs = (body) =>
  (body?.input ?? [])
    .filter((i) => i.type === 'function_call_output')
    .map((i) => ({ callId: i.call_id, output: i.output }));

/** Flatten a tool output (a string, or the [input_text, input_image] array) to its text parts */
const textOfOutput = (output) =>
  typeof output === 'string' ? output : (output ?? []).filter((p) => p.type === 'input_text').map((p) => p.text).join('\n');
const imagesOfOutput = (output) =>
  typeof output === 'string' ? [] : (output ?? []).filter((p) => p.type === 'input_image');

try {
  check('backend started', await waitUp());

  const page = {
    url: 'https://example.com/report',
    title: 'Report',
    kind: 'web',
    // The inline image appears twice with different alt text, next to a remote image that must survive.
    markdown:
      `# Report\n\n![chart](data:image/png;base64,${PNG_B64})\n\n` +
      `![again](data:image/png;base64,${PNG_B64})\n\n![remote](https://example.com/x.png)\n\nMEDNEEDLE body\n`,
  };

  script.push({ call: { name: 'read_page', args: {} } });
  // The next call has to use the reference the tool actually returned, so derive it from request 2.
  script.push((bodies) => {
    const out = textOfOutput(toolOutputs(bodies[1]).at(-1)?.output ?? '');
    const ref = /base64_encoded_image:\/\/[a-f0-9]{32}/.exec(out)?.[0] ?? '';
    return { call: { name: 'view_image', args: { url: ref } } };
  });
  script.push({ call: { name: 'view_image', args: { url: localPng } } });
  script.push({ call: { name: 'view_image', args: { url: pathToFileURL(localPng).href } } });
  // A Markdown title glued to the reference and an uppercased hash must still resolve.
  script.push({ call: { name: 'view_image', args: { url: `${REF} "chart"` } } });
  script.push({ call: { name: 'view_image', args: { url: `base64_encoded_image://${PNG_HASH.toUpperCase()}` } } });
  script.push({ call: { name: 'view_image', args: { url: `http://127.0.0.1:${upstreamPort}/x.png` } } });
  script.push({ text: 'done' });

  const blobsBefore = imageFiles().length;
  const res = await fetch(`${base}/chat`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ page, text: 'what does the chart show?' }),
  });
  const text = await res.text();
  check('the turn completes', res.status === 200 && text.includes('event: done') && !text.includes('event: error'), text.slice(-400));

  check('view_image is offered as a tool', (streamBodies[0]?.tools ?? []).some((t) => t.name === 'view_image'));

  const readOut = textOfOutput(toolOutputs(streamBodies[1]).at(-1)?.output ?? '');
  check('read_page returns the reference instead of the image', readOut.includes(REF), readOut.slice(0, 200));
  check('read_page sends no base64 upstream', !readOut.includes('data:image'), readOut.slice(0, 200));
  check('the second occurrence uses the same reference', readOut.split(REF).length === 3, readOut.slice(0, 200));
  check('a URL-referenced image is still in the text', readOut.includes('https://example.com/x.png'), readOut.slice(0, 300));
  check('the filtered body keeps the surrounding text', readOut.includes('MEDNEEDLE body'), readOut.slice(-120));
  check('the read_page tool event is streamed', /event: tool\ndata: .*"name":"read_page"/.test(text), text.slice(-400));

  const refImage = toolOutputs(streamBodies[2]).find((t) => t.callId === 'call_2');
  const refParts = imagesOfOutput(refImage?.output);
  check('view_image(ref) attaches the image', refParts.length === 1, JSON.stringify(refImage?.output)?.slice(0, 200));
  check('the attached image is the original picture', (refParts[0]?.image_url ?? '').startsWith(`data:image/png;base64,${PNG_B64.slice(0, 24)}`), String(refParts[0]?.image_url).slice(0, 80));

  const pathImage = imagesOfOutput(toolOutputs(streamBodies[3]).find((t) => t.callId === 'call_3')?.output);
  check('view_image(local path) attaches the image', pathImage.length === 1);
  const fileImage = imagesOfOutput(toolOutputs(streamBodies[4]).find((t) => t.callId === 'call_4')?.output);
  check('view_image(file: URL) attaches the image', fileImage.length === 1);
  const titled = imagesOfOutput(toolOutputs(streamBodies[5]).find((t) => t.callId === 'call_5')?.output);
  check('a reference followed by a Markdown title still resolves', titled.length === 1);
  const upper = imagesOfOutput(toolOutputs(streamBodies[6]).find((t) => t.callId === 'call_6')?.output);
  check('an uppercased hash still resolves', upper.length === 1);

  const refused = toolOutputs(streamBodies[7]).find((t) => t.callId === 'call_7');
  check('a loopback URL is refused', textOfOutput(refused?.output ?? '').includes('URL not allowed'), textOfOutput(refused?.output ?? '').slice(0, 200));
  check('the refused call attached no image', imagesOfOutput(refused?.output ?? '').length === 0);
  check('view_image events are streamed', /"name":"view_image"/.test(text), text.slice(-400));

  const metaMatch = /event: meta\ndata: (.*)\n/.exec(text);
  const conversationId = metaMatch ? JSON.parse(metaMatch[1]).conversationId : '';
  const conv = conversationId
    ? await fetch(`${base}/conversations/${encodeURIComponent(conversationId)}`, { headers: auth }).then((r) => r.json())
    : { messages: [] };
  const toolRows = (conv.messages ?? []).filter((m) => m.role === 'tool');
  const viewRow = toolRows.find((m) => m.toolName === 'view_image' && m.imagePath);
  check('the viewed image is persisted for replay', Boolean(viewRow), JSON.stringify(toolRows.map((m) => [m.toolName, m.imagePath])));
  check('the persisted shot file exists', Boolean(viewRow) && readdirSync(shotsDir).includes(viewRow.imagePath), readdirSync(shotsDir).join(','));
  check('the refused call is stored as failed', toolRows.some((m) => m.toolName === 'view_image' && m.toolFailed), JSON.stringify(toolRows.map((m) => [m.toolName, m.toolFailed])));

  // The page-level filter must dedupe: two identical images, no second blob (the corpus checks above
  // already stored the fixture, so "unchanged" is the precise assertion here).
  check('the conversation added no duplicate image blob', imageFiles().length === blobsBefore, imageFiles().join(','));
  check('the fixture blob is stored', imageFiles().includes(PNG_HASH), imageFiles().join(','));

  /* ---------- budget sweep ---------- */
  check('the sweep removes images beyond its budget', pruneImageStore({ maxBytes: 0 }) === blobsBefore);
  check('a pruned reference resolves to null', storedImageBytes(PNG_HASH) === null);
  check('the store is empty after the sweep', imageFiles().length === 0, imageFiles().join(','));
} finally {
  child.kill();
  await new Promise((r) => {
    if (child.exitCode !== null) return r();
    child.once('exit', r);
    setTimeout(r, 3000);
  });
  upstream.closeAllConnections?.();
  await new Promise((r) => upstream.close(r));
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Windows may hold the sqlite handle briefly; the temp dir is harmless */
  }
}

console.log(failures ? `\n${failures} failure(s)` : '\nall good');
process.exitCode = failures ? 1 : 0;
