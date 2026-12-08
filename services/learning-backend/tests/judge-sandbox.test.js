import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDockerFailure, isUserFault, memoryFlags, sweepStaleJudgeContainers } from '../src/problems/dockerSandbox.js';
import { logLimitViolation } from '../src/problems/limitAudit.js';

function failure(props) {
  return Object.assign(new Error('docker run failed'), props);
}

const exited = { status: 'exited', running: false, oomKilled: false };
const running = { status: 'running', running: true, oomKilled: false };
const created = { status: 'created', running: false, oomKilled: false };

test('output overflow is OUTPUT_LIMIT even though the child was killed', () => {
  assert.equal(classifyDockerFailure(failure({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true }), { state: running }), 'OUTPUT_LIMIT');
});

test('an OOM-killed container is MEMORY_LIMIT', () => {
  assert.equal(classifyDockerFailure(failure({ code: 137 }), { state: { ...exited, oomKilled: true } }), 'MEMORY_LIMIT');
});

test('a judge timeout is TIME_LIMIT', () => {
  assert.equal(classifyDockerFailure(failure({ killed: true, signal: 'SIGKILL' }), { state: running }), 'TIME_LIMIT');
});

test('any exit of a container that ran is RUNTIME_ERROR, including 125-127 and 137', () => {
  for (const code of [1, 2, 125, 126, 127, 137]) {
    assert.equal(classifyDockerFailure(failure({ code }), { state: exited }), 'RUNTIME_ERROR', `exit ${code}`);
  }
});

test('no container means the Docker CLI failed, so it stays infrastructure', () => {
  assert.equal(classifyDockerFailure(failure({ code: 1 }), { state: null }), null);
  assert.equal(classifyDockerFailure(failure({ code: 125 }), { state: null }), null);
  assert.equal(classifyDockerFailure(failure({ code: 'ENOENT' }), { state: null }), null);
});

test('a container that never started is a Docker fault, not the user code', () => {
  assert.equal(classifyDockerFailure(failure({ code: 127 }), { state: created }), null);
});

test('no error advertises no failure', () => {
  assert.equal(classifyDockerFailure(null), null);
});

test('memory flags pin swap to the memory limit so swap cannot bypass the cap', () => {
  assert.deepEqual(memoryFlags('128m'), ['--memory=128m', '--memory-swap=128m']);
});

test('every verdict caused by submitted code consumes an attempt', () => {
  for (const status of ['MEMORY_LIMIT', 'OUTPUT_LIMIT', 'RUNTIME_ERROR', 'TIME_LIMIT']) {
    assert.equal(isUserFault(status), true, status);
  }
  assert.equal(isUserFault('ACCEPTED'), false);
  assert.equal(isUserFault('WRONG_ANSWER'), false);
});

test('a limit violation is logged with the user id and never the source code', () => {
  const lines = [];
  logLimitViolation('MEMORY_LIMIT', { userId: 'user-1', problemId: 'p1', language: 'python', sourceCode: 'DO_NOT_LOG' }, { warn: line => lines.push(line) });
  assert.equal(lines.length, 1);
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.event, 'judge_limit_violation');
  assert.equal(entry.limit, 'MEMORY_LIMIT');
  assert.equal(entry.userId, 'user-1');
  assert.equal(entry.problemId, 'p1');
  assert.ok(!lines[0].includes('DO_NOT_LOG'));
});

test('non-limit verdicts are not logged', () => {
  const lines = [];
  for (const status of ['ACCEPTED', 'WRONG_ANSWER', 'RUNTIME_ERROR']) {
    logLimitViolation(status, { userId: 'user-1' }, { warn: line => lines.push(line) });
  }
  assert.equal(lines.length, 0);
});

test('the stale-container sweep never throws without a Docker daemon', async () => {
  assert.equal(typeof await sweepStaleJudgeContainers({ olderThan: '10m' }), 'number');
});
