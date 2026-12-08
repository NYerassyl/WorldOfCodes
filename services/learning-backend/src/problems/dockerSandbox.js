import { execFile } from 'node:child_process';

/**
 * Hard memory cap: swap must not exceed the memory limit, otherwise a container
 * can thrash swap past its intended budget instead of hitting the OOM killer.
 */
export function memoryFlags(limit) {
  return [`--memory=${limit}`, `--memory-swap=${limit}`];
}

/**
 * Read the container state, then remove it. Judged containers are started
 * without --rm so this state still exists when the CLI returns. Killing the
 * Docker CLI does not stop a container, so removal must always run.
 */
export async function reapContainer(containerName) {
  const state = await new Promise(resolve => {
    execFile('docker', ['inspect', '--format', '{{.State.Status}}|{{.State.Running}}|{{.State.OOMKilled}}', containerName],
      { timeout: 5000, killSignal: 'SIGKILL', windowsHide: true }, (error, stdout) => {
        if (error) return resolve(null);
        const [status, running, oomKilled] = String(stdout).trim().split('|');
        resolve({ status, running: running === 'true', oomKilled: oomKilled === 'true' });
      });
  });
  await new Promise(done => {
    execFile('docker', ['rm', '-f', containerName], { timeout: 5000, killSignal: 'SIGKILL', windowsHide: true }, () => done());
  });
  return state;
}

/**
 * Classify an execFile failure from `docker run` as a fault of the user's code,
 * or null when it is a genuine judge/infrastructure fault. Exit codes are not
 * trusted (Docker reuses 125-127 for its own faults and user code can exit with
 * them): only the container state decides. A container that was created and
 * exited ran the user's program, so any exit code is the user's; no container,
 * or one that never started, means Docker itself failed.
 */
export function classifyDockerFailure(error, { state = null } = {}) {
  if (!error) return null;
  // Output overflow kills the child too, so test the maxBuffer code before .killed.
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'OUTPUT_LIMIT';
  if (error.killed || error.signal === 'SIGTERM') return 'TIME_LIMIT';
  if (!state) return null;
  if (state.oomKilled) return 'MEMORY_LIMIT';
  if (state.status === 'exited') return 'RUNTIME_ERROR';
  return null;
}

/** Verdicts caused by the submitted code; these must consume an attempt. */
export function isUserFault(status) {
  return status === 'MEMORY_LIMIT' || status === 'OUTPUT_LIMIT' || status === 'RUNTIME_ERROR' || status === 'TIME_LIMIT';
}

function dockerOutput(args) {
  return new Promise(resolve => {
    execFile('docker', args, { timeout: 10000, killSignal: 'SIGKILL', windowsHide: true }, (error, stdout) => {
      resolve(error ? '' : String(stdout).trim());
    });
  });
}

/**
 * Remove containers leaked when the API process died mid-judge. Only containers
 * carrying the woc.judge=1 label are considered (a name filter would also match
 * unrelated containers such as a woc-pg database), and only those created
 * before `createdBefore`. Best effort: an unavailable Docker daemon must never
 * fail a submission.
 */
export async function sweepStaleJudgeContainers({ createdBefore = new Date(Date.now() - 10 * 60_000) } = {}) {
  const ids = (await dockerOutput(['ps', '-aq', '--filter', 'label=woc.judge=1'])).split('\n').filter(Boolean);
  if (!ids.length) return 0;
  const lines = (await dockerOutput(['inspect', '--format', '{{.Id}} {{.Created}}', ...ids])).split('\n').filter(Boolean);
  const cutoff = createdBefore.getTime();
  const stale = [];
  for (const line of lines) {
    const space = line.indexOf(' ');
    if (space < 0) continue;
    // Go prints nanosecond precision; Date.parse only wants milliseconds.
    const at = Date.parse(line.slice(space + 1).replace(/(\.\d{3})\d+/, '$1'));
    if (Number.isFinite(at) && at < cutoff) stale.push(line.slice(0, space));
  }
  if (!stale.length) return 0;
  await new Promise(done => {
    execFile('docker', ['rm', '-f', ...stale], { timeout: 15000, killSignal: 'SIGKILL', windowsHide: true }, () => done());
  });
  return stale.length;
}
