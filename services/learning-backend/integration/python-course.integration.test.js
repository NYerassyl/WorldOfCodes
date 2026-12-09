import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import { PrismaClient } from '@prisma/client';
import { createLearningRouter, createProblemsRouter, makeRequireAuth } from '../src/index.js';
import { errorMiddleware } from '../src/lib/errors.js';
import { pythonLessons, pythonModules, quizAnswers } from '../src/learning/pythonCourse.js';

// Requires a migrated, seeded localhost *_test database (prisma migrate deploy &&
// node prisma/seed.js). It never resets or deletes shared state on another host.
const database = new URL(process.env.DATABASE_URL || 'http://missing');
if (!['localhost', '127.0.0.1'].includes(database.hostname) || !database.pathname.endsWith('_test')) {
  throw new Error('A dedicated localhost *_test PostgreSQL database is required');
}
const prisma = new PrismaClient();
const suffix = Array.from(randomBytes(10), n => String.fromCharCode(97 + n % 26)).join('');

async function startApp() {
  const app = express();
  app.use(express.json({ limit: '32kb' }));
  const auth = makeRequireAuth(prisma);
  app.use('/api', createLearningRouter(prisma, auth));
  app.use('/api', createProblemsRouter(prisma, auth));
  app.use(errorMiddleware);
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  return { server, url: 'http://127.0.0.1:' + server.address().port + '/api' };
}

