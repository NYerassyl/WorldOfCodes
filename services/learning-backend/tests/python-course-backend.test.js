import test from 'node:test';
import assert from 'node:assert/strict';
import { submitQuiz } from '../src/learning/quizService.js';
import { submitProblem, getPublicProblemBank } from '../src/problems/service.js';
import { ensurePrerequisite } from '../src/learning/prerequisites.js';
import { quizAnswers, pythonLessons, pythonLessonById, publicExercise } from '../src/learning/pythonCourse.js';

const unique = () => Object.assign(new Error('unique'), { code: 'P2002' });
const accepted = async () => ({ status: 'ACCEPTED', passedCases: 1, totalCases: 1 });

function pythonState() {
  const lessons = new Map(pythonLessons.map(lesson => [lesson.id, {
    id: lesson.id,
    prerequisiteId: lesson.prerequisiteId,
    topic: { courseId: 'python-course', course: { id: 'python-course', isPublished: true } },
  }]));
  return {
    users: { u1: { id: 'u1', xp: 0, coins: 0 } },
    quizzes: [], rewards: [], progress: [], completions: [], submissions: [], problems: new Map(), lessons,
  };
}

function quizFixture() {
  const state = pythonState();
  const txFor = draft => ({
    quizResult: {
      findUnique: async ({ where }) => draft.quizzes.find(row => row.userId === where.userId_lessonId.userId && row.lessonId === where.userId_lessonId.lessonId) ?? null,
      upsert: async ({ where, create, update }) => {
        const id = where.userId_lessonId;
        const old = draft.quizzes.find(row => row.userId === id.userId && row.lessonId === id.lessonId);
        if (!old) { draft.quizzes.push({ ...create }); return; }
        old.bestScore = Math.max(old.bestScore, update.bestScore);
        old.attempts += update.attempts.increment;
        if (update.passedAt) old.passedAt = update.passedAt;
      },
    },
    rewardLedger: { create: async ({ data }) => {
      if (draft.rewards.some(row => row.userId === data.userId && row.kind === data.kind && row.sourceId === data.sourceId)) throw unique();
      draft.rewards.push(data);
    } },
    user: { update: async ({ where, data }) => {
      draft.users[where.id].xp += data.xp.increment;
      draft.users[where.id].coins += data.coins.increment;
    } },
    problem: { count: async ({ where }) => [...draft.problems.values()].filter(p => p.lessonId === where.lessonId && p.isPublished && (!where.isLessonExercise || p.isLessonExercise)).length },
    problemCompletion: { count: async ({ where }) => draft.completions.filter(row => row.userId === where.userId
      && draft.problems.get(row.problemId)?.lessonId === where.problem.lessonId).length },
    lessonProgress: { upsert: async ({ where, create, update }) => {
      const id = where.userId_lessonId;
      let row = draft.progress.find(item => item.userId === id.userId && item.lessonId === id.lessonId);
      if (!row) { row = { ...create }; draft.progress.push(row); } else Object.assign(row, update);
      return row;
    } },
  });
  const prisma = {
    lesson: { findUnique: async ({ where }) => state.lessons.get(where.id) ?? null },
    quizResult: { findUnique: async ({ where }) => state.quizzes.find(row => row.userId === where.userId_lessonId.userId && row.lessonId === where.userId_lessonId.lessonId) ?? null },
    $transaction: async callback => {
      const working = structuredClone({ ...state, problems: new Map(state.problems) });
      const result = await callback(txFor(working));
      Object.assign(state, working);
      return result;
    },
  };
  return { prisma, state };
}

const wrongAnswers = lessonId => quizAnswers(lessonId).map(answer => (answer + 1) % 4);
const passingAnswers = lessonId => quizAnswers(lessonId);

