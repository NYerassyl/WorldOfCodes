import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// Guards the Python course content (docs/PYTHON_COURSE.md): every module listed in
// course.json is complete, bilingual and its reference solutions really pass.
const directory = fileURLToPath(new URL('../content/python/', import.meta.url));
const course = JSON.parse(readFileSync(join(directory, 'course.json'), 'utf8'));
const modules = course.modules.map(name => JSON.parse(readFileSync(join(directory, `${name}.json`), 'utf8')));
const topics = modules.flatMap(module => module.topics);
const text = value => value && typeof value.en === 'string' && value.en.trim() && typeof value.kk === 'string' && value.kk.trim();
const normalize = output => output.replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');

test('course.json lists existing, unique modules in order', () => {
  assert.equal(course.quizSize, 10);
  assert.equal(course.passMark, 7);
  const files = readdirSync(directory).filter(name => /^\d\d-.+\.json$/.test(name)).map(name => name.replace(/\.json$/, ''));
  for (const name of course.modules) assert.ok(files.includes(name), `${name}.json exists`);
  assert.deepEqual(modules.map(module => module.order), [...modules.map(module => module.order)].sort((a, b) => a - b), 'modules are in order');
  assert.equal(new Set(modules.map(module => module.id)).size, modules.length);
  assert.equal(new Set(topics.map(topic => topic.id)).size, topics.length, 'topic ids are unique across the course');
});

test('every topic has theory, a 10-question quiz and (outside the intro) three exercises', () => {
  for (const module of modules) {
    assert.ok(text(module.title) && text(module.summary), module.id);
    for (const topic of module.topics) {
      assert.ok(topic.id.startsWith('pcc-'), topic.id);
      assert.ok(text(topic.title) && text(topic.theory), topic.id);
      for (const lang of ['en', 'kk']) assert.ok(topic.theory[lang].split(/\s+/).length >= (lang === "en" ? 250 : 200), `${topic.id} theory ${lang} is too thin`);
      assert.equal(topic.quiz.length, course.quizSize, topic.id);
      const spread = [0, 0, 0, 0];
      for (const item of topic.quiz) {
        assert.ok(text(item.q) && text(item.why), topic.id);
        for (const lang of ['en', 'kk']) assert.equal(new Set(item.options[lang]).size, 4, `${topic.id}: four distinct options (${lang})`);
        assert.ok([0, 1, 2, 3].includes(item.answer));
        spread[item.answer] += 1;
      }
      assert.ok(Math.max(...spread) <= 4 && Math.min(...spread) >= 1, `${topic.id}: answer positions ${spread}`);
      if (module.id === 'pcc-intro') assert.equal(topic.exercises.length, 0, 'the intro has no coding exercises');
      else assert.equal(topic.exercises.length, 3, topic.id);
    }
  }
});

const workDirectory = mkdtempSync(join(tmpdir(), 'python-content-'));
const python = spawnSync('python3', ['--version']).status === 0;
test('every exercise reference solution passes its own cases; starters do not', { skip: !python && 'python3 is not installed' }, () => {
  for (const topic of topics) {
    for (const exercise of topic.exercises) {
      assert.ok(exercise.id.startsWith(`${topic.id}-`), exercise.id);
      assert.ok(text(exercise.title) && text(exercise.statement.legend) && text(exercise.statement.input) && text(exercise.statement.output), exercise.id);
      assert.ok(exercise.cases.length >= 1);
      for (const [index, testCase] of exercise.cases.entries()) {
        const run = spawnSync('python3', ['-I', '-c', exercise.solution], { input: testCase.input, encoding: 'utf8', timeout: 20000, cwd: workDirectory });
        assert.equal(run.status, 0, `${exercise.id} case ${index}: ${run.stderr}`);
        assert.equal(normalize(run.stdout), normalize(testCase.output), `${exercise.id} case ${index}`);
      }
      if (exercise.starter) {
        const run = spawnSync('python3', ['-I', '-c', exercise.starter], { input: '', encoding: 'utf8', timeout: 20000, cwd: workDirectory });
        assert.ok(run.status !== 0 || normalize(run.stdout) !== normalize(exercise.cases[0].output), `${exercise.id}: the starter must not already pass`);
      }
    }
  }
});
