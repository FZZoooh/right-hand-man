// Regression: proxy resolution order (system proxy -> env vars -> direct) and HTTP/SOCKS5 proxy transport.
// Run: node scripts/test-proxy.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { isWindowsBypassed, parseWindowsProxyServer, proxyFetch, resolveProxyForUrl } from '../server/proxy.mjs';

// 1. parseWindowsProxyServer
assert.deepEqual(parseWindowsProxyServer('127.0.0.1:7890'), {
  http: 'http://127.0.0.1:7890/',
  https: 'http://127.0.0.1:7890/',
});
assert.deepEqual(parseWindowsProxyServer('http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080'), {
  http: 'http://127.0.0.1:8080/',
  https: 'http://127.0.0.1:8443/',
});
assert.deepEqual(parseWindowsProxyServer('socks=127.0.0.1:1080'), {
  http: 'socks5://127.0.0.1:1080',
  https: 'socks5://127.0.0.1:1080',
});
assert.equal(parseWindowsProxyServer(''), null);

// 2. isWindowsBypassed
assert.equal(isWindowsBypassed(new URL('http://127.0.0.1:8787/'), ''), true);
assert.equal(isWindowsBypassed(new URL('http://127.0.0.1:8787/'), '<-loopback>'), false);
assert.equal(isWindowsBypassed(new URL('https://api.example.com/v1'), 'localhost;127.*;<local>'), false);
assert.equal(isWindowsBypassed(new URL('http://intranet/api'), '<local>'), true);
assert.equal(isWindowsBypassed(new URL('https://sub.corp.local/a'), '*.corp.local'), true);

// 3. Resolution priority: system proxy > env > direct
{
  const sys = {
    http: 'http://127.0.0.1:7890/',
    https: 'http://127.0.0.1:7891/',
    bypass: '<local>',
    platform: 'win32',
  };
  const env = {
    HTTP_PROXY: 'http://127.0.0.1:9000',
    HTTPS_PROXY: 'http://127.0.0.1:9001',
  };
  assert.equal(
    await resolveProxyForUrl('https://api.openai.com/v1/responses', { systemProxy: sys, env }),
    'http://127.0.0.1:7891/',
    'system proxy should take precedence over env',
  );
  assert.equal(
    await resolveProxyForUrl('http://127.0.0.1:8787/health', { systemProxy: sys, env }),
    null,
    'system proxy bypass should connect directly without falling back to env',
  );
  assert.equal(
    await resolveProxyForUrl('https://api.openai.com/v1/responses', { systemProxy: null, env }),
    'http://127.0.0.1:9001/',
    'when system proxy is absent, HTTPS_PROXY should be used',
  );
  assert.equal(
    await resolveProxyForUrl('http://example.com/a', { systemProxy: null, env }),
    'http://127.0.0.1:9000/',
    'when system proxy is absent, HTTP_PROXY should be used',
  );
  assert.equal(
    await resolveProxyForUrl('https://api.openai.com/v1/responses', {
      systemProxy: null,
      env: { ...env, NO_PROXY: 'openai.com' },
    }),
    null,
    'NO_PROXY should bypass env proxy',
  );
  assert.equal(
    await resolveProxyForUrl('https://api.openai.com/v1/responses', {
      systemProxy: null,
      env: { ALL_PROXY: 'socks5://127.0.0.1:1080' },
    }),
    'socks5://127.0.0.1:1080',
    'ALL_PROXY should be used as fallback',
  );
  assert.equal(
    await resolveProxyForUrl('https://api.openai.com/v1/responses', { systemProxy: null, env: {} }),
    null,
    'when both system proxy and env are absent, should connect directly',
  );
}

// 4. End-to-end HTTP proxy + SOCKS5 proxy + direct + abort + manual redirect
const targetServer = createServer((req, res) => {
  if (req.url === '/redirect') {
    res.writeHead(302, { location: '/echo' });
    res.end();
    return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        url: req.url,
        method: req.method,
        body: Buffer.concat(chunks).toString('utf8'),
        via: req.headers['x-via'] ?? 'direct',
      }),
    );
  });
});

let proxyHits = 0;
const httpProxy = createServer((req, res) => {
  proxyHits += 1;
  const target = new URL(req.url);
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const upstream = await fetch(target, {
      method: req.method,
      headers: { ...req.headers, 'x-via': 'http-proxy' },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
      redirect: 'manual',
    });
    res.writeHead(upstream.status, Object.fromEntries(upstream.headers.entries()));
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });
});

