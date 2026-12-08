import { execFile } from 'node:child_process';

/**
 * Hard memory cap: swap must not exceed the memory limit, otherwise a container
 * can thrash swap past its intended budget instead of hitting the OOM killer.
 */
export function memoryFlags(limit) {
  return [`--memory=${limit}`, `--memory-swap=${limit}`];
}

/**
 * Read the container's OOMKilled flag, then remove it. Judged containers are
 * started without --rm so this state still exists when the CLI returns. Killing
 * the Docker CLI does not stop a container, so removal must always run.
 */
export async function reapContainer(containerName) {
  const oomKilled = await new Promise(resolve => {
    execFile('docker', ['inspect', '--format', '{{.State.OOMKilled}}', containerName],
      { timeout: 5000, killSignal: 'SIGKILL', windowsHide: true }, (error, stdout) => {
        resolve(!error && String(stdout).trim() === 'true');
      });
  });
  await new Promise(done => {
    execFile('docker', ['rm', '-f', containerName], { timeout: 5000, killSignal: 'SIGKILL', windowsHide: true }, () => done());
  });
  return oomKilled;
}

/**
 * Classify an execFile failure from `docker run` as a fault of the user's code,
 * or null when it is a genuine judge/infrastructure fault. Only the null case
 * may become JUDGE_UNAVAILABLE (and thus not consume a submission attempt).
 */
export function classifyDockerFailure(error, { oomKilled = false, userExitCodes = true } = {}) {
  if (!error) return null;
  // Output overflow kills the child too, so test the maxBuffer code before .killed.
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'OUTPUT_LIMIT';
  if (error.killed || error.signal === 'SIGTERM') return 'TIME_LIMIT';
  if (oomKilled) return 'MEMORY_LIMIT';
  // execFile reports a container exit status as a numeric code. 125/126/127 are
  // Docker CLI / image / entrypoint faults, not the user's program failing.
  if (userExitCodes && typeof error.code === 'number' && ![125, 126, 127].includes(error.code)) return 'RUNTIME_ERROR';
  return null;
}

/** Verdicts caused by the submitted code; these must consume an attempt. */
export function isUserFault(status) {
  return status === 'MEMORY_LIMIT' || status === 'OUTPUT_LIMIT' || status === 'RUNTIME_ERROR' || status === 'TIME_LIMIT';
}
