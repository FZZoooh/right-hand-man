/**
 * Outbound proxy-aware fetch:
 *   1. System proxy (Windows registry / macOS scutil / Linux gsettings), if enabled and target is not bypassed.
 *   2. Environment variables (HTTPS_PROXY / HTTP_PROXY / ALL_PROXY / NO_PROXY), if set and target is not bypassed.
 *   3. Direct connection via native fetch().
 *
 * Uses Node built-ins only (node:http, node:https, node:net, node:tls, node:stream, node:child_process).
 */
import { execFile } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as netConnect, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SYSTEM_PROXY_TTL_MS = 5000;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);
const MAX_REDIRECTS = 20;

let cachedSystemProxy = null;
let cachedAt = 0;

export function clearProxyCache() {
  cachedSystemProxy = null;
  cachedAt = 0;
}

function bareHost(hostname) {
  let host = String(hostname ?? '').trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host.replace(/\.$/, '');
}

function defaultPort(protocol) {
  return protocol === 'https:' ? 443 : 80;
}

function isLoopbackHost(host) {
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1') return true;
  if (host.startsWith('127.')) return /^127\.\d+\.\d+\.\d+$/.test(host);
  return false;
}

function normalizeProxyUrl(raw, fallbackScheme = 'http') {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `${fallbackScheme}://${trimmed}`;
  try {
    const u = new URL(withScheme);
    if (!u.hostname) return null;
    return u;
  } catch {
    return null;
  }
}

/**
 * Parse Windows `ProxyServer` value:
 *   - single proxy: "127.0.0.1:7890" or "http://127.0.0.1:7890"
 *   - per-protocol: "http=127.0.0.1:7890;https=127.0.0.1:7890;socks=127.0.0.1:7891"
 */
export function parseWindowsProxyServer(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (!text.includes('=')) {
    const u = normalizeProxyUrl(text, 'http');
    return u ? { http: u.href, https: u.href } : null;
  }
  const map = {};
  for (const part of text.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const proto = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1).trim();
    if (!val) continue;
    const scheme = proto === 'socks' || proto === 'socks5' ? 'socks5' : 'http';
    const u = normalizeProxyUrl(val, scheme);
    if (u) map[proto] = u.href;
  }
  const http = map.http ?? map.socks ?? map.socks5 ?? null;
  const https = map.https ?? map.socks ?? map.socks5 ?? null;
  if (!http && !https) return null;
  return { http, https };
}