// Minimal SOCKS5 server forwarding to targetPort
const socksSockets = new Set();
const socksProxy = createNetServer((client) => {
  socksSockets.add(client);
  client.on('close', () => socksSockets.delete(client));
  let stage = 0;
  client.on('data', (chunk) => {
    if (stage === 0) {
      stage = 1;
      client.write(Buffer.from([0x05, 0x00]));
      return;
    }
    if (stage === 1) {
      stage = 2;
      const atyp = chunk[3];
      let portOffset;
      if (atyp === 0x01) portOffset = 8;
      else if (atyp === 0x03) portOffset = 5 + chunk[4];
      else portOffset = 20;
      const port = chunk.readUInt16BE(portOffset);
      import('node:net').then(({ connect }) => {
        const up = connect({ host: '127.0.0.1', port }, () => {
          socksSockets.add(up);
          up.on('close', () => socksSockets.delete(up));
          client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          client.pipe(up);
          up.pipe(client);
        });
        up.on('error', () => client.destroy());
      });
    }
  });
});

await new Promise((r) => targetServer.listen(0, '127.0.0.1', r));
await new Promise((r) => httpProxy.listen(0, '127.0.0.1', r));
await new Promise((r) => socksProxy.listen(0, '127.0.0.1', r));

const targetPort = targetServer.address().port;
const httpProxyPort = httpProxy.address().port;
const socksProxyPort = socksProxy.address().port;
const targetUrl = `http://127.0.0.1:${targetPort}/echo`;

try {
  // Direct
  {
    const res = await proxyFetch(
      targetUrl,
      { method: 'POST', body: 'hello' },
      { systemProxy: null, env: {} },
    );
    const json = await res.json();
    assert.equal(json.via, 'direct');
    assert.equal(json.body, 'hello');
  }

  // HTTP proxy via env
  {
    const res = await proxyFetch(
      targetUrl,
      { method: 'POST', body: 'via-http' },
      { systemProxy: null, env: { HTTP_PROXY: `http://127.0.0.1:${httpProxyPort}` } },
    );
    const json = await res.json();
    assert.equal(json.via, 'http-proxy');
    assert.equal(json.body, 'via-http');
    assert.equal(proxyHits, 1);
  }

  // System proxy (with <-loopback> so local test server is proxied) overrides env
  {
    const res = await proxyFetch(
      targetUrl,
      { method: 'POST', body: 'via-sys' },
      {
        systemProxy: {
          http: `http://127.0.0.1:${httpProxyPort}/`,
          https: `http://127.0.0.1:${httpProxyPort}/`,
          bypass: '<-loopback>',
          platform: 'win32',
        },
        env: { HTTP_PROXY: `socks5://127.0.0.1:${socksProxyPort}` },
      },
    );
    const json = await res.json();
    assert.equal(json.via, 'http-proxy');
    assert.equal(proxyHits, 2);
  }

  // SOCKS5 proxy via env
  {
    const res = await proxyFetch(
      targetUrl,
      { method: 'POST', body: 'via-socks' },
      { systemProxy: null, env: { ALL_PROXY: `socks5://127.0.0.1:${socksProxyPort}` } },
    );
    const json = await res.json();
    assert.equal(json.via, 'direct');
    assert.equal(json.body, 'via-socks');
    assert.equal(proxyHits, 2, 'SOCKS5 should not hit HTTP proxy');
  }

  // redirect: 'manual' should not follow 302
  {
    const res = await proxyFetch(
      `http://127.0.0.1:${targetPort}/redirect`,
      { redirect: 'manual' },
      { systemProxy: null, env: { HTTP_PROXY: `http://127.0.0.1:${httpProxyPort}` } },
    );
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/echo');
    await res.body?.cancel();
  }

  // AbortSignal
  {
    const ac = new AbortController();
    ac.abort(new Error('stop'));
    await assert.rejects(
      proxyFetch(targetUrl, { signal: ac.signal }, { systemProxy: null, env: { HTTP_PROXY: `http://127.0.0.1:${httpProxyPort}` } }),
    );
  }

  console.log('ok   proxy resolution and transport');
} finally {
  for (const s of socksSockets) s.destroy();
  targetServer.closeAllConnections?.();
  httpProxy.closeAllConnections?.();
  targetServer.close();
  httpProxy.close();
  socksProxy.close();
}
