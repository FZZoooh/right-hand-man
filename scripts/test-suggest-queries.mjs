// Regression: optional post-turn search-query suggestions (JSON response), provider inheritance vs
// dedicated suggestBaseUrl/suggestModel/suggestApiKey, /api/settings/test-suggest, SSE emission,
// and SQLite persistence on the final assistant message.
// Run: node scripts/test-suggest-queries.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stopChild, waitUp } from './test-process.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const home = mkdtempSync(join(tmpdir(), 'pageask-suggest-home-'));
const data = mkdtempSync(join(tmpdir(), 'pageask-suggest-data-'));
mkdirSync(join(home, '.config', 'righthandman'), { recursive: true });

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

const readBody = (req) =>
  new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
  });

const mainReqs = [];
const suggestReqs = [];

const makeUpstream = (log, queries) =>
  createServer(async (req, res) => {
    const body = req.method === 'POST' ? await readBody(req) : {};
    log.push({ method: req.method, path: req.url, auth: req.headers.authorization, body });
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'fake' }] }));
    }
    if (req.url.endsWith('/chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          id: 'chatcmpl_suggest',
          choices: [{ message: { role: 'assistant', content: JSON.stringify({ queries }) } }],
        }),
      );
    }
    if (!req.url.endsWith('/responses')) return res.writeHead(404).end();
    if (!body.stream) {
      const isSuggest = String(body.instructions ?? '').includes('{"queries"');
      const text = isSuggest ? `\`\`\`json\n${JSON.stringify({ queries })}\n\`\`\`` : 'Short Title';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          id: isSuggest ? 'resp_suggest' : 'resp_title',
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
          usage: { input_tokens: 4, output_tokens: 8 },
        }),
      );
    }
    const answerText = 'Hugh Loebner died in December 2016 and the final Loebner Prize ran in 2019.';
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write(
      `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: answerText })}\n\n`,
    );
    res.write(
      `event: response.completed\ndata: ${JSON.stringify({
        type: 'response.completed',
        response: {
          id: 'resp_answer',
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'output_text', text: answerText }] }],
          usage: { input_tokens: 10, output_tokens: 15 },
        },
      })}\n\n`,
    );
    res.end();
  });

const mainPort = await freePort();
const suggestPort = await freePort();
const mainUpstream = makeUpstream(mainReqs, ['Hugh Loebner died 2016', 'Loebner Prize final 2019', 'Hugh Loebner died 2016']);
const suggestUpstream = makeUpstream(suggestReqs, ['AISB Loebner Prize 2019 funding']);
await new Promise((r) => mainUpstream.listen(mainPort, '127.0.0.1', r));
await new Promise((r) => suggestUpstream.listen(suggestPort, '127.0.0.1', r));

const port = await freePort();
writeFileSync(
  join(home, '.config', 'righthandman', 'settings.json'),
  JSON.stringify({
    baseUrl: `http://127.0.0.1:${mainPort}`,
    model: 'main-model',
    apiKey: 'main-key',
    state: 'off',
    port,
    token: '',
    dataDir: data,
  }),
);

const child = spawn(process.execPath, [join(root, 'server', 'index.mjs')], {
  env: { ...process.env, USERPROFILE: home, HOME: home },
  stdio: 'ignore',
});

const base = `http://127.0.0.1:${port}`;

