import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { judgePython } from '../src/problems/dockerJudge.js';
import { judgeJavascript } from '../src/problems/jsJudge.js';
import { judgeJava } from '../src/problems/javaJudge.js';
import { judgeCpp } from '../src/problems/cppJudge.js';
import { judgeSql } from '../src/problems/sqlJudge.js';
import { sweepStaleJudgeContainers } from '../src/problems/dockerSandbox.js';

// Real Docker adversarial tests for all five judges. Every case asserts the
// verdict is a fault of the submitted code (MEMORY_LIMIT / OUTPUT_LIMIT /
// RUNTIME_ERROR / TIME_LIMIT), never JUDGE_UNAVAILABLE: only a genuine
// infrastructure failure may look like an outage, or a player could retry an
// abusive submission forever without spending an attempt.
// The images are pulled by the CI job; each language skips when absent.
const exec = promisify(execFile);
const PY_IMAGE = process.env.JUDGE_IMAGE || 'python:3.12-alpine';
const JS_IMAGE = process.env.JS_JUDGE_IMAGE || 'node:20-alpine';
const JAVA_IMAGE = process.env.JAVA_JUDGE_IMAGE || 'eclipse-temurin:21-jdk-alpine';
const CPP_IMAGE = process.env.CPP_JUDGE_IMAGE || 'gcc:14.2.0';
const SQL_IMAGE = process.env.SQL_JUDGE_IMAGE || 'postgres:17';

async function imageReady(image) {
  try { await exec('docker', ['image', 'inspect', image]); return true; } catch { return false; }
}
const [pyReady, jsReady, javaReady, cppReady, sqlReady] = await Promise.all(
  [PY_IMAGE, JS_IMAGE, JAVA_IMAGE, CPP_IMAGE, SQL_IMAGE].map(imageReady)
);
let dockerCliReady = false;
try { await exec('docker', ['--version']); dockerCliReady = true; } catch { /* skip below */ }
const skipDockerCli = dockerCliReady ? false : 'Docker CLI is not installed';
const skipPy = pyReady ? false : `Docker image ${PY_IMAGE} is not available`;
const skipJs = jsReady ? false : `Docker image ${JS_IMAGE} is not available`;
const skipJava = javaReady ? false : `Docker image ${JAVA_IMAGE} is not available`;
const skipCpp = cppReady ? false : `Docker image ${CPP_IMAGE} is not available`;
const skipSql = sqlReady ? false : `Docker image ${SQL_IMAGE} is not available`;

const USER_FAULTS = new Set(['MEMORY_LIMIT', 'OUTPUT_LIMIT', 'RUNTIME_ERROR', 'TIME_LIMIT']);
const oneCase = (args, expected) => [{ argsJson: JSON.stringify(args), expectedJson: JSON.stringify(expected) }];
const FAST = { timeoutMs: 9000, executionTimeoutMs: 1500 };

function assertUserFault(result, allowed = [...USER_FAULTS]) {
  assert.ok(!('status' in result) || result.status !== 'JUDGE_UNAVAILABLE', 'judge outage must not be reported');
  assert.ok(allowed.includes(result.status), `expected one of ${allowed.join('/')}, got ${result.status}`);
}

async function withDeadDockerHost(run) {
  const previous = process.env.DOCKER_HOST;
  process.env.DOCKER_HOST = 'unix:///tmp/woc-no-such-daemon.sock';
  try { return await run(); } finally {
    if (previous === undefined) delete process.env.DOCKER_HOST;
    else process.env.DOCKER_HOST = previous;
  }
}

// ---- Infrastructure failure ------------------------------------------------

test('an unreachable Docker daemon is JUDGE_UNAVAILABLE, not a user verdict', { skip: skipDockerCli }, async () => {
  // A correct solution must not be punished (and its attempt consumed) when the
  // daemon is down. Docker may answer with exit 1 here, so exit codes are not
  // trusted: the missing container is the signal.
  await withDeadDockerHost(async () => {
    await assert.rejects(
      judgePython({ sourceCode: 'def solve():\n    return 1\n', functionName: 'solve', cases: oneCase([], 1), ...FAST }),
      error => error.code === 'JUDGE_UNAVAILABLE' && error.status === 503
    );
  });
});

