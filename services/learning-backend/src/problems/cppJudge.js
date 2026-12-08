import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, chmod, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '../lib/errors.js';
import { classifyDockerFailure, memoryFlags, reapContainer } from './dockerSandbox.js';

// C++ has no reflection, so it uses the classic competitive-programming contract:
// the solution is a full program that reads stdin and writes stdout. A test case's
// argsJson is the stdin to feed (a JSON string) and expectedJson is the expected
// stdout (a JSON string); comparison ignores trailing whitespace.
const COMPILE_WORKER = `g++ -O2 -std=c++17 -o /workspace/solution_bin /workspace/solution.cpp 2>/workspace/compile.err && printf OK > /workspace/compile.status || printf FAIL > /workspace/compile.status`;

function normalizeOutput(text) {
  return String(text).replace(/\r\n/g, '\n').split('\n').map(line => line.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');
}

/** Compile once with the workspace writable; the binary persists on the host dir. */
function compileOnce(directory, image, timeoutMs) {
  return new Promise((resolve, reject) => {
    const containerName = `woc-cpp-compile-${randomUUID()}`;
    const dockerArgs = [
      'run', '--name', containerName, '--label', 'woc.judge=1', '--pull=never', '--network=none',
      '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--pids-limit=256', ...memoryFlags('512m'), '--cpus=1',
      '--user=65534:65534', '--ulimit=nofile=256:256',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=64m,mode=1777',
      '--mount', `type=bind,src=${directory},dst=/workspace`,
      '--entrypoint', 'sh', image, '-c', COMPILE_WORKER
    ];
    execFile('docker', dockerArgs, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 65_536, windowsHide: true }, async (err) => {
      const state = await reapContainer(containerName);
      if (err) {
        const status = classifyDockerFailure(err, { state });
        if (status) return resolve({ status });
        return reject(new AppError(503, 'JUDGE_UNAVAILABLE', 'Isolated Docker judge is not available; no verdict was stored'));
      }
      try {
        await access(join(directory, 'solution_bin'));
        return resolve({ status: 'COMPILED' });
      } catch {
        return resolve({ status: 'RUNTIME_ERROR' });
      }
    });
  });
}

/** Run the compiled binary once with the workspace read-only, feeding one stdin. */
function runCase(directory, image, stdin, timeoutMs) {
  return new Promise((resolve, reject) => {
    const containerName = `woc-cpp-run-${randomUUID()}`;
    const dockerArgs = [
      'run', '--name', containerName, '--label', 'woc.judge=1', '--pull=never', '--network=none', '--read-only',
      '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--pids-limit=32', ...memoryFlags('256m'), '--cpus=0.5',
      '--user=65534:65534', '--ulimit=nofile=64:64',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=8m',
      '--mount', `type=bind,src=${directory},dst=/workspace,readonly`,
      '-i', image, '/workspace/solution_bin'
    ];
    const child = execFile('docker', dockerArgs, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 262_144, windowsHide: true }, async (err, stdout) => {
      const state = await reapContainer(containerName);
      if (err) {
        // A non-zero exit from the user's program (including os._exit/128+n and
        // a crash) is a runtime error, not a judge outage. Output overflow is
        // OUTPUT_LIMIT and an OOM kill is MEMORY_LIMIT.
        const status = classifyDockerFailure(err, { state });
        if (status) return resolve({ status });
        return reject(new AppError(503, 'JUDGE_UNAVAILABLE', 'Isolated Docker judge is not available; no verdict was stored'));
      }
      return resolve({ status: 'EXECUTED', value: stdout });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(typeof stdin === 'string' ? stdin : '');
  });
}

export async function judgeCpp({ sourceCode, cases, image = process.env.CPP_JUDGE_IMAGE || 'gcc:14.2.0', compileTimeoutMs = 20000, timeoutMs = 4000 }) {
  if (!Array.isArray(cases) || !cases.length || cases.length > 40) {
    throw new AppError(503, 'JUDGE_MISCONFIGURED', 'Problem test cases not configured');
  }
  if (typeof sourceCode !== 'string' || sourceCode.length > 20_000) throw new AppError(400, 'INVALID_INPUT', 'code must be up to 20000 characters');
  const directory = await mkdtemp(join(tmpdir(), 'woc-cpp-judge-'));
  try {
    await writeFile(join(directory, 'solution.cpp'), sourceCode, { encoding: 'utf8', mode: 0o644 });
    // The compile step writes the binary here as uid 65534, so the dir must be writable.
    await chmod(directory, 0o777);
    const compiled = await compileOnce(directory, image, compileTimeoutMs);
    if (compiled.status !== 'COMPILED') return { status: compiled.status, passedCases: 0, totalCases: cases.length };

    let passedCases = 0;
    for (const c of cases) {
      const stdin = JSON.parse(c.argsJson);
      const expected = JSON.parse(c.expectedJson);
      const run = await runCase(directory, image, stdin, timeoutMs);
      if (run.status !== 'EXECUTED') return { status: run.status, passedCases, totalCases: cases.length };
      if (normalizeOutput(run.value) !== normalizeOutput(expected)) return { status: 'WRONG_ANSWER', passedCases, totalCases: cases.length };
      passedCases++;
    }
    return { status: 'ACCEPTED', passedCases, totalCases: cases.length };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Editable lesson examples run the same isolated program and never award XP. */
export async function runCppExample({ sourceCode, args = [], image = process.env.CPP_JUDGE_IMAGE || 'gcc:14.2.0', compileTimeoutMs = 20000, timeoutMs = 8000 }) {
  if (typeof sourceCode !== 'string' || sourceCode.length > 20_000) throw new AppError(400, 'INVALID_INPUT', 'Example code is too large');
  const stdin = Array.isArray(args) && typeof args[0] === 'string' ? args[0] : '';
  const directory = await mkdtemp(join(tmpdir(), 'woc-cpp-example-'));
  try {
    await writeFile(join(directory, 'solution.cpp'), sourceCode, { encoding: 'utf8', mode: 0o644 });
    await chmod(directory, 0o777);
    const compiled = await compileOnce(directory, image, compileTimeoutMs);
    if (compiled.status !== 'COMPILED') return { status: compiled.status };
    const run = await runCase(directory, image, stdin, timeoutMs);
    return run.status === 'EXECUTED' ? { status: 'EXECUTED', value: normalizeOutput(run.value) } : { status: run.status };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
