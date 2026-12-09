import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { syllabus, algorithms } from '../prisma/seedData.js';
import { advancedProblems } from '../prisma/learningPack.js';
import { javascriptLessons } from '../prisma/seedDataJs.js';
import { javaLessons } from '../prisma/seedDataJava.js';
import { cppLessons } from '../prisma/seedDataCpp.js';
import { STDIO_FORMATS, toStdio } from '../prisma/stdioFormat.js';
import { STDIO_LANGUAGES, isStdioProblem, normalizeOutput, problemLanguages } from '../src/problems/stdio.js';
import { javaMainClass } from '../src/problems/stdioJudge.js';
import { submitProblem, runProblemCode } from '../src/problems/service.js';

const authored = [
  ...syllabus.flatMap(section => section.problems),
  ...algorithms,
  ...advancedProblems,
  ...javascriptLessons.flatMap(lesson => lesson.problems),
  ...javaLessons.flatMap(lesson => lesson.problems),
  ...cppLessons.flatMap(lesson => lesson.problems),
];
const programs = authored.filter(problem => problem.language !== 'sql');

test('every non-SQL practice problem is seeded as a Codeforces-style whole program', () => {
  assert.equal(programs.length, 43);
  for (const problem of programs) {
    assert.ok(STDIO_FORMATS[problem.id], `${problem.id} has a stdin/stdout format`);
    const seeded = toStdio(problem);
    assert.equal(seeded.functionName, '', problem.id);
    assert.equal(seeded.starterCode, '', `${problem.id} starts from an empty editor`);
    assert.match(seeded.statement, /\n\n## Input\n.+\n\n## Output\n.+/s, problem.id);
    assert.equal(seeded.cases.length, problem.cases.length, `${problem.id} keeps every test`);
    for (const [input, output] of seeded.cases) {
      assert.equal(typeof input, 'string');
      assert.equal(typeof output, 'string');
      assert.ok(input.endsWith('\n'), `${problem.id} input lines end with a newline`);
    }
    assert.ok(isStdioProblem({ language: seeded.language, functionName: seeded.functionName }));
  }
});

test('SQL problems stay query problems', () => {
  for (const problem of authored.filter(item => item.language === 'sql')) {
    assert.equal(STDIO_FORMATS[problem.id], undefined);
    assert.equal(toStdio(problem), problem);
    assert.deepEqual(problemLanguages(problem), ['sql']);
  }
});

test('the same task in several course languages shares one title and statement', () => {
  const groups = [['py-even', 'js-is-even', 'java-is-even', 'cpp-is-even'], ['py-max3', 'js-max-of-three', 'java-max-of-three', 'cpp-max-of-three'], ['js-sum-array', 'java-sum-array', 'cpp-sum'], ['js-reverse-string', 'java-reverse-string', 'cpp-reverse-word'], ['js-count-vowels', 'java-count-vowels']];
  const byId = Object.fromEntries(programs.map(problem => [problem.id, toStdio(problem)]));
  for (const ids of groups) {
    const keys = new Set(ids.map(id => `${byId[id].title}\n${byId[id].statement}`));
    assert.equal(keys.size, 1, ids.join(', '));
  }
});

const python = spawnSync('python3', ['--version']).status === 0;
test('reference programs pass every converted test case', { skip: !python && 'python3 is not installed' }, () => {
  for (const problem of programs) {
    const { solution } = STDIO_FORMATS[problem.id];
    for (const [index, [input, expected]] of toStdio(problem).cases.entries()) {
      const run = spawnSync('python3', ['-c', solution], { input, encoding: 'utf8', timeout: 20000 });
      assert.equal(run.status, 0, `${problem.id} case ${index}: ${run.stderr}`);
      assert.equal(normalizeOutput(run.stdout), normalizeOutput(expected), `${problem.id} case ${index}`);
    }
  }
});

test('output comparison ignores trailing spaces and blank lines but not line structure', () => {
  assert.equal(normalizeOutput('1 2 3  \n\n\n'), '1 2 3');
  assert.equal(normalizeOutput('a\r\nb\r\n'), 'a\nb');
  assert.notEqual(normalizeOutput('1\n2'), normalizeOutput('1 2'));
});

test('Java runs the public class that holds main', () => {
  assert.equal(javaMainClass('import java.util.*;\npublic class Solution { public static void main(String[] a){} }'), 'Solution');
  assert.equal(javaMainClass('class Main { public static void main(String[] a){} }'), 'Main');
  assert.equal(javaMainClass('// nothing'), 'Main');
});

function bank() {
  const submissions = [];
  const problems = {
    sum: { id: 'sum', lessonId: null, lesson: null, isPublished: true, language: 'cpp', functionName: '', rewardXp: 20, rewardCoins: 5, testCases: [{ argsJson: '"1\\n5\\n"', expectedJson: '"5"' }] },
    fn: { id: 'fn', lessonId: null, lesson: null, isPublished: true, language: 'python', functionName: 'solve', rewardXp: 20, rewardCoins: 5, testCases: [{ argsJson: '[2]', expectedJson: '4' }] },
  };
  const tx = {
    submission: { create: async ({ data }) => { const row = { ...data, id: `s${submissions.length + 1}` }; submissions.push(row); return row; } },
    problemCompletion: { create: async () => {} },
    rewardLedger: { create: async () => {} },
    user: { update: async () => {} },
  };
  return {
    submissions,
    prisma: {
      problem: { findFirst: async ({ where }) => problems[where.id] ?? null },
      submission: { findFirst: async () => null },
      $transaction: async callback => callback(tx),
    },
  };
}

test('a whole-program problem accepts every judged language and judges in the chosen one', async () => {
  assert.deepEqual(STDIO_LANGUAGES, ['python', 'javascript', 'java', 'cpp']);
  for (const language of STDIO_LANGUAGES) {
    const { prisma } = bank();
    let judged;
    const result = await submitProblem(prisma, { userId: 'u1', problemId: 'sum', sourceCode: 'x', language, judge: async job => { judged = job; return { status: 'ACCEPTED', passedCases: 1, totalCases: 1 }; } });
    assert.equal(result.status, 'ACCEPTED');
    assert.equal(judged.language, language);
    assert.equal(judged.functionName, '');
  }
});

test('function problems still accept only their own language', async () => {
  const { prisma } = bank();
  await assert.rejects(
    submitProblem(prisma, { userId: 'u1', problemId: 'fn', sourceCode: 'x', language: 'java', judge: async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 }) }),
    error => error.code === 'UNSUPPORTED_LANGUAGE',
  );
});