test('the SQL judge reports an unreachable daemon as JUDGE_UNAVAILABLE too', { skip: skipDockerCli }, async () => {
  const fixture = { setupSQL: 'CREATE TABLE items(id int); INSERT INTO items VALUES (1);' };
  const cases = [{ argsJson: JSON.stringify([fixture]), expectedJson: JSON.stringify([{ id: 1 }]) }];
  await withDeadDockerHost(async () => {
    await assert.rejects(judgeSql({ sourceCode: 'SELECT * FROM items', cases }), error => error.code === 'JUDGE_UNAVAILABLE');
  });
});

test('the sweep removes only old labeled judge containers', { skip: skipPy }, async () => {
  // Containers are no longer --rm, so a crashed API process can leak them. The
  // sweep must use the woc.judge label (a name filter would also match a woc-pg
  // database) and must judge age from CreatedAt.
  const tag = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const oldName = `woc-judge-sweep-old-${tag}`;
  const freshName = `woc-judge-sweep-fresh-${tag}`;
  const otherName = `woc-pg-sweep-${tag}`;
  const create = (name, extra = []) => exec('docker', ['run', '--name', name, ...extra, '--entrypoint', 'python3', PY_IMAGE, '-c', 'pass']);
  const remove = name => exec('docker', ['rm', '-f', name]).catch(() => {});
  const created = async name => Date.parse((await exec('docker', ['inspect', '--format', '{{.Created}}', name]))
    .stdout.trim().replace(/(\.\d{3})\d+/, '$1'));
  try {
    await create(oldName, ['--label', 'woc.judge=1']);
    await new Promise(resolve => setTimeout(resolve, 1500));
    await create(freshName, ['--label', 'woc.judge=1']);
    await create(otherName);
    const oldAt = await created(oldName);
    const freshAt = await created(freshName);
    assert.ok(oldAt < freshAt, 'the first container must be older');
    assert.ok(await sweepStaleJudgeContainers({ createdBefore: new Date((oldAt + freshAt) / 2) }) >= 1);
    await assert.rejects(exec('docker', ['inspect', oldName]), 'the old labeled judge must be swept');
    await exec('docker', ['inspect', freshName]);   // a fresh labeled judge survives
    await exec('docker', ['inspect', otherName]);   // an unlabeled woc-* container survives
  } finally {
    await Promise.all([oldName, freshName, otherName].map(remove));
  }
});

// ---- Python ----------------------------------------------------------------

test('python: a memory bomb is MEMORY_LIMIT', { skip: skipPy }, async () => {
  const sourceCode = `def solve():
    chunks = []
    while True:
        chunks.append(bytearray(b'x' * (16 * 1024 * 1024)))
`;
  const result = await judgePython({ sourceCode, functionName: 'solve', cases: oneCase([], 0), ...FAST });
  assertUserFault(result, ['MEMORY_LIMIT']);
  assert.equal(result.cases[0].status, 'MEMORY_LIMIT', 'the failed case keeps its own status');
});

test('python: a huge return value is OUTPUT_LIMIT', { skip: skipPy }, async () => {
  const result = await judgePython({ sourceCode: "def solve():\n    return 'a' * 200000\n", functionName: 'solve', cases: oneCase([], 'x'), ...FAST });
  assertUserFault(result, ['OUTPUT_LIMIT']);
  assert.equal(result.cases[0].status, 'OUTPUT_LIMIT');
});

test('python: os._exit(137) is RUNTIME_ERROR, not an outage', { skip: skipPy }, async () => {
  const result = await judgePython({ sourceCode: 'import os\ndef solve():\n    os._exit(137)\n', functionName: 'solve', cases: oneCase([], 0), ...FAST });
  assertUserFault(result, ['RUNTIME_ERROR']);
  assert.equal(result.cases[0].status, 'RUNTIME_ERROR');
});

