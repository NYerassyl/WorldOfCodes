import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { judgeJava, runJavaExample } from '../src/problems/javaJudge.js';

// Real Docker execution of the Java judge (javac compile + reflection harness).
// Needs docker, the JDK image, and a TMPDIR mounted into the docker VM. Skips
// cleanly when the image is unavailable.
const exec = promisify(execFile);
const image = process.env.JAVA_JUDGE_IMAGE || 'eclipse-temurin:21-jdk-alpine';
let ready = false;
try { await exec('docker', ['image', 'inspect', image]); ready = true; } catch { /* skip below */ }
const skip = ready ? false : `Docker image ${image} is not available`;

const cases = [
  { argsJson: '[[2,4,6]]', expectedJson: '12' },
  { argsJson: '[[]]', expectedJson: '0' },
  { argsJson: '[[5]]', expectedJson: '5' },
];

test('accepts a correct instance-method solution', { skip }, async () => {
  const r = await judgeJava({ sourceCode: 'class Solution { int sumArray(int[] nums){ int s=0; for(int n:nums) s+=n; return s; } }', functionName: 'sumArray', cases });
  assert.equal(r.status, 'ACCEPTED');
  assert.equal(r.passedCases, 3);
  assert.equal(r.totalCases, 3);
  assert.ok(Number.isInteger(r.runtimeMs) && r.runtimeMs >= 0, 'runtime is measured in ms');
  assert.ok(r.memoryBytes === null || Number.isInteger(r.memoryBytes), 'memory is measured or null');
  assert.deepEqual(r.cases.map(item => item.status), ['PASSED', 'PASSED', 'PASSED']);
});

test('accepts a static-method solution and coerces String/boolean/array types', { skip }, async () => {
  assert.equal((await judgeJava({ sourceCode: 'class Solution { static int sumArray(int[] n){ int s=0; for(int x:n) s+=x; return s; } }', functionName: 'sumArray', cases })).status, 'ACCEPTED');
  assert.equal((await judgeJava({ sourceCode: 'class Solution { String reverseString(String s){ return new StringBuilder(s).reverse().toString(); } }', functionName: 'reverseString', cases: [{argsJson:'["ab"]',expectedJson:'"ba"'}] })).status, 'ACCEPTED');
  assert.equal((await judgeJava({ sourceCode: 'class Solution { boolean isEven(int n){ return n%2==0; } }', functionName: 'isEven', cases: [{argsJson:'[4]',expectedJson:'true'},{argsJson:'[7]',expectedJson:'false'}] })).status, 'ACCEPTED');
  assert.equal((await judgeJava({ sourceCode: 'import java.util.*; class Solution { int[] sortArray(int[] a){ Arrays.sort(a); return a; } }', functionName: 'sortArray', cases: [{argsJson:'[[3,1,2]]',expectedJson:'[1,2,3]'}] })).status, 'ACCEPTED');
});

test('reports a wrong answer', { skip }, async () => {
  const r = await judgeJava({ sourceCode: 'class Solution { int sumArray(int[] nums){ return 0; } }', functionName: 'sumArray', cases });
  assert.equal(r.status, 'WRONG_ANSWER');
});

test('a compile error is a RUNTIME_ERROR, not a judge failure', { skip }, async () => {
  const r = await judgeJava({ sourceCode: 'class Solution { int sumArray(int[] nums){ return ; } }', functionName: 'sumArray', cases });
  assert.equal(r.status, 'RUNTIME_ERROR');
});

test('a thrown exception is a RUNTIME_ERROR', { skip }, async () => {
  const r = await judgeJava({ sourceCode: 'class Solution { int sumArray(int[] nums){ throw new RuntimeException("x"); } }', functionName: 'sumArray', cases });
  assert.equal(r.status, 'RUNTIME_ERROR');
  assert.deepEqual(r.cases.map(item => item.status), ['RUNTIME_ERROR', 'NOT_RUN', 'NOT_RUN']);
});

test('an endless loop is bounded by the execution timeout', { skip }, async () => {
  const r = await judgeJava({ sourceCode: 'class Solution { int sumArray(int[] nums){ while(true){} } }', functionName: 'sumArray', cases, executionTimeoutMs: 800 });
  assert.equal(r.status, 'TIME_LIMIT');
  assert.deepEqual(r.cases.map(item => item.status), ['TIME_LIMIT', 'NOT_RUN', 'NOT_RUN']);
});

test('runJavaExample returns the value without judging', { skip }, async () => {
  const r = await runJavaExample({ sourceCode: 'class Solution { int experiment(int a, int b){ return a*b; } }', functionName: 'experiment', args: [6, 7] });
  assert.deepEqual(r, { status: 'EXECUTED', value: 42 });
});