test('quiz grading hides answers and explanations until the first pass', async () => {
  const f = quizFixture();
  const lessonId = pythonLessons[0].id;
  const failed = await submitQuiz(f.prisma, { userId: 'u1', lessonId, answers: wrongAnswers(lessonId) });
  assert.equal(failed.passed, false);
  assert.equal(failed.score, 0);
  assert.equal(failed.total, 10);
  assert.equal(failed.passMark, 7);
  assert.equal(failed.answers, undefined);
  assert.ok(failed.results.every(result => result.correct === false && !('why' in result)));
  assert.equal(f.state.users.u1.xp, 0);
  assert.equal(failed.lessonCompleted, false);

  const passed = await submitQuiz(f.prisma, { userId: 'u1', lessonId, answers: passingAnswers(lessonId) });
  assert.equal(passed.passed, true);
  assert.equal(passed.score, 10);
  assert.deepEqual(passed.answers, quizAnswers(lessonId));
  assert.ok(passed.results.every(result => typeof result.why === 'string' && result.why.length > 0));
  assert.equal(passed.rewarded, true);
  assert.equal(passed.earnedXp, 20);
  assert.equal(passed.earnedCoins, 5);
  assert.equal(passed.lessonCompleted, true, 'intro topics complete on the quiz alone');
  assert.equal(f.state.users.u1.xp, 20);
  assert.equal(f.state.quizzes[0].bestScore, 10);
  assert.equal(f.state.quizzes[0].attempts, 2);
  assert.ok(f.state.quizzes[0].passedAt);
});

test('quiz reward is granted once even when the quiz is passed again', async () => {
  const f = quizFixture();
  const lessonId = pythonLessons[0].id;
  const first = await submitQuiz(f.prisma, { userId: 'u1', lessonId, answers: passingAnswers(lessonId) });
  const second = await submitQuiz(f.prisma, { userId: 'u1', lessonId, answers: passingAnswers(lessonId) });
  assert.equal(first.rewarded, true);
  assert.equal(second.rewarded, false);
  assert.equal(second.earnedXp, 0);
  assert.equal(f.state.users.u1.xp, 20);
  assert.equal(f.state.users.u1.coins, 5);
  assert.equal(f.state.rewards.length, 1);
  assert.equal(f.state.quizzes[0].attempts, 2);
});

test('a locked topic refuses quiz grading until the previous quiz is passed', async () => {
  const f = quizFixture();
  const previous = pythonLessons[0].id;
  const locked = pythonLessons[1].id;
  await assert.rejects(
    submitQuiz(f.prisma, { userId: 'u1', lessonId: locked, answers: passingAnswers(locked) }),
    error => error.code === 'LESSON_LOCKED' && error.status === 409,
  );
  assert.equal(f.state.quizzes.length, 0);
  await submitQuiz(f.prisma, { userId: 'u1', lessonId: previous, answers: passingAnswers(previous) });
  const opened = await submitQuiz(f.prisma, { userId: 'u1', lessonId: locked, answers: passingAnswers(locked) });
  assert.equal(opened.passed, true);
  assert.equal(f.state.quizzes.length, 2);
});