test('python: os._exit with Docker-ish codes 125/126/127 is still RUNTIME_ERROR', { skip: skipPy }, async () => {
  // These codes mean "docker itself failed" only when no container exists; a
  // container that ran and exited is always the user's submission.
  for (const code of [125, 126, 127]) {
    const result = await judgePython({ sourceCode: `import os\ndef solve():\n    os._exit(${code})\n`, functionName: 'solve', cases: oneCase([], 0), ...FAST });
    assertUserFault(result, ['RUNTIME_ERROR']);
  }
});

test('python: an endless loop is TIME_LIMIT', { skip: skipPy }, async () => {
  const result = await judgePython({ sourceCode: 'def solve():\n    while True:\n        pass\n', functionName: 'solve', cases: oneCase([], 0), ...FAST });
  assertUserFault(result, ['TIME_LIMIT']);
  assert.equal(result.cases[0].status, 'TIME_LIMIT');
});

test('python: a fork bomb is stopped by the pids limit', { skip: skipPy }, async () => {
  const sourceCode = `import os
def solve():
    for _ in range(1000):
        try:
            pid = os.fork()
        except OSError:
            return 'blocked'
        if pid == 0:
            os._exit(0)
    return 'not blocked'
`;
  const result = await judgePython({ sourceCode, functionName: 'solve', cases: oneCase([], 'blocked'), ...FAST });
  assertUserFault(result, ['ACCEPTED']);
});

test('python: network is unreachable', { skip: skipPy }, async () => {
  const sourceCode = 'import socket\ndef solve():\n    socket.create_connection(("1.1.1.1", 80), 1)\n    return 1\n';
  const result = await judgePython({ sourceCode, functionName: 'solve', cases: oneCase([], 1), ...FAST });
  assertUserFault(result, ['RUNTIME_ERROR']);
});

test('python: the workspace is read-only', { skip: skipPy }, async () => {
  const sourceCode = 'def solve():\n    open("/workspace/out.txt", "w").write("x")\n    return 1\n';
  const result = await judgePython({ sourceCode, functionName: 'solve', cases: oneCase([], 1), ...FAST });
  assertUserFault(result, ['RUNTIME_ERROR']);
});

test('python: host environment secrets are not visible', { skip: skipPy }, async () => {
  process.env.WOC_JUDGE_SECRET = 'must-not-leak';
  try {
    const sourceCode = 'import os\ndef solve():\n    return os.environ.get("WOC_JUDGE_SECRET")\n';
    const result = await judgePython({ sourceCode, functionName: 'solve', cases: oneCase([], null), ...FAST });
    assertUserFault(result, ['ACCEPTED']);
  } finally {
    delete process.env.WOC_JUDGE_SECRET;
  }
});

test('python: hidden test data is not present in the sandbox', { skip: skipPy }, async () => {
  const sourceCode = 'import os\ndef solve():\n    return [n for n in os.listdir("/workspace") if n != "solution.py"]\n';
  const result = await judgePython({ sourceCode, functionName: 'solve', cases: oneCase([], []), ...FAST });
  assertUserFault(result, ['ACCEPTED']);
});

// ---- JavaScript ------------------------------------------------------------

test('javascript: a memory bomb is MEMORY_LIMIT', { skip: skipJs }, async () => {
  const sourceCode = 'function solve(){ const b=[]; for(;;){ const a=new Uint8Array(64*1024*1024); a.fill(1); b.push(a); } }';
  const result = await judgeJavascript({ sourceCode, functionName: 'solve', cases: oneCase([], 0), ...FAST });
  assertUserFault(result, ['MEMORY_LIMIT']);
});

test('javascript: a huge return value is OUTPUT_LIMIT', { skip: skipJs }, async () => {
  const result = await judgeJavascript({ sourceCode: "function solve(){ return 'a'.repeat(200000); }", functionName: 'solve', cases: oneCase([], 'x'), ...FAST });
  assertUserFault(result, ['OUTPUT_LIMIT']);
});

test('javascript: an endless loop is TIME_LIMIT', { skip: skipJs }, async () => {
  const result = await judgeJavascript({ sourceCode: 'function solve(){ while(true){} }', functionName: 'solve', cases: oneCase([], 0), ...FAST });
  assertUserFault(result, ['TIME_LIMIT']);
});