function wildcardToRegex(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

function matchesBypassPattern(targetUrl, pattern) {
  let p = pattern.trim().toLowerCase();
  if (!p) return false;
  const host = bareHost(targetUrl.hostname);
  const port = targetUrl.port || String(defaultPort(targetUrl.protocol));

  if (p === '<local>') {
    return isLoopbackHost(host) || !host.includes('.');
  }
  if (p === '*') return true;

  // Strip optional scheme prefix in bypass rule (e.g. "http://*.local")
  const schemeIdx = p.indexOf('://');
  if (schemeIdx !== -1) {
    const ruleScheme = p.slice(0, schemeIdx + 1);
    if (ruleScheme !== targetUrl.protocol) return false;
    p = p.slice(schemeIdx + 3);
  }

  let ruleHost = p;
  let rulePort = null;
  if (p.startsWith('[')) {
    const endBracket = p.indexOf(']');
    if (endBracket !== -1) {
      ruleHost = p.slice(1, endBracket);
      const rest = p.slice(endBracket + 1);
      if (rest.startsWith(':')) rulePort = rest.slice(1);
    }
  } else {
    const colon = p.lastIndexOf(':');
    if (colon !== -1 && /^\d+$/.test(p.slice(colon + 1))) {
      ruleHost = p.slice(0, colon);
      rulePort = p.slice(colon + 1);
    }
  }
  if (rulePort && rulePort !== port) return false;

  if (ruleHost.includes('*')) {
    return wildcardToRegex(ruleHost).test(host);
  }
  const cleanRule = ruleHost.startsWith('.') ? ruleHost.slice(1) : ruleHost;
  return host === cleanRule || host.endsWith(`.${cleanRule}`);
}

export function isWindowsBypassed(targetUrl, overrideStr) {
  const host = bareHost(targetUrl.hostname);
  const entries = String(overrideStr ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const explicitNoLoopback = entries.some((e) => e.toLowerCase() === '<-loopback>');
  // WinINet bypasses loopback by default unless <-loopback> is explicitly requested.
  if (!explicitNoLoopback && isLoopbackHost(host)) return true;
  return entries.some((entry) => entry.toLowerCase() !== '<-loopback>' && matchesBypassPattern(targetUrl, entry));
}

export function isNoProxyMatched(targetUrl, noProxyStr) {
  const raw = String(noProxyStr ?? '').trim();
  if (!raw) return false;
  const entries = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return entries.some((entry) => matchesBypassPattern(targetUrl, entry));
}

async function readWindowsSystemProxy() {
  try {
    const { stdout } = await execFileAsync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { timeout: 2000, windowsHide: true },
    );
    let enabled = false;
    let server = '';
    let override = '';
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/^\s*(\S+)\s+REG_\w+\s+(.*)$/);
      if (!m) continue;
      const [, name, value] = m;
      if (name === 'ProxyEnable') enabled = Number.parseInt(value.trim(), 0) === 1;
      else if (name === 'ProxyServer') server = value.trim();
      else if (name === 'ProxyOverride') override = value.trim();
    }
    if (!enabled || !server) return null;
    const proxies = parseWindowsProxyServer(server);
    if (!proxies) return null;
    return { ...proxies, bypass: override, platform: 'win32' };
  } catch {
    return null;
  }
}

async function readDarwinSystemProxy() {
  try {
    const { stdout } = await execFileAsync('scutil', ['--proxy'], { timeout: 2000 });
    const getNum = (k) => {
      const m = stdout.match(new RegExp(`\\b${k}\\s*:\\s*(\\d+)`));
      return m ? Number(m[1]) : 0;
    };
    const getStr = (k) => {
      const m = stdout.match(new RegExp(`\\b${k}\\s*:\\s*([^\\r\\n]+)`));
      return m ? m[1].trim() : '';
    };
    const http =
      getNum('HTTPEnable') === 1 && getStr('HTTPProxy')
        ? normalizeProxyUrl(`${getStr('HTTPProxy')}:${getNum('HTTPPort') || 80}`, 'http')?.href ?? null
        : null;
    const https =
      getNum('HTTPSEnable') === 1 && getStr('HTTPSProxy')
        ? normalizeProxyUrl(`${getStr('HTTPSProxy')}:${getNum('HTTPSPort') || 443}`, 'http')?.href ?? null
        : null;
    const socks =
      getNum('SOCKSEnable') === 1 && getStr('SOCKSProxy')
        ? normalizeProxyUrl(`${getStr('SOCKSProxy')}:${getNum('SOCKSPort') || 1080}`, 'socks5')?.href ?? null
        : null;

    if (!http && !https && !socks) return null;
    const exceptions = [];
    const exBlock = stdout.match(/ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/);
    if (exBlock) {
      for (const line of exBlock[1].split(/\r?\n/)) {
        const item = line.match(/^\s*\d+\s*:\s*(.+)$/);
        if (item) exceptions.push(item[1].trim());
      }
    }
    return {
      http: http ?? socks,
      https: https ?? socks,
      bypassList: exceptions,
      platform: 'darwin',
    };
  } catch {
    return null;
  }
}

