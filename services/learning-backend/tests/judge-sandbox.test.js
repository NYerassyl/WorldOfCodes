import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDockerFailure, isUserFault, memoryFlags } from '../src/problems/dockerSandbox.js';
import { logLimitViolation } from '../src/problems/limitAudit.js';

function failure(props) {
  return Object.assign(new Error('docker run failed'), props);
}

test('output overflow is OUTPUT_LIMIT even though the child was killed', () => {
  assert.equal(classifyDockerFailure(failure({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true })), 'OUTPUT_LIMIT');
});

test('an OOM-killed container is MEMORY_LIMIT', () => {
  assert.equal(classifyDockerFailure(failure({ code: 137 }), { oomKilled: true }), 'MEMORY_LIMIT');
});

test('a judge timeout is TIME_LIMIT', () => {
  assert.equal(classifyDockerFailure(failure({ killed: true, signal: 'SIGKILL' })), 'TIME_LIMIT');
});

test('a non-zero user exit such as os._exit(137) is RUNTIME_ERROR', () => {
  assert.equal(classifyDockerFailure(failure({ code: 137 }), { oomKilled: false }), 'RUNTIME_ERROR');
  assert.equal(classifyDockerFailure(failure({ code: 1 })), 'RUNTIME_ERROR');
});

test('docker CLI, missing image and missing binary faults stay infrastructure', () => {
  assert.equal(classifyDockerFailure(failure({ code: 125 })), null);
  assert.equal(classifyDockerFailure(failure({ code: 126 })), null);
  assert.equal(classifyDockerFailure(failure({ code: 127 })), null);
  assert.equal(classifyDockerFailure(failure({ code: 'ENOENT' })), null);
  assert.equal(classifyDockerFailure(failure({ code: 1 }), { userExitCodes: false }), null);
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