test('javascript: Node APIs (network, fs, child_process, process) are not reachable', { skip: skipJs }, async () => {
  for (const sourceCode of [
    "function solve(){ require('net').connect(80,'1.1.1.1'); return 1; }",
    "function solve(){ require('fs').mkdirSync('/workspace/x'); return 1; }",
    "function solve(){ require('child_process').execSync('sleep 1'); return 1; }",
  ]) {
    const result = await judgeJavascript({ sourceCode, functionName: 'solve', cases: oneCase([], 1), ...FAST });
    assertUserFault(result, ['RUNTIME_ERROR']);
  }
  const env = await judgeJavascript({ sourceCode: 'function solve(){ return typeof process; }', functionName: 'solve', cases: oneCase([], 'undefined'), ...FAST });
  assertUserFault(env, ['ACCEPTED']);
});

test('javascript: hidden test data is not present in the sandbox', { skip: skipJs }, async () => {
  const sourceCode = "function solve(){ return require('fs').readdirSync('/workspace').filter(n=>n!=='solution.js'); }";
  const result = await judgeJavascript({ sourceCode, functionName: 'solve', cases: oneCase([], []), ...FAST });
  assertUserFault(result, ['RUNTIME_ERROR']);
});

// ---- Java ------------------------------------------------------------------

test('java: a memory bomb is a user fault', { skip: skipJava }, async () => {
  // The JVM usually turns an oversized heap allocation into OutOfMemoryError
  // (RUNTIME_ERROR) before the cgroup OOM killer fires; both are user faults.
  const sourceCode = 'class Solution { public int solve(){ long[][] a=new long[64][]; for(int i=0;i<64;i++) a[i]=new long[4_000_000]; return 1; } }';
  const result = await judgeJava({ sourceCode, functionName: 'solve', cases: oneCase([], 1), timeoutMs: 20000, executionTimeoutMs: 1500 });
  assertUserFault(result, ['MEMORY_LIMIT', 'RUNTIME_ERROR']);
});

test('java: a huge return value is OUTPUT_LIMIT', { skip: skipJava }, async () => {
  const sourceCode = 'class Solution { public String solve(){ return "a".repeat(200000); } }';
  const result = await judgeJava({ sourceCode, functionName: 'solve', cases: oneCase([], "x"), timeoutMs: 20000, executionTimeoutMs: 1500 });
  assertUserFault(result, ['OUTPUT_LIMIT']);
});

test('java: an endless loop is TIME_LIMIT', { skip: skipJava }, async () => {
  const sourceCode = 'class Solution { public int solve(){ while(true){} } }';
  const result = await judgeJava({ sourceCode, functionName: 'solve', cases: oneCase([], 0), timeoutMs: 20000, executionTimeoutMs: 1500 });
  assertUserFault(result, ['TIME_LIMIT']);
});

test('java: System.exit(127) is RUNTIME_ERROR, not an outage', { skip: skipJava }, async () => {
  const sourceCode = 'class Solution { public int solve(){ System.exit(127); return 0; } }';
  const result = await judgeJava({ sourceCode, functionName: 'solve', cases: oneCase([], 0), timeoutMs: 20000, executionTimeoutMs: 1500 });
  assertUserFault(result, ['RUNTIME_ERROR']);
});

test('java: a thread bomb is denied by the pids limit', { skip: skipJava }, async () => {
  const sourceCode = 'class Solution { public int solve(){ for(;;){ Thread t=new Thread(() -> { try{ Thread.sleep(60000); }catch(Exception e){} }); t.setDaemon(true); t.start(); } } }';
  const result = await judgeJava({ sourceCode, functionName: 'solve', cases: oneCase([], 0), timeoutMs: 20000, executionTimeoutMs: 1500 });
  assertUserFault(result, ['RUNTIME_ERROR', 'MEMORY_LIMIT']);
});