try {
  check('backend started', await waitUp(base, { child }));

  // 1. Off by default: no suggestion request when suggestQueries is omitted
  const resOff = await fetch(`${base}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      page: { url: 'https://example.com/off', title: 'Off', markdown: 'Body', kind: 'web' },
      text: 'Hello',
    }),
  });
  const sseOff = await resOff.text();
  check('no suggestions event when disabled', !/event: suggestions\n/.test(sseOff));

  // 2. Enabled with inherited provider: parses fenced JSON, deduplicates, emits SSE, persists to DB
  mainReqs.length = 0;
  const resOn = await fetch(`${base}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      page: { url: 'https://example.com/on', title: 'On', markdown: 'Body', kind: 'web' },
      text: 'When did Loebner die?',
      suggestQueries: true,
    }),
  });
  const sseOn = await resOn.text();
  const metaMatch = sseOn.match(/event: meta\ndata: (.+)\n\n/);
  const sugMatch = sseOn.match(/event: suggestions\ndata: (.+)\n\n/);
  const convId = metaMatch ? JSON.parse(metaMatch[1]).conversationId : null;
  const sugPayload = sugMatch ? JSON.parse(sugMatch[1]) : null;
  check('suggestions SSE emitted', Boolean(sugPayload), sseOn.slice(-400));
  check(
    'suggestions deduplicated and parsed from fenced JSON',
    JSON.stringify(sugPayload?.queries) === JSON.stringify(['Hugh Loebner died 2016', 'Loebner Prize final 2019']),
    JSON.stringify(sugPayload),
  );
  const suggestCallMain = mainReqs.find((r) => !r.body.stream && String(r.body.instructions ?? '').includes('{"queries"'));
  check(
    'inherited suggest call includes assistant final reply text',
    String(suggestCallMain?.body?.input?.[0]?.content?.[0]?.text ?? '').includes('Hugh Loebner died in December 2016'),
  );

  const conv = await (await fetch(`${base}/conversations/${encodeURIComponent(convId)}`)).json();
  const assistantRow = conv.messages.find((m) => m.role === 'assistant');
  check(
    'suggestions persisted on assistant message in SQLite',
    JSON.stringify(assistantRow?.searchQueries) === JSON.stringify(['Hugh Loebner died 2016', 'Loebner Prize final 2019']),
    JSON.stringify(assistantRow?.searchQueries),
  );

  // 3. Configure separate suggest provider via /api/settings + test-suggest
  const savedView = await (
    await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({
        suggestBaseUrl: `http://127.0.0.1:${suggestPort}`,
        suggestModel: 'fast-suggest-model',
        suggestApiKey: 'suggest-key',
      }),
    })
  ).json();
  check('settings view reports dedicated suggest provider', savedView.suggestModel === 'fast-suggest-model' && savedView.hasSuggestKey === true);

  const health = await (await fetch(`${base}/health`)).json();
  check(
    'health exposes resolved suggest provider',
    health.suggestBaseUrl === `http://127.0.0.1:${suggestPort}` && health.suggestModel === 'fast-suggest-model',
    JSON.stringify(health),
  );

  const testRes = await (
    await fetch(`${base}/api/settings/test-suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({}),
    })
  ).json();
  check('test-suggest succeeds against dedicated provider', testRes.ok === true && testRes.model === 'fast-suggest-model', JSON.stringify(testRes));
  check(
    'test-suggest used dedicated key',
    suggestReqs.some((r) => r.method === 'GET' && r.path === '/v1/models' && r.auth === 'Bearer suggest-key'),
  );

  // 4. Chat with dedicated suggest provider routes only suggestions there
  suggestReqs.length = 0;
  const resDedicated = await fetch(`${base}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      page: { url: 'https://example.com/dedicated', title: 'Ded', markdown: 'Body', kind: 'web' },
      text: 'Check funding',
      suggestQueries: true,
    }),
  });
  const sseDedicated = await resDedicated.text();
  const dedMatch = sseDedicated.match(/event: suggestions\ndata: (.+)\n\n/);
  check(
    'dedicated provider returned its suggestion query',
    JSON.stringify(dedMatch ? JSON.parse(dedMatch[1]).queries : null) === JSON.stringify(['AISB Loebner Prize 2019 funding']),
  );
  check(
    'dedicated provider received model and key',
    suggestReqs.some((r) => r.path === '/v1/responses' && r.body.model === 'fast-suggest-model' && r.auth === 'Bearer suggest-key'),
  );

  // 4b. Switch suggestApi to chat-completions and verify protocol validation + /v1/chat/completions
  const badApiRes = await fetch(`${base}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ suggestApi: 'bogus' }),
  });
  const badApiBody = await badApiRes.json();
  check('invalid suggestApi rejected with 400', badApiRes.status === 400 && badApiBody.code === 'settings.invalid_suggest_api');

  const chatApiSaved = await (
    await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ suggestApi: 'chat-completions' }),
    })
  ).json();
  check('suggestApi saved as chat-completions', chatApiSaved.suggestApi === 'chat-completions');

  suggestReqs.length = 0;
  const resChatApi = await fetch(`${base}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      page: { url: 'https://example.com/chat-api', title: 'ChatAPI', markdown: 'Body', kind: 'web' },
      text: 'Check funding via chat completions',
      suggestQueries: true,
    }),
  });
  const sseChatApi = await resChatApi.text();
  const chatApiMatch = sseChatApi.match(/event: suggestions\ndata: (.+)\n\n/);
  check(
    'chat-completions suggestApi returned queries',
    JSON.stringify(chatApiMatch ? JSON.parse(chatApiMatch[1]).queries : null) === JSON.stringify(['AISB Loebner Prize 2019 funding']),
    sseChatApi.slice(-300),
  );
  check(
    'chat-completions suggestApi hit /v1/chat/completions with messages array',
    suggestReqs.some(
      (r) =>
        r.path === '/v1/chat/completions' &&
        r.body.model === 'fast-suggest-model' &&
        Array.isArray(r.body.messages) &&
        r.body.messages.length === 2,
    ),
    JSON.stringify(suggestReqs.map((r) => ({ path: r.path, keys: Object.keys(r.body) }))),
  );

  // 5. Clearing fields restores inheritance
  const clearedView = await (
    await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ suggestBaseUrl: '', suggestModel: '', clearSuggestApiKey: true }),
    })
  ).json();
  check('clearing suggest fields restores inheritance', clearedView.suggestBaseUrl === '' && clearedView.suggestModel === '' && clearedView.hasSuggestKey === false);
} finally {
  await stopChild(child);
  mainUpstream.closeAllConnections?.();
  suggestUpstream.closeAllConnections?.();
  await Promise.all([
    new Promise((r) => mainUpstream.close(r)),
    new Promise((r) => suggestUpstream.close(r)),
  ]);
  try {
    rmSync(home, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  } catch {
    /* temp cleanup */
  }
}

if (failures) process.exit(1);