test('Python course quiz grading, unlock chain, rewards once and exercise exclusion', { timeout: 60000 }, async t => {
  let server, url, token, user;
  async function request(path, { method = 'GET', data, auth = token } = {}) {
    const response = await fetch(url + path, {
      method,
      headers: { ...(auth ? { authorization: 'Bearer ' + auth } : {}), ...(data !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  try {
    await prisma.$connect();
    ({ server, url } = await startApp());
    // FastAPI is the JWT issuer in production; this isolated test creates the
    // same hashed AuthSession row directly so it does not need that service.
    token = randomBytes(32).toString('base64url');
    user = await prisma.user.create({ data: {
      id: randomUUID(),
      email: 'python-' + suffix + '@example.com',
      passwordHash: 'isolated-test-fixture-only',
      nickname: 'python' + suffix,
      normalizedNickname: 'python' + suffix,
    } });
    await prisma.authSession.create({ data: {
      userId: user.id,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    } });

    await t.test('course and topic text are localized while quiz answers stay hidden', async () => {
      const catalog = await request('/learning/courses?lang=kk', { auth: null });
      const course = catalog.body.courses.find(item => item.id === 'python-course');
      assert.equal(course.title, 'Python нөлден');
      assert.equal(course.topics.length, 10);
      assert.equal(course.topics.reduce((count, topic) => count + topic.exerciseCount, 0), 165);
      assert.ok(course.topics.every(topic => typeof topic.moduleSummary === 'string' && topic.moduleSummary.length > 0));

      const first = pythonLessons[0].id;
      const detail = await request(`/learning/lessons/${first}?lang=kk`, { auth: null });
      assert.equal(detail.status, 200);
      assert.equal(detail.body.lesson.id, first);
      assert.equal(detail.body.lesson.quiz.questions.length, 10);
      assert.equal(detail.body.lesson.quiz.passMark, 7);
      assert.equal(detail.body.lesson.exercises.length, 0);
      const serialized = JSON.stringify(detail.body);
      assert.ok(!serialized.includes('"answer"'));
      assert.ok(!serialized.includes('"why"'));
      assert.ok(!serialized.includes('"solution"'));
      assert.ok(!serialized.includes('"testCases"'));
      assert.ok(detail.body.lesson.title.length > 0);
    });

    await t.test('the next topic is locked until the previous quiz is passed', async () => {
      const [first, second] = pythonLessons.map(lesson => lesson.id);
      const locked = await request(`/learning/lessons/${second}/quiz`, { method: 'POST', data: { answers: quizAnswers(second) } });
      assert.equal(locked.status, 409);
      assert.equal(locked.body.error.code, 'LESSON_LOCKED');
      assert.equal(await prisma.quizResult.count({ where: { userId: user.id } }), 0);

      const failed = await request(`/learning/lessons/${first}/quiz`, { method: 'POST', data: {
        answers: quizAnswers(first).map(answer => (answer + 1) % 4),
      } });
      assert.equal(failed.status, 200);
      assert.equal(failed.body.passed, false);
      assert.equal(failed.body.answers, undefined);
      assert.ok(failed.body.results.every(result => !('why' in result)));
      assert.equal((await prisma.user.findUnique({ where: { id: user.id }, select: { xp: true } })).xp, 0);

      const passed = await request(`/learning/lessons/${first}/quiz`, { method: 'POST', data: { answers: quizAnswers(first) } });
      assert.equal(passed.status, 200);
      assert.equal(passed.body.passed, true);
      assert.deepEqual(passed.body.answers, quizAnswers(first));
      assert.ok(passed.body.results.every(result => typeof result.why === 'string'));
      assert.equal(passed.body.rewarded, true);
      assert.equal((await prisma.user.findUnique({ where: { id: user.id }, select: { xp: true } })).xp, 20);

      const repeated = await request(`/learning/lessons/${first}/quiz`, { method: 'POST', data: { answers: quizAnswers(first) } });
      assert.equal(repeated.body.rewarded, false);
      assert.equal(repeated.body.earnedXp, 0);
      assert.equal((await prisma.user.findUnique({ where: { id: user.id }, select: { xp: true } })).xp, 20);
      assert.equal(await prisma.rewardLedger.count({ where: { userId: user.id, kind: 'QUIZ' } }), 1);

      const opened = await request(`/learning/lessons/${second}/quiz`, { method: 'POST', data: { answers: quizAnswers(second) } });
      assert.equal(opened.status, 200);
      assert.equal(opened.body.passed, true);
    });

    await t.test('progress exposes unlock, quiz and exercise counters', async () => {
      const progress = await request('/learning/progress');
      const first = progress.body.lessons.find(row => row.lessonId === pythonLessons[0].id);
      assert.equal(first.unlocked, true);
      assert.equal(first.quizBest, 10);
      assert.equal(first.quizPassed, true);
      assert.equal(first.exercisesDone, 0);
      assert.equal(first.exercisesTotal, 0);
      const third = progress.body.lessons.find(row => row.lessonId === pythonLessons[2].id);
      assert.equal(third, undefined);
      const second = progress.body.lessons.find(row => row.lessonId === pythonLessons[1].id);
      assert.equal(second.unlocked, true);
      assert.equal(second.exercisesTotal, 0);
    });

    await t.test('lesson exercises are reachable by id but absent from the challenge bank', async () => {
      const exercise = pythonLessons.find(lesson => lesson.topic.exercises.length).topic.exercises[0];
      assert.equal(await prisma.problem.count({ where: { id: exercise.id, isLessonExercise: true } }), 1);
      const bank = await request('/problems', { auth: null });
      assert.equal(bank.status, 200);
      assert.equal(bank.body.problems.some(problem => problem.id === exercise.id), false);
      assert.equal(bank.body.problems.some(problem => problem.id.startsWith('pcc-')), false);
      const direct = await request('/problems/' + exercise.id, { auth: null });
      assert.equal(direct.status, 200);
      assert.equal(direct.body.problem.id, exercise.id);
      assert.equal(direct.body.problem.examples.length, 1);
      assert.equal('solution' in direct.body.problem, false);
    });

    await t.test('module summaries and stable ids cover every content topic', async () => {
      assert.equal(pythonModules.length, 10);
      assert.equal(await prisma.lesson.count({ where: { topic: { courseId: 'python-course' } } }), 58);
      assert.equal(await prisma.problem.count({ where: { isLessonExercise: true } }), 165);
      for (const lesson of pythonLessons) {
        const row = await prisma.lesson.findUnique({ where: { id: lesson.id }, select: { prerequisiteId: true } });
        assert.equal(row.prerequisiteId, lesson.prerequisiteId);
      }
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (user) await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    await prisma.$disconnect();
  }
});