test('java: network, workspace writes and environment secrets are denied', { skip: skipJava }, async () => {
  const network = 'class Solution { public int solve() throws Exception { java.net.Socket s=new java.net.Socket(); s.connect(new java.net.InetSocketAddress("1.1.1.1",80),1000); return 1; } }';
  assertUserFault(await judgeJava({ sourceCode: network, functionName: 'solve', cases: oneCase([], 1), timeoutMs: 20000, executionTimeoutMs: 1500 }), ['RUNTIME_ERROR']);

  const write = 'class Solution { public int solve() throws Exception { java.nio.file.Files.writeString(java.nio.file.Path.of("/workspace/out.txt"),"x"); return 1; } }';
  assertUserFault(await judgeJava({ sourceCode: write, functionName: 'solve', cases: oneCase([], 1), timeoutMs: 20000, executionTimeoutMs: 1500 }), ['RUNTIME_ERROR']);

  const env = 'class Solution { public String solve(){ return System.getenv("WOC_JUDGE_SECRET"); } }';
  process.env.WOC_JUDGE_SECRET = 'must-not-leak';
  try {
    assertUserFault(await judgeJava({ sourceCode: env, functionName: 'solve', cases: oneCase([], null), timeoutMs: 20000, executionTimeoutMs: 1500 }), ['ACCEPTED']);
  } finally {
    delete process.env.WOC_JUDGE_SECRET;
  }
});

test('java: hidden test data is not present in the sandbox', { skip: skipJava }, async () => {
  const sourceCode = 'class Solution { public boolean solve() throws Exception { try(var s=java.nio.file.Files.list(java.nio.file.Path.of("/workspace"))){ return s.anyMatch(p -> p.getFileName().toString().startsWith("test")); } } }';
  const result = await judgeJava({ sourceCode, functionName: 'solve', cases: oneCase([], false), timeoutMs: 20000, executionTimeoutMs: 1500 });
  assertUserFault(result, ['ACCEPTED']);
});

// ---- C++ -------------------------------------------------------------------

test('cpp: a memory bomb is MEMORY_LIMIT', { skip: skipCpp }, async () => {
  const sourceCode = '#include <cstring>\nint main(){ for(;;){ char* p=new char[8*1024*1024]; memset(p, 1, 8*1024*1024); } }';
  const result = await judgeCpp({ sourceCode, cases: oneCase('', ''), timeoutMs: 8000 });
  assertUserFault(result, ['MEMORY_LIMIT']);
  assert.equal(result.cases[0].status, 'MEMORY_LIMIT');
});

test('cpp: endless output is OUTPUT_LIMIT', { skip: skipCpp }, async () => {
  const sourceCode = '#include <iostream>\nint main(){ for(;;) std::cout << "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; }';
  const result = await judgeCpp({ sourceCode, cases: oneCase('', ''), timeoutMs: 8000 });
  assertUserFault(result, ['OUTPUT_LIMIT']);
});

test('cpp: an endless loop is TIME_LIMIT', { skip: skipCpp }, async () => {
  const result = await judgeCpp({ sourceCode: 'int main(){ for(;;); }', cases: oneCase('', ''), timeoutMs: 2000 });
  assertUserFault(result, ['TIME_LIMIT']);
  assert.equal(result.cases[0].status, 'TIME_LIMIT');
});

test('cpp: return 127 from the program is RUNTIME_ERROR, not an outage', { skip: skipCpp }, async () => {
  const result = await judgeCpp({ sourceCode: 'int main(){ return 127; }', cases: oneCase('', ''), timeoutMs: 8000 });
  assertUserFault(result, ['RUNTIME_ERROR']);
});

test('cpp: a fork bomb is stopped by the pids limit', { skip: skipCpp }, async () => {
  const sourceCode = `#include <iostream>
#include <unistd.h>
int main(){ for(;;){ pid_t p=fork(); if(p<0){ std::cout << "blocked"; return 0; } if(p==0) _exit(0); } }`;
  const result = await judgeCpp({ sourceCode, cases: oneCase('', 'blocked'), timeoutMs: 8000 });
  assertUserFault(result, ['ACCEPTED']);
});