test('compile errors are returned to the player but never stored', async () => {
  const { prisma, submissions } = bank();
  const result = await submitProblem(prisma, { userId: 'u1', problemId: 'sum', sourceCode: 'oops', language: 'java', judge: async () => ({ status: 'RUNTIME_ERROR', passedCases: 0, totalCases: 1, compileError: 'Main.java:1: error' }) });
  assert.equal(result.compileError, 'Main.java:1: error');
  assert.equal(submissions[0].compileError, undefined);
});

test('custom runs: whole programs only, one at a time per player', async () => {
  const { prisma } = bank();
  await assert.rejects(runProblemCode(prisma, { userId: 'r1', problemId: 'fn', sourceCode: 'x', language: 'python', input: '', runner: async () => ({}) }), error => error.code === 'RUN_UNSUPPORTED');
  await assert.rejects(runProblemCode(prisma, { userId: 'r1', problemId: 'sum', sourceCode: 'x', language: 'sql', input: '', runner: async () => ({}) }), error => error.code === 'UNSUPPORTED_LANGUAGE');
  let release;
  const slow = runProblemCode(prisma, { userId: 'r2', problemId: 'sum', sourceCode: 'x', language: 'python', input: '1\n5\n', runner: () => new Promise(done => { release = done; }) });
  await new Promise(done => setTimeout(done, 10));
  await assert.rejects(runProblemCode(prisma, { userId: 'r2', problemId: 'sum', sourceCode: 'x', language: 'python', input: '', runner: async () => ({}) }), error => error.code === 'RUN_COOLDOWN');
  release({ status: 'EXECUTED', stdout: '5\n' });
  assert.equal((await slow).stdout, '5\n');
});