test('exercise submission completes the lesson only after the quiz and every exercise', async () => {
  const state = pythonState();
  const lesson = pythonLessons[3];
  for (const exercise of lesson.topic.exercises) {
    state.problems.set(exercise.id, {
      id: exercise.id,
      lessonId: lesson.id,
      lesson: { topic: { course: { id: 'python-course', isPublished: true } } },
      isPublished: true,
      isLessonExercise: true,
      language: 'python',
      functionName: '',
      rewardXp: 10,
      rewardCoins: 3,
      testCases: [{ argsJson: '""', expectedJson: '""' }],
    });
  }
  const completions = state.completions;
  const txFor = draft => ({
    submission: { create: async ({ data }) => { draft.submissions.push(data); return { ...data, id: 's' + draft.submissions.length }; } },
    problemCompletion: {
      create: async ({ data }) => {
        if (draft.completions.some(row => row.userId === data.userId && row.problemId === data.problemId)) throw unique();
        draft.completions.push(data);
      },
      count: async ({ where }) => draft.completions.filter(row => row.userId === where.userId
        && draft.problems.get(row.problemId)?.lessonId === where.problem.lessonId).length,
    },
    rewardLedger: { create: async ({ data }) => {
      if (draft.rewards.some(row => row.userId === data.userId && row.kind === data.kind && row.sourceId === data.sourceId)) throw unique();
      draft.rewards.push(data);
    } },
    user: { update: async ({ where, data }) => {
      draft.users[where.id].xp += data.xp.increment;
      draft.users[where.id].coins += data.coins.increment;
    } },
    problem: { count: async ({ where }) => [...draft.problems.values()].filter(p => p.lessonId === where.lessonId && p.isPublished && p.isLessonExercise).length },
    quizResult: { findUnique: async ({ where }) => draft.quizzes.find(row => row.userId === where.userId_lessonId.userId && row.lessonId === where.userId_lessonId.lessonId) ?? null },
    lessonProgress: { upsert: async ({ where, create, update }) => {
      const id = where.userId_lessonId;
      let row = draft.progress.find(item => item.userId === id.userId && item.lessonId === id.lessonId);
      if (!row) { row = { ...create }; draft.progress.push(row); } else Object.assign(row, update);
      return row;
    } },
  });
  const prisma = {
    problem: { findFirst: async ({ where }) => state.problems.get(where.id) ?? null },
    submission: { findFirst: async () => null },
    problemCompletion: { findUnique: async ({ where }) => completions.find(row => row.userId === where.userId_problemId.userId && row.problemId === where.userId_problemId.problemId) ?? null },
    quizResult: { findUnique: async ({ where }) => state.quizzes.find(row => row.userId === where.userId_lessonId.userId && row.lessonId === where.userId_lessonId.lessonId) ?? null },
    $transaction: async callback => {
      const result = await callback(txFor(state));
      return result;
    },
  };
  await assert.rejects(ensurePrerequisite(prisma, 'u1', state.lessons.get(lesson.id)), error => error.code === 'LESSON_LOCKED');
  state.quizzes.push({ userId: 'u1', lessonId: lesson.prerequisiteId, bestScore: 10, passedAt: new Date(), attempts: 1 });
  state.quizzes.push({ userId: 'u1', lessonId: lesson.id, bestScore: 10, passedAt: new Date(), attempts: 1 });
  await ensurePrerequisite(prisma, 'u1', state.lessons.get(lesson.id));

  const first = await submitProblem(prisma, { userId: 'u1', problemId: lesson.topic.exercises[0].id, sourceCode: 'one', judge: accepted });
  assert.equal(first.rewarded, true);
  assert.equal(first.earnedXp, 10);
  assert.equal(state.progress[0].completedAt, null);
  await submitProblem(prisma, { userId: 'u1', problemId: lesson.topic.exercises[1].id, sourceCode: 'two', judge: accepted });
  assert.equal(state.progress[0].completedAt, null);
  await submitProblem(prisma, { userId: 'u1', problemId: lesson.topic.exercises[2].id, sourceCode: 'three', judge: accepted });
  assert.ok(state.progress[0].completedAt, 'all three exercises plus the quiz complete the lesson');
  assert.equal(state.users.u1.xp, 30);
  assert.equal(state.users.u1.coins, 9);
  assert.equal(state.rewards.length, 3);
});

test('the challenge bank excludes lesson exercises while their ids stay available', async () => {
  let captured;
  const prisma = { problem: { findMany: async query => { captured = query; return []; } } };
  await getPublicProblemBank(prisma);
  assert.equal(captured.where.isLessonExercise, false);
  assert.equal(captured.where.isPublished, true);
});

test('public exercises keep one sample and never serialize the solution or hidden cases', () => {
  const lesson = pythonLessons.find(item => item.topic.exercises.some(exercise => exercise.cases.length > 1));
  const exercise = lesson.topic.exercises.find(item => item.cases.length > 1);
  const exposed = publicExercise(exercise, 'en', { rewardXp: 10, rewardCoins: 3 });
  assert.equal(exposed.examples.length, 1);
  assert.equal(exposed.examples[0].input, exercise.cases[0].input);
  assert.equal('solution' in exposed, false);
  assert.equal('cases' in exposed, false);
  assert.equal(localizedTitleIsString(exposed.title), true);
  assert.ok(pythonLessonById.get(lesson.id));
});

const localizedTitleIsString = value => typeof value === 'string' && value.length > 0;