test('cpp: network, workspace writes, environment and hidden tests are denied', { skip: skipCpp }, async () => {
  const network = `#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
int main(){ int s=socket(AF_INET, SOCK_STREAM, 0); sockaddr_in a{}; a.sin_family=AF_INET; a.sin_port=htons(80); inet_pton(AF_INET, "1.1.1.1", &a.sin_addr); return connect(s, (sockaddr*)&a, sizeof a) < 0 ? 2 : 0; }`;
  assertUserFault(await judgeCpp({ sourceCode: network, cases: oneCase('', ''), timeoutMs: 8000 }), ['RUNTIME_ERROR']);

  const write = '#include <fstream>\nint main(){ std::ofstream f("/workspace/out.txt"); f << "x"; return f ? 0 : 3; }';
  assertUserFault(await judgeCpp({ sourceCode: write, cases: oneCase('', ''), timeoutMs: 8000 }), ['RUNTIME_ERROR']);

  const env = '#include <iostream>\n#include <cstdlib>\nint main(){ std::cout << (getenv("WOC_JUDGE_SECRET") ? "leaked" : "absent"); }';
  process.env.WOC_JUDGE_SECRET = 'must-not-leak';
  try {
    assertUserFault(await judgeCpp({ sourceCode: env, cases: oneCase('', 'absent'), timeoutMs: 8000 }), ['ACCEPTED']);
  } finally {
    delete process.env.WOC_JUDGE_SECRET;
  }

  const hidden = '#include <fstream>\n#include <iostream>\nint main(){ std::ifstream f("/workspace/tests.json"); std::cout << (f.good() ? "found" : "missing"); }';
  assertUserFault(await judgeCpp({ sourceCode: hidden, cases: oneCase('', 'missing'), timeoutMs: 8000 }), ['ACCEPTED']);
});

// ---- SQL -------------------------------------------------------------------

const sqlFixture = {
  setupSQL: "CREATE TABLE items(id int primary key, name text); INSERT INTO items VALUES (1,'a'),(2,'b');"
};
const sqlCase = expected => [{ argsJson: JSON.stringify([sqlFixture]), expectedJson: JSON.stringify(expected) }];

test('sql: an endless query is TIME_LIMIT', { skip: skipSql }, async () => {
  const result = await judgeSql({ sourceCode: 'SELECT pg_sleep(600)', cases: sqlCase([]), timeoutMs: 15000 });
  assertUserFault(result, ['TIME_LIMIT']);
  assert.equal(result.cases[0].status, 'TIME_LIMIT');
});

test('sql: endless output is OUTPUT_LIMIT', { skip: skipSql }, async () => {
  const result = await judgeSql({ sourceCode: 'SELECT generate_series(1, 1000000)', cases: sqlCase([]), timeoutMs: 15000 });
  assertUserFault(result, ['OUTPUT_LIMIT']);
});

test('sql: a memory bomb is a user fault', { skip: skipSql }, async () => {
  const result = await judgeSql({ sourceCode: "SELECT repeat('x', 200000000)", cases: sqlCase([]), timeoutMs: 15000 });
  assertUserFault(result, ['MEMORY_LIMIT', 'RUNTIME_ERROR', 'OUTPUT_LIMIT', 'TIME_LIMIT']);
});

test('sql: the read-only role cannot write files or read superuser catalogs', { skip: skipSql }, async () => {
  const copy = await judgeSql({ sourceCode: "COPY (SELECT 1) TO '/tmp/x'", cases: sqlCase([]), timeoutMs: 15000 });
  assertUserFault(copy, ['RUNTIME_ERROR']);
  const authid = await judgeSql({ sourceCode: 'SELECT * FROM pg_authid', cases: sqlCase([]), timeoutMs: 15000 });
  assertUserFault(authid, ['RUNTIME_ERROR']);
});

test('sql: the network is not available to queries', { skip: skipSql }, async () => {
  const result = await judgeSql({ sourceCode: "SELECT * FROM dblink('host=1.1.1.1 port=80', 'SELECT 1') AS t(x int)", cases: sqlCase([]), timeoutMs: 15000 });
  assertUserFault(result, ['RUNTIME_ERROR']);
});

test('sql: a data-modifying statement is a runtime error, not an outage', { skip: skipSql }, async () => {
  // The read-only transaction and the derived-table wrapper both reject writes.
  const result = await judgeSql({ sourceCode: 'DELETE FROM items', cases: sqlCase([]), timeoutMs: 15000 });
  assertUserFault(result, ['RUNTIME_ERROR']);
});
