import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, chmod, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../lib/errors.js';
import { classifyDockerFailure, memoryFlags, reapContainer } from './dockerSandbox.js';
import { buildCase, finalizeVerdict, skippedCases } from './judgeMetrics.js';

// Reflection harness compiled next to the user's Solution. Loaded once; it reads
// {fn,args,execution_ms} from stdin, coerces JSON args to the method's parameter
// types, calls it under a watchdog thread, and prints {ok,value} JSON.
const HARNESS = await readFile(join(dirname(fileURLToPath(import.meta.url)), 'java', 'Harness.java'), 'utf8');

// javac first; a compile failure prints {ok:false} (a user RUNTIME_ERROR) and
// exits 0, so only a genuine Docker failure surfaces as JUDGE_UNAVAILABLE.
const WORKER = `if javac -d /tmp/out /workspace/Harness.java /workspace/Solution.java 2>/tmp/javac.err; then
  java -cp /tmp/out -XX:-UsePerfData Harness
else
  printf '{"ok":false}'
fi
`;

function runJavaOnce(directory, image, functionName, args, timeoutMs, executionTimeoutMs) {
  return new Promise((resolve, reject) => {
    const containerName = `woc-java-judge-${randomUUID()}`;
    const dockerArgs = [
      'run', '--name', containerName, '--label', 'woc.judge=1', '--pull=never', '--network=none', '--read-only',
      '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--pids-limit=256', ...memoryFlags('512m'), '--cpus=1',
      '--user=65534:65534', '--ulimit=nofile=256:256',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=256m,mode=1777',
      '--mount', `type=bind,src=${directory},dst=/workspace,readonly`,
      '--entrypoint', 'sh', '-i', image, '-c', WORKER
    ];
    const child = execFile('docker', dockerArgs, { timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 65_536, windowsHide: true }, async (err, stdout) => {
      // Killing the Docker CLI does not stop its container. Read its state
      // (only possible without --rm), then always reap our own named container.
      const state = await reapContainer(containerName);
      if (err) {
        const status = classifyDockerFailure(err, { state });
        if (status) return resolve({ status });
        return reject(new AppError(503, 'JUDGE_UNAVAILABLE', 'Isolated Docker judge is not available; no verdict was stored'));
      }
      let payload;
      try { payload = JSON.parse(stdout); } catch { return resolve({ status: 'RUNTIME_ERROR' }); }
      if (payload?.timedOut) return resolve({ status: 'TIME_LIMIT' });
      if (payload?.ok !== true) return resolve({ status: 'RUNTIME_ERROR' });
      return resolve({ status: 'EXECUTED', value: payload.value, timeMs: payload.ms, memoryBytes: payload.memory });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ fn: functionName, args, ...(executionTimeoutMs ? {execution_ms:executionTimeoutMs} : {}) }) + '\n');
  });
}

async function withSources(sourceCode, run) {
  const directory = await mkdtemp(join(tmpdir(), 'woc-java-judge-'));
  try {
    await writeFile(join(directory, 'Solution.java'), sourceCode, { encoding: 'utf8', mode: 0o644 });
    await writeFile(join(directory, 'Harness.java'), HARNESS, { encoding: 'utf8', mode: 0o644 });
    await chmod(directory, 0o755);
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function judgeJava({ sourceCode, functionName, cases, image = process.env.JAVA_JUDGE_IMAGE || 'eclipse-temurin:21-jdk-alpine', timeoutMs = 15000, executionTimeoutMs }) {
  if (!Array.isArray(cases) || !cases.length || cases.length > 40) {
    throw new AppError(503, 'JUDGE_MISCONFIGURED', 'Problem test cases not configured');
  }
  if (typeof sourceCode !== 'string' || sourceCode.length > 20_000) throw new AppError(400, 'INVALID_INPUT', 'code must be up to 20000 characters');
  if (!/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(functionName)) throw new AppError(503, 'JUDGE_MISCONFIGURED', 'Invalid problem function name');
  return withSources(sourceCode, async directory => {
    const results = [];
    for (const [position, c] of cases.entries()) {
      const args = JSON.parse(c.argsJson);
      const expected = JSON.parse(c.expectedJson);
      const run = await runJavaOnce(directory, image, functionName, args, timeoutMs, executionTimeoutMs);
      if (run.status !== 'EXECUTED') {
        results.push(buildCase(position, run.status, run));
        return finalizeVerdict(run.status, skippedCases(results, cases.length), cases.length);
      }
      if (!isDeepStrictEqual(run.value, expected)) {
        results.push(buildCase(position, 'WRONG_ANSWER', run));
        return finalizeVerdict('WRONG_ANSWER', skippedCases(results, cases.length), cases.length);
      }
      results.push(buildCase(position, 'PASSED', run));
    }
    return finalizeVerdict('ACCEPTED', results, cases.length);
  });
}

/** Editable lesson examples use the same isolated process and never award XP. */
export async function runJavaExample({sourceCode,functionName='experiment',args=[],image=process.env.JAVA_JUDGE_IMAGE||'eclipse-temurin:21-jdk-alpine',timeoutMs=20000,executionTimeoutMs=2000}) {
  if(typeof sourceCode!=='string'||sourceCode.length>20000||!Array.isArray(args)||JSON.stringify(args).length>8000)
    throw new AppError(400,'INVALID_INPUT','Example code or arguments are too large');
  if(!/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(functionName))throw new AppError(503,'JUDGE_MISCONFIGURED','Invalid example function name');
  return withSources(sourceCode, async directory => {
    const result = await runJavaOnce(directory, image, functionName, args, timeoutMs, executionTimeoutMs);
    return result.status==='EXECUTED' ? {status:'EXECUTED',value:result.value} : {status:result.status};
  });
}
