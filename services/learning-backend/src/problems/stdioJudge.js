import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, chmod, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from '../lib/errors.js';
import { classifyDockerFailure, memoryFlags, reapContainer } from './dockerSandbox.js';
import { buildCase, finalizeVerdict, skippedCases } from './judgeMetrics.js';
import { STDIO_LIMITS, sameOutput } from './stdio.js';

// One judge for whole programs in every language: optionally compile once in a
// writable workspace, then run each test in a fresh read-only container with
// the test input on stdin. The same Docker isolation flags as the other judges.

/** Java runs the public class that holds main; the file must carry its name. */
export function javaMainClass(sourceCode) {
  const publicClass = /\bpublic\s+(?:final\s+|abstract\s+)*class\s+([A-Za-z_$][\w$]*)/.exec(sourceCode);
  if (publicClass) return publicClass[1];
  const anyClass = /\bclass\s+([A-Za-z_$][\w$]*)/.exec(sourceCode);
  return anyClass ? anyClass[1] : 'Main';
}

const LANGUAGES = {
  python: {
    image: () => process.env.JUDGE_IMAGE || 'python:3.12-alpine',
    file: () => 'solution.py',
    run: () => ['python', '-I', '-B', '/workspace/solution.py'],
    memory: '256m', pids: 32,
  },
  javascript: {
    image: () => process.env.JS_JUDGE_IMAGE || 'node:20-alpine',
    file: () => 'solution.js',
    run: () => ['node', '--max-old-space-size=192', '/workspace/solution.js'],
    memory: '256m', pids: 32,
  },
  java: {
    image: () => process.env.JAVA_JUDGE_IMAGE || 'eclipse-temurin:21-jdk-alpine',
    file: (code) => `${javaMainClass(code)}.java`,
    compile: (code) => `mkdir -p /workspace/out && javac -encoding UTF-8 -d /workspace/out /workspace/${javaMainClass(code)}.java`,
    run: (code) => ['java', '-Xss64m', '-Xmx384m', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-XX:-UsePerfData', '-cp', '/workspace/out', javaMainClass(code)],
    memory: '512m', pids: 128,
  },
  cpp: {
    image: () => process.env.CPP_JUDGE_IMAGE || 'gcc:14.2.0',
    file: () => 'solution.cpp',
    compile: () => 'g++ -O2 -std=c++17 -o /workspace/solution_bin /workspace/solution.cpp',
    run: () => ['/workspace/solution_bin'],
    memory: '256m', pids: 32,
  },
};

// Times the program between two clock reads taken by this shell, outside the
// user's process, and reports the cgroup memory peak. GNU date gives
// milliseconds; busybox (alpine images) falls back to /proc/uptime (10 ms).
const RUN_WORKER = `now() {
  t=$(date +%s%N 2>/dev/null)
  if [ \${#t} -ge 16 ]; then echo "\${t%??????}"; else awk '{printf "%.0f", $1 * 1000}' /proc/uptime; fi
}
NONCE=$1
shift
START=$(now)
"$@"
RC=$?
END=$(now)
PEAK=$(cat /sys/fs/cgroup/memory.peak 2>/dev/null || true)
printf 'WOC_META %s {"ms":%s,"memory":%s}\\n' "$NONCE" "$((END - START))" "\${PEAK:-null}" >&2
exit $RC
`;

function metricsFrom(stderr, nonce) {
  const marker = `WOC_META ${nonce} `;
  const lines = String(stderr || '').split(/\r?\n/);
  const index = lines.map(line => line.startsWith(marker)).lastIndexOf(true);
  if (index < 0) return { metrics: {}, stderr: String(stderr || '') };
  let metrics = {};
  try {
    const parsed = JSON.parse(lines[index].slice(marker.length));
    metrics = { timeMs: parsed.ms, memoryBytes: parsed.memory };
  } catch {
    metrics = {};
  }
  lines.splice(index, 1);
  return { metrics, stderr: lines.join('\n') };
}

function compile(spec, sourceCode, directory, image, timeoutMs) {
  return new Promise((resolve, reject) => {
    const containerName = `woc-stdio-compile-${randomUUID()}`;
    const script = `${spec.compile(sourceCode)} 2>/workspace/compile.err && printf OK > /workspace/compile.status || printf FAIL > /workspace/compile.status`;
    const dockerArgs = [
      'run', '--name', containerName, '--label', 'woc.judge=1', '--pull=never', '--network=none',
      '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--pids-limit=256', ...memoryFlags('768m'), '--cpus=1',
      '--user=65534:65534', '--ulimit=nofile=256:256',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=128m,mode=1777',
      '--mount', `type=bind,src=${directory},dst=/workspace`,
      '--entrypoint', 'sh', image, '-c', script,
    ];
    execFile('docker', dockerArgs, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 65_536, windowsHide: true }, async (err) => {
      const state = await reapContainer(containerName);
      if (err) {
        const status = classifyDockerFailure(err, { state });
        if (status) return resolve({ status });
        return reject(new AppError(503, 'JUDGE_UNAVAILABLE', 'Isolated Docker judge is not available; no verdict was stored'));
      }
      const status = await readFile(join(directory, 'compile.status'), 'utf8').catch(() => '');
      if (status === 'OK') return resolve({ status: 'COMPILED' });
      const message = await readFile(join(directory, 'compile.err'), 'utf8').catch(() => '');
      return resolve({ status: 'RUNTIME_ERROR', compileError: message.slice(0, 4000) || 'Compilation failed' });
    });
  });
}

