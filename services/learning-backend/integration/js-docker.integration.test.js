import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { judgeJavascript, runJavascriptExample } from '../src/problems/jsJudge.js';

// Real Docker execution of the Node judge. Needs docker and the node image
// present, and a TMPDIR mounted into the docker VM (see the FastAPI/README notes
// for macOS/Colima). Skips cleanly when the image is unavailable.
const exec = promisify(execFile);
const image = process.env.JS_JUDGE_IMAGE || 'node:20-alpine';
let ready = false;
try { await exec('docker', ['image', 'inspect', image]); ready = true; } catch { /* skip below */ }
const skip = ready ? false : `Docker image ${image} is not available`;

const cases = [
  { argsJson: '[[2,4,6]]', expectedJson: '12' },
  { argsJson: '[[]]', expectedJson: '0' },
  { argsJson: '[[5]]', expectedJson: '5' },
];

test('accepts a correct JavaScript solution', { skip }, async () => {
  const r = await judgeJavascript({ sourceCode: 'function sumArray(n){return n.reduce((a,b)=>a+b,0);}', functionName: 'sumArray', cases });
  assert.equal(r.status, 'ACCEPTED');
  assert.equal(r.passedCases, 3);
  assert.equal(r.totalCases, 3);
  assert.ok(Number.isInteger(r.runtimeMs) && r.runtimeMs >= 0, 'runtime is measured in ms');
  assert.ok(r.memoryBytes === null || Number.isInteger(r.memoryBytes), 'memory is measured or null');
  assert.deepEqual(r.cases.map(item => item.status), ['PASSED', 'PASSED', 'PASSED']);
  assert.deepEqual(r.cases.map(item => item.position), [0, 1, 2]);
});

test('accepts a const arrow-function solution', { skip }, async () => {
  const r = await judgeJavascript({ sourceCode: 'const sumArray = (n) => n.reduce((a,b)=>a+b,0);', functionName: 'sumArray', cases });
  assert.equal(r.status, 'ACCEPTED');
});

test('reports a wrong answer', { skip }, async () => {
  const r = await judgeJavascript({ sourceCode: 'function sumArray(){return 0;}', functionName: 'sumArray', cases });
  assert.equal(r.status, 'WRONG_ANSWER');
});

test('a syntax or runtime error is a RUNTIME_ERROR, not a crash', { skip }, async () => {
  const bad = await judgeJavascript({ sourceCode: 'function sumArray(n){return', functionName: 'sumArray', cases });
  assert.equal(bad.status, 'RUNTIME_ERROR');
  const threw = await judgeJavascript({ sourceCode: 'function sumArray(){throw new Error("x");}', functionName: 'sumArray', cases });
  assert.equal(threw.status, 'RUNTIME_ERROR');
  assert.deepEqual(threw.cases.map(item => item.status), ['RUNTIME_ERROR', 'NOT_RUN', 'NOT_RUN']);
});

test('an endless loop is bounded by the execution timeout', { skip }, async () => {
  const r = await judgeJavascript({ sourceCode: 'function sumArray(){while(true){}}', functionName: 'sumArray', cases, executionTimeoutMs: 500 });
  assert.equal(r.status, 'TIME_LIMIT');
  assert.deepEqual(r.cases.map(item => item.status), ['TIME_LIMIT', 'NOT_RUN', 'NOT_RUN']);
});

test('the sandbox denies Node APIs to user code', { skip }, async () => {
  const r = await judgeJavascript({ sourceCode: 'function sumArray(){return require("fs").readFileSync("/etc/hostname");}', functionName: 'sumArray', cases });
  assert.equal(r.status, 'RUNTIME_ERROR');
});

test('runJavascriptExample returns the value without judging', { skip }, async () => {
  const r = await runJavascriptExample({ sourceCode: 'function experiment(a,b){return a*b;}', functionName: 'experiment', args: [6, 7] });
  assert.deepEqual(r, { status: 'EXECUTED', value: 42 });
});
