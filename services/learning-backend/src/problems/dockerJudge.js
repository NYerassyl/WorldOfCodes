import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../lib/errors.js';
import { classifyDockerFailure, memoryFlags, reapContainer } from './dockerSandbox.js';

const PYTHON_RUNNER = `import sys, json, runpy, contextlib, io, signal
class ExecutionTimeout(BaseException):
    pass
execution_ms = None
def deadline(signum, frame):
    raise ExecutionTimeout()
try:
    payload = json.loads(sys.stdin.readline())
    execution_ms = payload.get('execution_ms')
    if execution_ms is not None:
        signal.signal(signal.SIGALRM, deadline)
        signal.setitimer(signal.ITIMER_REAL, execution_ms / 1000)
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        ns = runpy.run_path('/workspace/solution.py')
        fn = ns[payload['fn']]
        if not callable(fn):
            raise TypeError('Expected a callable function')
        result = fn(*payload['args'])
    sys.stdout.write(json.dumps({'ok':True, 'value':result}, allow_nan=False))
except ExecutionTimeout:
    sys.stdout.write(json.dumps({'ok':False, 'timedOut':True}))
except BaseException:
    sys.stdout.write(json.dumps({'ok':False}))
finally:
    if execution_ms is not None:
        signal.setitimer(signal.ITIMER_REAL, 0)
`;

function runDockerOnce(directory, image, functionName, args, timeoutMs, executionTimeoutMs) {
  return new Promise((resolve, reject) => {
    const containerName = `woc-judge-${randomUUID()}`;
    const dockerArgs = [
      'run', '--name', containerName, '--label', 'woc.judge=1', '--pull=never', '--network=none', '--read-only',
      '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--pids-limit=32', ...memoryFlags('128m'), '--cpus=0.5',
      '--user=65534:65534', '--ulimit=nofile=64:64',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=8m',
      '--mount', `type=bind,src=${directory},dst=/workspace,readonly`,
      '-i', image, 'python', '-I', '-B', '-c', PYTHON_RUNNER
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
      return resolve({ status: 'EXECUTED', value: payload.value });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ fn: functionName, args, ...(executionTimeoutMs ? {execution_ms:executionTimeoutMs} : {}) }) + '\n');
  });
}

export async function judgePython({ sourceCode, functionName, cases, image = process.env.JUDGE_IMAGE || 'python:3.12-alpine', timeoutMs = 4000, executionTimeoutMs }) {
  if (!Array.isArray(cases) || !cases.length || cases.length > 40) {
    throw new AppError(503, 'JUDGE_MISCONFIGURED', 'Problem test cases not configured');
  }
  if (typeof sourceCode !== 'string' || sourceCode.length > 20_000) throw new AppError(400, 'INVALID_INPUT', 'code must be up to 20000 characters');
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(functionName)) throw new AppError(503, 'JUDGE_MISCONFIGURED', 'Invalid problem function name');
  const directory = await mkdtemp(join(tmpdir(), 'woc-judge-'));
  try {
    await writeFile(join(directory, 'solution.py'), sourceCode, { encoding: 'utf8', mode: 0o644 });
    await chmod(directory, 0o755);
    let passedCases = 0;
    for (const c of cases) {
      const args = JSON.parse(c.argsJson);
      const expected = JSON.parse(c.expectedJson);
      const run = await runDockerOnce(directory, image, functionName, args, timeoutMs, executionTimeoutMs);
      if (run.status !== 'EXECUTED') return { status: run.status, passedCases, totalCases: cases.length };
      if (!isDeepStrictEqual(run.value, expected)) return { status: 'WRONG_ANSWER', passedCases, totalCases: cases.length };
      passedCases++;
    }
    return { status: 'ACCEPTED', passedCases, totalCases: cases.length };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Editable lesson examples use the same isolated process and never award XP. */
export async function runPythonExample({sourceCode,functionName='experiment',args=[] ,image=process.env.JUDGE_IMAGE||'python:3.12-alpine',timeoutMs=12000,executionTimeoutMs=2000}) {
  if(typeof sourceCode!=='string'||sourceCode.length>20000||!Array.isArray(args)||JSON.stringify(args).length>8000)
    throw new AppError(400,'INVALID_INPUT','Example code or arguments are too large');
  if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(functionName))throw new AppError(503,'JUDGE_MISCONFIGURED','Invalid example function name');
  const directory=await mkdtemp(join(tmpdir(),'woc-example-'));
  try {
    await writeFile(join(directory,'solution.py'),sourceCode,{encoding:'utf8',mode:0o644});
    await chmod(directory,0o755);
    const result=await runDockerOnce(directory,image,functionName,args,timeoutMs,executionTimeoutMs);
    return result.status==='EXECUTED'?{status:'EXECUTED',value:result.value}:{status:result.status};
  } finally { await rm(directory,{recursive:true,force:true}); }
}