async function readLinuxSystemProxy() {
  try {
    const { stdout: modeOut } = await execFileAsync(
      'gsettings',
      ['get', 'org.gnome.system.proxy', 'mode'],
      { timeout: 2000 },
    );
    if (modeOut.trim().replace(/^'|'$/g, '') !== 'manual') return null;

    const readPair = async (sub, scheme) => {
      try {
        const [{ stdout: hOut }, { stdout: pOut }] = await Promise.all([
          execFileAsync('gsettings', ['get', `org.gnome.system.proxy.${sub}`, 'host'], { timeout: 2000 }),
          execFileAsync('gsettings', ['get', `org.gnome.system.proxy.${sub}`, 'port'], { timeout: 2000 }),
        ]);
        const host = hOut.trim().replace(/^'|'$/g, '');
        const port = Number.parseInt(pOut.trim(), 10);
        if (!host || !Number.isFinite(port) || port <= 0) return null;
        return normalizeProxyUrl(`${host}:${port}`, scheme)?.href ?? null;
      } catch {
        return null;
      }
    };

    const [http, https, socks] = await Promise.all([
      readPair('http', 'http'),
      readPair('https', 'http'),
      readPair('socks', 'socks5'),
    ]);
    if (!http && !https && !socks) return null;

    let bypassList = [];
    try {
      const { stdout: igOut } = await execFileAsync(
        'gsettings',
        ['get', 'org.gnome.system.proxy', 'ignore-hosts'],
        { timeout: 2000 },
      );
      const matches = igOut.match(/'([^']+)'/g);
      if (matches) bypassList = matches.map((s) => s.slice(1, -1));
    } catch {
      /* ignore */
    }
    return { http: http ?? socks, https: https ?? socks, bypassList, platform: 'linux' };
  } catch {
    return null;
  }
}

async function getSystemProxy() {
  const now = Date.now();
  if (now - cachedAt < SYSTEM_PROXY_TTL_MS) return cachedSystemProxy;
  let result = null;
  if (process.platform === 'win32') result = await readWindowsSystemProxy();
  else if (process.platform === 'darwin') result = await readDarwinSystemProxy();
  else if (process.platform === 'linux') result = await readLinuxSystemProxy();
  cachedSystemProxy = result;
  cachedAt = Date.now();
  return result;
}

/**
 * Resolve the proxy URL for `targetUrl`:
 *   1. System proxy (if enabled); returns null if target matches system bypass list.
 *   2. Env vars (HTTPS_PROXY / HTTP_PROXY / ALL_PROXY, respecting NO_PROXY).
 *   3. null (connect directly).
 *
 * `options.systemProxy` and `options.env` are injectable for testing.
 */
export async function resolveProxyForUrl(targetUrl, options = {}) {
  const url = targetUrl instanceof URL ? targetUrl : new URL(String(targetUrl));
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const sys = options.systemProxy !== undefined ? options.systemProxy : await getSystemProxy();
  if (sys) {
    const selected = url.protocol === 'https:' ? sys.https : sys.http;
    if (selected) {
      let bypassed = false;
      if (sys.platform === 'win32' || sys.bypass !== undefined) {
        bypassed = isWindowsBypassed(url, sys.bypass);
      } else if (Array.isArray(sys.bypassList)) {
        const host = bareHost(url.hostname);
        bypassed = isLoopbackHost(host) || sys.bypassList.some((p) => matchesBypassPattern(url, p));
      }
      return bypassed ? null : selected;
    }
  }

  const env = options.env ?? process.env;
  const noProxy = env.NO_PROXY ?? env.no_proxy ?? '';
  if (isNoProxyMatched(url, noProxy)) return null;

  const rawEnvProxy =
    url.protocol === 'https:'
      ? env.HTTPS_PROXY ?? env.https_proxy ?? env.ALL_PROXY ?? env.all_proxy
      : env.HTTP_PROXY ?? env.http_proxy ?? env.ALL_PROXY ?? env.all_proxy;
  if (!rawEnvProxy) return null;

  const parsed = normalizeProxyUrl(rawEnvProxy, 'http');
  return parsed ? parsed.href : null;
}