function runOnce(spec, sourceCode, directory, image, stdin, timeoutMs) {
  return new Promise((resolve, reject) => {
    const containerName = `woc-stdio-run-${randomUUID()}`;
    const nonce = randomUUID();
    const dockerArgs = [
      'run', '--name', containerName, '--label', 'woc.judge=1', '--pull=never', '--network=none', '--read-only',
      '--cap-drop=ALL', '--security-opt=no-new-privileges',
      `--pids-limit=${spec.pids}`, ...memoryFlags(spec.memory), '--cpus=0.5',
      '--user=65534:65534', '--ulimit=nofile=64:64',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=16m',
      // Exercises may write files (the files module). Every run gets a fresh,
      // writable and empty working directory; the program itself stays read-only.
      '--tmpfs=/sandbox:rw,nosuid,nodev,size=16m,mode=1777',
      '-w', '/sandbox',
      '--mount', `type=bind,src=${directory},dst=/workspace,readonly`,
      '-i', '--entrypoint', 'sh', image, '-c', RUN_WORKER, 'sh', nonce, ...spec.run(sourceCode),
    ];
    const child = execFile('docker', dockerArgs, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 262_144, windowsHide: true }, async (err, stdout, stderr) => {
      const state = await reapContainer(containerName);
      const parsed = metricsFrom(stderr, nonce);
      if (err) {
        // A non-zero exit of the program is a runtime error, output overflow is
        // OUTPUT_LIMIT, an OOM kill MEMORY_LIMIT; anything else is the judge's.
        const status = classifyDockerFailure(err, { state });
        if (status) return resolve({ status, stdout: String(stdout || ''), stderr: parsed.stderr, ...parsed.metrics });
        return reject(new AppError(503, 'JUDGE_UNAVAILABLE', 'Isolated Docker judge is not available; no verdict was stored'));
      }
      return resolve({ status: 'EXECUTED', stdout: String(stdout), stderr: parsed.stderr, ...parsed.metrics });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(typeof stdin === 'string' ? stdin : '');
  });
}

async function workspace(spec, sourceCode) {
  if (typeof sourceCode !== 'string' || sourceCode.length > 20_000) throw new AppError(400, 'INVALID_INPUT', 'code must be up to 20000 characters');
  const directory = await mkdtemp(join(tmpdir(), 'woc-stdio-'));
  await writeFile(join(directory, spec.file(sourceCode)), sourceCode, { encoding: 'utf8', mode: 0o644 });
  // Compilers write their output here as uid 65534, so the directory must be writable.
  await chmod(directory, spec.compile ? 0o777 : 0o755);
  return directory;
}

function specFor(language) {
  const spec = LANGUAGES[language];
  if (!spec) throw new AppError(400, 'UNSUPPORTED_LANGUAGE', 'This language cannot run whole programs');
  return spec;
}

/**
 * Judge a whole program: every case is [stdin, expected stdout] stored as JSON
 * strings. Stops at the first failing case, like the other judges.
 */
export async function judgeStdio({ language, sourceCode, cases, timeoutMs, compileTimeoutMs = 30000, image: imageOverride }) {
  const spec = specFor(language);
  if (!Array.isArray(cases) || !cases.length || cases.length > 40) {
    throw new AppError(503, 'JUDGE_MISCONFIGURED', 'Problem test cases not configured');
  }
  const limit = timeoutMs ?? STDIO_LIMITS[language].timeMs;
  const image = imageOverride ?? spec.image();
  const directory = await workspace(spec, sourceCode);
  try {
    if (spec.compile) {
      const compiled = await compile(spec, sourceCode, directory, image, compileTimeoutMs);
      if (compiled.status !== 'COMPILED') {
        return { ...finalizeVerdict(compiled.status, skippedCases([], cases.length), cases.length), ...(compiled.compileError ? { compileError: compiled.compileError } : {}) };
      }
    }
    const results = [];
    for (const [position, testCase] of cases.entries()) {
      const stdin = JSON.parse(testCase.argsJson);
      const expected = JSON.parse(testCase.expectedJson);
      const run = await runOnce(spec, sourceCode, directory, image, stdin, limit);
      if (run.status !== 'EXECUTED') {
        results.push(buildCase(position, run.status, run));
        return finalizeVerdict(run.status, skippedCases(results, cases.length), cases.length);
      }
      if (!sameOutput(run.stdout, expected)) {
        results.push(buildCase(position, 'WRONG_ANSWER', run));
        return finalizeVerdict('WRONG_ANSWER', skippedCases(results, cases.length), cases.length);
      }
      results.push(buildCase(position, 'PASSED', run));
    }
    return finalizeVerdict('ACCEPTED', results, cases.length);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Custom invocation: run a program once on the player's own input. Never stored. */
export async function runStdio({ language, sourceCode, input = '', timeoutMs, compileTimeoutMs = 30000 }) {
  const spec = specFor(language);
  if (typeof input !== 'string' || input.length > 64_000) throw new AppError(400, 'INVALID_INPUT', 'input must be up to 64000 characters');
  const directory = await workspace(spec, sourceCode);
  try {
    if (spec.compile) {
      const compiled = await compile(spec, sourceCode, directory, spec.image(), compileTimeoutMs);
      if (compiled.status !== 'COMPILED') return { status: compiled.status, stdout: '', stderr: '', compileError: compiled.compileError ?? null, timeMs: null, memoryBytes: null };
    }
    const run = await runOnce(spec, sourceCode, directory, spec.image(), input, timeoutMs ?? STDIO_LIMITS[language].timeMs);
    return {
      status: run.status,
      stdout: run.stdout.slice(0, 64_000),
      stderr: run.stderr.slice(0, 8_000),
      compileError: null,
      timeMs: Number.isFinite(run.timeMs) ? run.timeMs : null,
      memoryBytes: Number.isFinite(run.memoryBytes) ? run.memoryBytes : null,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
