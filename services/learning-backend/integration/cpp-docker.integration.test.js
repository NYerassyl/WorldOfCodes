import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { judgeCpp, runCppExample } from '../src/problems/cppJudge.js';

// Real Docker execution of the C++ judge (g++ compile + stdin/stdout). Needs
// docker, the gcc image, and a TMPDIR mounted into the docker VM. Skips cleanly
// when the image is unavailable.
const exec = promisify(execFile);
const image = process.env.CPP_JUDGE_IMAGE || 'gcc:14.2.0';
let ready = false;
try { await exec('docker', ['image', 'inspect', image]); ready = true; } catch { /* skip below */ }
const skip = ready ? false : `Docker image ${image} is not available`;

const cases = [
  { argsJson: JSON.stringify('3\n2 4 6\n'), expectedJson: JSON.stringify('12') },
  { argsJson: JSON.stringify('1\n5\n'), expectedJson: JSON.stringify('5') },
  { argsJson: JSON.stringify('0\n'), expectedJson: JSON.stringify('0') },
];
const correct = `#include <bits/stdc++.h>
using namespace std;
int main(){ int n; if(!(cin>>n)) return 0; long long s=0,x; for(int i=0;i<n;i++){cin>>x;s+=x;} cout<<s<<"\\n"; }`;

test('accepts a correct stdin/stdout program (trailing whitespace ignored)', { skip }, async () => {
  const r = await judgeCpp({ sourceCode: correct, cases });
  assert.equal(r.status, 'ACCEPTED');
  assert.equal(r.passedCases, 3);
  assert.equal(r.totalCases, 3);
  assert.ok(Number.isInteger(r.runtimeMs) && r.runtimeMs >= 0, 'runtime is measured in ms');
  assert.ok(r.memoryBytes === null || Number.isInteger(r.memoryBytes), 'memory is measured or null');
  assert.deepEqual(r.cases.map(item => item.status), ['PASSED', 'PASSED', 'PASSED']);
});

test('reports a wrong answer', { skip }, async () => {
  const r = await judgeCpp({ sourceCode: '#include <iostream>\nint main(){ std::cout << 0; }', cases });
  assert.equal(r.status, 'WRONG_ANSWER');
});

test('a compile error is a RUNTIME_ERROR, not a judge failure', { skip }, async () => {
  const r = await judgeCpp({ sourceCode: 'int main(){ return', cases });
  assert.equal(r.status, 'RUNTIME_ERROR');
});

test('a crashing program is a RUNTIME_ERROR', { skip }, async () => {
  const r = await judgeCpp({ sourceCode: '#include <iostream>\nint main(){ int*p=nullptr; std::cout<<*p; }', cases });
  assert.equal(r.status, 'RUNTIME_ERROR');
  assert.deepEqual(r.cases.map(item => item.status), ['RUNTIME_ERROR', 'NOT_RUN', 'NOT_RUN']);
});

test('an endless loop is bounded by the time limit', { skip }, async () => {
  const r = await judgeCpp({ sourceCode: 'int main(){ while(true){} }', cases, timeoutMs: 1500 });
  assert.equal(r.status, 'TIME_LIMIT');
  assert.deepEqual(r.cases.map(item => item.status), ['TIME_LIMIT', 'NOT_RUN', 'NOT_RUN']);
});

test('runCppExample runs the program on provided stdin', { skip }, async () => {
  const r = await runCppExample({ sourceCode: correct, args: ['4\n1 2 3 4\n'] });
  assert.deepEqual(r, { status: 'EXECUTED', value: '10' });
});