function createSocketReader(socket) {
  let stash = Buffer.alloc(0);

  const readUntil = (predicate, signal, maxBytes, closedMsg) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const result = predicate(stash);
        if (result === null) return false;
        cleanup();
        stash = result.rest;
        resolve(result.value);
        return true;
      };
      const onAbort = () => {
        cleanup();
        const err = signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
        socket.destroy(err);
        reject(err);
      };
      const onError = (err) => {
        cleanup();
        reject(err);
      };
      const onClose = () => {
        cleanup();
        reject(new Error(closedMsg));
      };
      const onData = (chunk) => {
        stash = stash.length === 0 ? chunk : Buffer.concat([stash, chunk]);
        if (maxBytes && stash.length > maxBytes) {
          cleanup();
          socket.destroy();
          reject(new Error('Proxy response header too large'));
          return;
        }
        check();
      };
      const cleanup = () => {
        socket.off('data', onData);
        socket.off('error', onError);
        socket.off('close', onClose);
        signal?.removeEventListener('abort', onAbort);
      };
      if (signal?.aborted) return onAbort();
      if (check()) return;
      signal?.addEventListener('abort', onAbort, { once: true });
      socket.on('data', onData);
      socket.on('error', onError);
      socket.on('close', onClose);
    });

  return {
    readHeaders(signal) {
      return readUntil(
        (buf) => {
          const idx = buf.indexOf('\r\n\r\n');
          if (idx === -1) return null;
          return { value: buf.subarray(0, idx).toString('latin1'), rest: buf.subarray(idx + 4) };
        },
        signal,
        64 * 1024,
        'Proxy closed connection before completing tunnel',
      );
    },
    readExact(count, signal) {
      return readUntil(
        (buf) => (buf.length >= count ? { value: buf.subarray(0, count), rest: buf.subarray(count) } : null),
        signal,
        0,
        'SOCKS5 proxy closed connection unexpectedly',
      );
    },
    flush() {
      if (stash.length > 0) {
        socket.unshift(stash);
        stash = Buffer.alloc(0);
      }
    },
  };
}

function connectSocket(opts, isTls, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      const err = signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
      sock.destroy(err);
      reject(err);
    };
    const onConnect = () => {
      cleanup();
      resolve(sock);
    };
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      sock.off(isTls ? 'secureConnect' : 'connect', onConnect);
      sock.off('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const sock = isTls ? tlsConnect(opts) : netConnect(opts);
    if (signal?.aborted) {
      const err = signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
      sock.destroy(err);
      return reject(err);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    sock.once(isTls ? 'secureConnect' : 'connect', onConnect);
    sock.once('error', onError);
  });
}

