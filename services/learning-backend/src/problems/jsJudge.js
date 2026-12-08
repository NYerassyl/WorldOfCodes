import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../lib/errors.js';
import { classifyDockerFailure, memoryFlags, reapContainer } from './dockerSandbox.js';

// Runs user JavaScript the same way the Python judge runs user Python: load the
// solution, call the named function with JSON args, print {ok,value} as JSON. The
// solution runs inside a vm context with no require/process/fs and silenced
// console, so it is a pure function; the Docker container is the real sandbox.
// The vm timeout bounds both load and the function call. '\\n' guards against a
// trailing line comment in the solution swallowing the call.
const NODE_RUNNER = `(function(){
const fs = require('fs');
const vm = require('vm');
function out(o){ try { process.stdout.write(JSON.stringify(o)); } catch(e){ process.stdout.write('{"ok":false}'); } }
let payload;
try { payload = JSON.parse(fs.readFileSync(0,'utf8')); } catch(e){ return out({ok:false}); }
var fn = payload.fn;
if (typeof fn !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(fn)) return out({ok:false});
var code;
try { code = fs.readFileSync('/workspace/solution.js','utf8'); } catch(e){ return out({ok:false}); }
var noop = function(){};
var sandbox = { __args: Array.isArray(payload.args) ? payload.args : [], __out: null,
  console: { log:noop, error:noop, warn:noop, info:noop, debug:noop } };
vm.createContext(sandbox);
var trailer = '\\n;__out = JSON.stringify({ ok:true, value: (' + fn + ')(...__args) });';
try {
  vm.runInContext(code + trailer, sandbox, { timeout: payload.execution_ms || undefined });
  if (typeof sandbox.__out !== 'string') return out({ok:false});
  process.stdout.write(sandbox.__out);
} catch(e) {
  if (e && e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return out({ok:false, timedOut:true});
  return out({ok:false});
}
})();`;

function runNodeOnce(directory, image, functionName, args, timeoutMs, executionTimeoutMs) {
  return new Promise((resolve, reject) => {
    const containerName = `woc-js-judge-${randomUUID()}`;
    const dockerArgs = [
      'run', '--name', containerName, '--label', 'woc.judge=1', '--pull=never', '--network=none', '--read-only',
      '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--pids-limit=32', ...memoryFlags('256m'), '--cpus=0.5',
      '--user=65534:65534', '--ulimit=nofile=64:64',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=8m',
      '--mount', `type=bind,src=${directory},dst=/workspace,readonly`,
      '-i', image, 'node', '-e', NODE_RUNNER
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

export async function judgeJavascript({ sourceCode, functionName, cases, image = process.env.JS_JUDGE_IMAGE || 'node:20-alpine', timeoutMs = 4000, executionTimeoutMs }) {
  if (!Array.isArray(cases) || !cases.length || cases.length > 40) {
    throw new AppError(503, 'JUDGE_MISCONFIGURED', 'Problem test cases not configured');
  }
  if (typeof sourceCode !== 'string' || sourceCode.length > 20_000) throw new AppError(400, 'INVALID_INPUT', 'code must be up to 20000 characters');
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(functionName)) throw new AppError(503, 'JUDGE_MISCONFIGURED', 'Invalid problem function name');
  const directory = await mkdtemp(join(tmpdir(), 'woc-js-judge-'));
  try {
    await writeFile(join(directory, 'solution.js'), sourceCode, { encoding: 'utf8', mode: 0o644 });
    await chmod(directory, 0o755);
    let passedCases = 0;
    for (const c of cases) {
      const args = JSON.parse(c.argsJson);
      const expected = JSON.parse(c.expectedJson);
      const run = await runNodeOnce(directory, image, functionName, args, timeoutMs, executionTimeoutMs);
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
export async function runJavascriptExample({sourceCode,functionName='experiment',args=[],image=process.env.JS_JUDGE_IMAGE||'node:20-alpine',timeoutMs=12000,executionTimeoutMs=2000}) {
  if(typeof sourceCode!=='string'||sourceCode.length>20000||!Array.isArray(args)||JSON.stringify(args).length>8000)
    throw new AppError(400,'INVALID_INPUT','Example code or arguments are too large');
  if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(functionName))throw new AppError(503,'JUDGE_MISCONFIGURED','Invalid example function name');
  const directory=await mkdtemp(join(tmpdir(),'woc-js-example-'));
  try {
    await writeFile(join(directory,'solution.js'),sourceCode,{encoding:'utf8',mode:0o644});
    await chmod(directory,0o755);
    const result=await runNodeOnce(directory,image,functionName,args,timeoutMs,executionTimeoutMs);
    return result.status==='EXECUTED'?{status:'EXECUTED',value:result.value}:{status:result.status};
  } finally { await rm(directory,{recursive:true,force:true}); }
}
