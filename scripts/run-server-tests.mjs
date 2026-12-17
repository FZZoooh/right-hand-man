// Run the backend regressions concurrently (bounded worker pool) with a per-script deadline.
// A single wedged fetch/child must not consume the whole CI job or hide which script hung.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT_MS = 180_000;
const CONCURRENCY = Math.max(1, Math.min(availableParallelism(), 8));

const TESTS = [
  'test-extension-id.mjs',
  'test-upstream-url.mjs',
  'test-turn-integrity.mjs',
  'test-reasoning-replay.mjs',
  'test-turn-abort.mjs',
  'test-empty-stream.mjs',
  'test-incomplete-and-bad-body.mjs',
  'test-lifecycle-recover.mjs',
  'test-settings-webui.mjs',
  'test-tools-provider.mjs',
  'test-ssrf.mjs',
  'test-pdf-auth.mjs',
  'test-partial-failure.mjs',
  'test-auto-title.mjs',
  'test-debug-flag.mjs',
  'test-title-multi-segment.mjs',
  'test-truncated-stream.mjs',
  'test-chat-busy.mjs',
  'test-chat-edit.mjs',
  'test-stateful-fallback.mjs',
  'test-host.mjs',
  'test-tool-cap.mjs',
  'test-page-context.mjs',
  'test-i18n-chat.mjs',
  'test-sse-crlf.mjs',
  'test-pdf-limits.mjs',
  'test-pdf-enhanced.mjs',
  'test-history-page.mjs',
  'test-hist-time.mjs',
  'test-markdown-stream.mjs',
  'test-chat-stream.mjs',
  'test-edge-profile.mjs',
  'test-pdf-cancel.mjs',
  'test-upstream-error-cap.mjs',
  'test-i18n-guard.mjs',
  'test-migration.mjs',
  'test-cors-origin.mjs',
  'test-replace-sse.mjs',
  'test-attachments.mjs',
  'test-attachment-copy.mjs',
  'test-image-ref.mjs',
  'test-workspace-storage.mjs',
  'test-workspace.mjs',
  'test-artifact-tags.mjs',
  'test-artifact-preview.mjs',
  'test-quote-chips.mjs',
  'test-proxy.mjs',
  'test-suggest-queries.mjs',
];

function runOne(script) {
  return new Promise((resolve) => {
    const started = performance.now();
    const scriptPath = join(ROOT, 'scripts', script);
    const args = script === 'test-chat-stream.mjs' ? ['--experimental-strip-types', scriptPath] : [scriptPath];
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const outChunks = [];
    const errChunks = [];
    child.stdout.on('data', (chunk) => outChunks.push(chunk));
    child.stderr.on('data', (chunk) => errChunks.push(chunk));

    let settled = false;
    let timedOut = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        script,
        code,
        ms: Math.round(performance.now() - started),
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        timedOut,
      });
    };

    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      errChunks.push(Buffer.from(`\n[timeout] ${script} exceeded ${TIMEOUT_MS / 1000}s\n`));
      if (process.platform === 'win32') {
        // Kill the whole tree: the test may have spawned a backend that keeps stdio open.
        const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.on('close', () => finish(1));
        killer.on('error', () => {
          child.kill();
          finish(1);
        });
      } else {
        child.kill('SIGKILL');
        finish(1);
      }
    }, TIMEOUT_MS);
    timer.unref();

    child.on('error', (err) => {
      errChunks.push(Buffer.from(`\n[failed] ${script}: ${err.message}\n`));
      finish(1);
    });
    child.on('close', (code) => finish(code ?? 1));
  });
}

const totalStart = performance.now();
let nextIndex = 0;
let completed = 0;
let abortQueue = false;
const failed = [];

async function worker() {
  while (!abortQueue && nextIndex < TESTS.length) {
    const script = TESTS[nextIndex++];
    const res = await runOne(script);
    completed += 1;
    if (res.code === 0) {
      console.log(`[${completed}/${TESTS.length}] ✓ ${res.script} (${res.ms}ms)`);
    } else {
      abortQueue = true;
      failed.push(res);
      console.error(`[${completed}/${TESTS.length}] ✗ ${res.script} (exit ${res.code}, ${res.ms}ms)`);
      if (res.stdout.trim()) process.stderr.write(res.stdout);
      if (res.stderr.trim()) process.stderr.write(res.stderr);
    }
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, TESTS.length) }, () => worker()));

const totalMs = Math.round(performance.now() - totalStart);
if (failed.length > 0) {
  console.error(`\nFailed script(s): ${failed.map((f) => f.script).join(', ')}`);
  process.exit(failed[0].code || 1);
}
console.log(`\nAll ${TESTS.length} backend test scripts passed in ${totalMs}ms.`);
