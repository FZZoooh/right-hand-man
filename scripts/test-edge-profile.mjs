// Regression: -ProfileName is user input and used to be passed to Remove-Item. The test only
// exercises -ValidateOnly, so it never builds, launches Edge, or deletes a profile.
// Run: node scripts/test-edge-profile.mjs
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(root, 'scripts', 'edge-test.ps1');

if (process.platform !== 'win32') {
  console.log('skip: edge-test.ps1 is Windows-only');
  process.exit(0);
}

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !extra ? '' : ` — ${extra}`}`);
  if (!ok) failures += 1;
};

// Batch all three -ValidateOnly cases in one PowerShell process so we pay startup cost once.
const escapedScript = script.replace(/'/g, "''");
const command = [
  "$ErrorActionPreference = 'Stop'",
  `$script = '${escapedScript}'`,
  'function Run-Case([string]$label, [string]$profileName) {',
  "  $ok = $true; $out = ''; $err = ''",
  '  try {',
  '    $lines = if ($profileName) { & $script -ProfileName $profileName -ValidateOnly 6>&1 } else { & $script -ValidateOnly 6>&1 }',
  '    $out = ($lines | Out-String).Trim()',
  '  } catch {',
  '    $ok = $false; $err = $_.Exception.Message',
  '  }',
  '  [PSCustomObject]@{ label = $label; ok = $ok; out = $out; err = $err }',
  '}',
  "@((Run-Case 'bad' '..'), (Run-Case 'good' 'ci'), (Run-Case 'default' '')) | ConvertTo-Json -Compress",
].join('\n');

const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command];
// GitHub's windows-latest image exposes pwsh through the shell, but a child process does not
// always inherit that PATH shim. Fall back to Windows PowerShell: -ValidateOnly only needs
// parameter binding and file-path APIs that 5.1 supports.
let res = spawnSync('pwsh', args, { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
if (res.error || res.status !== 0) {
  res = spawnSync('powershell', args, { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
}

if (res.error && res.error.code === 'ENOENT') {
  console.error('FAIL: neither pwsh nor powershell is available');
  process.exit(1);
}

const cases = new Map();
if (!res.error && res.status === 0) {
  try {
    const parsed = JSON.parse((res.stdout ?? '').trim() || '[]');
    for (const item of parsed) cases.set(item.label, item);
  } catch (err) {
    console.error(`FAIL: invalid JSON from PowerShell: ${err.message}\n${res.stdout}`);
    process.exit(1);
  }
}
const psErr = `${res.status} ${res.error?.message ?? ''} ${res.stderr ?? ''}`.trim();

const bad = cases.get('bad');
check('rejects parent-directory profile', Boolean(bad) && !bad.ok, bad ? bad.err : psErr);
check('rejection has no profile path', Boolean(bad) && !/profile=.*\.\./.test(bad.out ?? ''), bad?.out ?? psErr);

const good = cases.get('good');
check('accepts a normal profile', Boolean(good?.ok), good?.err || psErr);
check(
  'profile stays under .edge-profiles',
  Boolean(good?.ok) && /profile=.*[\\/]\.edge-profiles[\\/]ci\s*$/i.test(good?.out ?? ''),
  good?.out || psErr,
);

const fallback = cases.get('default');
check('accepts the default profile', Boolean(fallback?.ok), fallback?.err || psErr);
check(
  'default profile is a valid one-segment name',
  Boolean(fallback?.ok) && /profile=.*[\\/]\.edge-profiles[\\/]edge-profile9358\s*$/i.test(fallback?.out ?? ''),
  fallback?.out || psErr,
);

console.log(failures ? `\n${failures} failure(s)` : '\nall good');
process.exitCode = failures ? 1 : 0;