async function openHttpTunnel(proxyUrl, targetUrl, signal) {
  const proxyPort = Number(proxyUrl.port) || (proxyUrl.protocol === 'https:' ? 443 : 80);
  const targetHost = bareHost(targetUrl.hostname);
  const targetPort = Number(targetUrl.port) || defaultPort(targetUrl.protocol);
  const connectHost = targetHost.includes(':') ? `[${targetHost}]` : targetHost;
  const authority = `${connectHost}:${targetPort}`;

  const socket = await connectSocket(
    {
      host: bareHost(proxyUrl.hostname),
      port: proxyPort,
      ...(proxyUrl.protocol === 'https:' && !isIP(bareHost(proxyUrl.hostname))
        ? { servername: bareHost(proxyUrl.hostname) }
        : {}),
    },
    proxyUrl.protocol === 'https:',
    signal,
  );

  const lines = [`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`, 'Connection: keep-alive'];
  if (proxyUrl.username || proxyUrl.password) {
    const creds = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`;
    lines.push(`Proxy-Authorization: Basic ${Buffer.from(creds).toString('base64')}`);
  }
  lines.push('', '');
  socket.write(lines.join('\r\n'));

  const reader = createSocketReader(socket);
  const head = await reader.readHeaders(signal);
  const statusLine = head.split('\r\n')[0] ?? '';
  const m = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/);
  const status = m ? Number(m[1]) : 0;
  if (status !== 200) {
    socket.destroy();
    throw new Error(`Proxy CONNECT failed: ${statusLine || 'invalid response'}`);
  }
  reader.flush();
  return socket;
}

async function openSocks5Tunnel(proxyUrl, targetUrl, signal) {
  const proxyPort = Number(proxyUrl.port) || 1080;
  const socket = await connectSocket({ host: bareHost(proxyUrl.hostname), port: proxyPort }, false, signal);

  const reader = createSocketReader(socket);
  try {
    const hasAuth = Boolean(proxyUrl.username || proxyUrl.password);
    socket.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
    const greeting = await reader.readExact(2, signal);
    if (greeting[0] !== 0x05) throw new Error('Invalid SOCKS5 greeting response');

    if (greeting[1] === 0x02) {
      if (!hasAuth) throw new Error('SOCKS5 proxy requires authentication');
      const user = Buffer.from(decodeURIComponent(proxyUrl.username));
      const pass = Buffer.from(decodeURIComponent(proxyUrl.password));
      socket.write(Buffer.concat([Buffer.from([0x01, user.length]), user, Buffer.from([pass.length]), pass]));
      const authRes = await reader.readExact(2, signal);
      if (authRes[1] !== 0x00) throw new Error('SOCKS5 authentication failed');
    } else if (greeting[1] !== 0x00) {
      throw new Error('SOCKS5 proxy rejected authentication methods');
    }

    const hostBuf = Buffer.from(bareHost(targetUrl.hostname), 'utf8');
    if (hostBuf.length > 255) throw new Error('Hostname too long for SOCKS5');
    const port = Number(targetUrl.port) || defaultPort(targetUrl.protocol);
    const portBuf = Buffer.from([(port >> 8) & 0xff, port & 0xff]);
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]));

    const replyHead = await reader.readExact(4, signal);
    if (replyHead[0] !== 0x05 || replyHead[1] !== 0x00) {
      throw new Error(`SOCKS5 connect failed (code ${replyHead[1]})`);
    }
    const atyp = replyHead[3];
    if (atyp === 0x01) await reader.readExact(6, signal);
    else if (atyp === 0x04) await reader.readExact(18, signal);
    else if (atyp === 0x03) {
      const lenBuf = await reader.readExact(1, signal);
      await reader.readExact(lenBuf[0] + 2, signal);
    }
    reader.flush();
    return socket;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

async function toBodyBuffer(body) {
  if (body == null) return null;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (Buffer.isBuffer(body)) return body;
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  return Buffer.from(String(body));
}

function incomingToResponse(incoming) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(incoming.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else {
      headers.set(k, String(v));
    }
  }
  const status = incoming.statusCode ?? 502;
  const body = NULL_BODY_STATUS.has(status) ? null : Readable.toWeb(incoming);
  return new Response(body, {
    status,
    statusText: incoming.statusMessage ?? '',
    headers,
  });
}

async function sendOverProxy(proxyUrlStr, targetUrl, reqOpts) {
  const proxyUrl = new URL(proxyUrlStr);
  const { method, headers, bodyBuf, signal } = reqOpts;
  const outHeaders = {};
  headers.forEach((value, key) => {
    outHeaders[key] = value;
  });

  const isSocks = proxyUrl.protocol === 'socks:' || proxyUrl.protocol === 'socks5:' || proxyUrl.protocol === 'socks5h:';
  const isHttpsTarget = targetUrl.protocol === 'https:';
  let transportSocket = null;

  if (isSocks) {
    const rawSock = await openSocks5Tunnel(proxyUrl, targetUrl, signal);
    if (isHttpsTarget) {
      const targetHost = bareHost(targetUrl.hostname);
      transportSocket = await connectSocket(
        { socket: rawSock, ...(isIP(targetHost) ? {} : { servername: targetHost }) },
        true,
        signal,
      );
    } else {
      transportSocket = rawSock;
    }
  } else if (isHttpsTarget) {
    const rawSock = await openHttpTunnel(proxyUrl, targetUrl, signal);
    const targetHost = bareHost(targetUrl.hostname);
    transportSocket = await connectSocket(
      { socket: rawSock, ...(isIP(targetHost) ? {} : { servername: targetHost }) },
      true,
      signal,
    );
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let req;
    const onAbort = () => {
      const err = signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError');
      req?.destroy(err);
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
    if (signal?.aborted) {
      transportSocket?.destroy();
      return reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
    }

    const requestFn = transportSocket
      ? isHttpsTarget
        ? httpsRequest
        : httpRequest
      : proxyUrl.protocol === 'https:'
        ? httpsRequest
        : httpRequest;

    let options;
    if (transportSocket) {
      options = {
        agent: false,
        createConnection: () => transportSocket,
        hostname: bareHost(targetUrl.hostname),
        port: Number(targetUrl.port) || defaultPort(targetUrl.protocol),
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method,
        headers: { ...outHeaders, host: targetUrl.host },
      };
    } else {
      // Plain HTTP target via HTTP(S) proxy uses absolute-form URI.
      const proxyPort = Number(proxyUrl.port) || (proxyUrl.protocol === 'https:' ? 443 : 80);
      const proxyHeaders = { ...outHeaders, host: targetUrl.host };
      if (proxyUrl.username || proxyUrl.password) {
        const creds = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`;
        proxyHeaders['proxy-authorization'] = `Basic ${Buffer.from(creds).toString('base64')}`;
      }
      options = {
        agent: false,
        hostname: bareHost(proxyUrl.hostname),
        port: proxyPort,
        path: targetUrl.href,
        method,
        headers: proxyHeaders,
      };
    }

    req = requestFn(options, (res) => {
      if (settled) return;
      settled = true;
      res.once('close', () => signal?.removeEventListener('abort', onAbort));
      resolve(incomingToResponse(res));
    });
    req.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    signal?.addEventListener('abort', onAbort, { once: true });

    if (bodyBuf && bodyBuf.length > 0) {
      if (!headers.has('content-length')) req.setHeader('content-length', String(bodyBuf.length));
      req.end(bodyBuf);
    } else {
      req.end();
    }
  });
}

