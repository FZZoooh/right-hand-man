// Shared child-process helpers for backend test scripts.
// Keeping shutdown timers cleared and unref'd prevents Node from waiting 2-3 s after child exit.

/**
 * Poll GET /health/live until it answers 200 OK or the deadline/early-exit hits.
 *
 * @param {string} baseUrl
 * @param {object} [options]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.intervalMs]
 * @param {import('node:child_process').ChildProcess | null} [options.child]
 * @returns {Promise<boolean>}
 */
export async function waitUp(baseUrl, { timeoutMs = 8000, intervalMs = 20, child = null } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) return false;
    try {
      const res = await fetch(`${baseUrl}/health/live`);
      if (res.ok) return true;
    } catch {
      // Backend is still starting.
    }
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * Wait for a child process to exit (e.g., after /api/shutdown), killing it on timeout.
 *
 * @param {import('node:child_process').ChildProcess | null | undefined} child
 * @param {number} [timeoutMs]
 * @returns {Promise<void>}
 */
export function waitForExit(child, timeoutMs = 3000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const onExit = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.off('exit', onExit);
      try {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      } catch {
        // Child already exited.
      }
      resolve();
    }, timeoutMs);
    // Never keep the test process's event loop alive past child exit.
    timer.unref();
    child.once('exit', onExit);
  });
}

/**
 * Terminate a spawned backend child and wait for exit, escalating to SIGKILL on timeout.
 *
 * @param {import('node:child_process').ChildProcess | null | undefined} child
 * @param {number} [timeoutMs]
 * @returns {Promise<void>}
 */
export function stopChild(child, timeoutMs = 3000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  try {
    child.kill();
  } catch {
    return Promise.resolve();
  }
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const onExit = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.off('exit', onExit);
      try {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      } catch {
        // Child already exited.
      }
      resolve();
    }, timeoutMs);
    // Never keep the test process's event loop alive past child exit.
    timer.unref();
    child.once('exit', onExit);
  });
}