/**
 * Drop-in replacement for `fetch()` that honors system proxy -> env proxy -> direct connection.
 */
export async function proxyFetch(input, init = {}, proxyOptions = {}) {
  const isReq = input instanceof Request;
  let currentUrl = new URL(isReq ? input.url : String(input));
  let method = String(init?.method ?? (isReq ? input.method : 'GET')).toUpperCase();
  const headers = new Headers(init?.headers ?? (isReq ? input.headers : undefined));
  const signal = init?.signal ?? (isReq ? input.signal : undefined);
  const redirectMode = init?.redirect ?? (isReq ? input.redirect : 'follow');
  let bodyBuf = await toBodyBuffer(init?.body ?? (isReq && input.body ? input.body : null));

  for (let redirects = 0; ; redirects += 1) {
    const proxyUrlStr = await resolveProxyForUrl(currentUrl, proxyOptions);
    const res = proxyUrlStr
      ? await sendOverProxy(proxyUrlStr, currentUrl, { method, headers, bodyBuf, signal })
      : await fetch(currentUrl, {
          method,
          headers,
          body: bodyBuf,
          signal,
          redirect: 'manual',
        });

    if (redirectMode === 'manual' || !REDIRECT_STATUS.has(res.status)) return res;
    const location = res.headers.get('location');
    if (!location) return res;
    await res.body?.cancel().catch(() => {});
    if (redirectMode === 'error') throw new TypeError('Failed to fetch: redirect mode is error');
    if (redirects >= MAX_REDIRECTS) throw new TypeError('Failed to fetch: too many redirects');

    const nextUrl = new URL(location, currentUrl);
    if (nextUrl.origin !== currentUrl.origin) headers.delete('authorization');
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
      method = 'GET';
      bodyBuf = null;
      headers.delete('content-type');
      headers.delete('content-length');
    }
    currentUrl = nextUrl;
  }
}
