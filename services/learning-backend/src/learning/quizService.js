import { AppError, isUniqueError, notFound } from '../lib/errors.js';
import { ensurePrerequisite } from './prerequisites.js';
import {
  PYTHON_COURSE_ID,
  pythonLessonById,
  quizExplanation,
  quizPassMark,
  quizRewards,
} from './pythonCourse.js';

/**
 * Grade a Python topic quiz on the server. Answers and explanations are only
 * returned after a pass; the first pass rewards once through the ledger kind
 * QUIZ, and a lesson completes when the quiz passed and every exercise is done.
 */
export async function submitQuiz(prisma, { userId, lessonId, answers, lang = 'en' }) {
  const source = pythonLessonById.get(lessonId);
  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    select: {
      id: true,
      prerequisiteId: true,
      topic: { select: { courseId: true, course: { select: { id: true, isPublished: true } } } },
    },
  });
  if (!source || !lesson || lesson.topic.courseId !== PYTHON_COURSE_ID || !lesson.topic.course?.isPublished) throw notFound();
  await ensurePrerequisite(prisma, userId, lesson);

  const quiz = source.topic.quiz;
  if (!Array.isArray(answers) || answers.length !== quiz.length
    || !answers.every(answer => Number.isInteger(answer) && answer >= 0 && answer < 4)) {
    throw new AppError(400, 'INVALID_INPUT', `answers must be ${quiz.length} integers from 0 to 3`);
  }

  const results = quiz.map((item, index) => ({ correct: answers[index] === item.answer }));
  const score = results.filter(result => result.correct).length;
  const passed = score >= quizPassMark;

  let outcome;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      outcome = await prisma.$transaction(async tx => {
        const previous = await tx.quizResult.findUnique({
          where: { userId_lessonId: { userId, lessonId } },
          select: { bestScore: true, passedAt: true },
        });
        const firstPass = passed && !previous?.passedAt;
        const now = new Date();
        await tx.quizResult.upsert({
          where: { userId_lessonId: { userId, lessonId } },
          create: { userId, lessonId, bestScore: score, passedAt: passed ? now : null, attempts: 1 },
          update: {
            bestScore: Math.max(previous?.bestScore ?? 0, score),
            attempts: { increment: 1 },
            ...(firstPass ? { passedAt: now } : {}),
          },
        });

        let rewarded = false;
        let earnedXp = 0;
        let earnedCoins = 0;
        if (firstPass) {
          await tx.rewardLedger.create({
            data: { userId, kind: 'QUIZ', sourceId: lessonId, xp: quizRewards.xp, coins: quizRewards.coins },
          });
          await tx.user.update({
            where: { id: userId },
            data: { xp: { increment: quizRewards.xp }, coins: { increment: quizRewards.coins } },
          });
          rewarded = true;
          earnedXp = quizRewards.xp;
          earnedCoins = quizRewards.coins;
        }

        const total = await tx.problem.count({ where: { lessonId, isPublished: true, isLessonExercise: true } });
        const done = await tx.problemCompletion.count({
          where: { userId, problem: { lessonId, isPublished: true, isLessonExercise: true } },
        });
        const completedAt = passed && done >= total ? now : undefined;
        const progress = await tx.lessonProgress.upsert({
          where: { userId_lessonId: { userId, lessonId } },
          create: { userId, lessonId, completedAt: completedAt ?? null },
          update: completedAt ? { completedAt } : {},
        });
        return { rewarded, earnedXp, earnedCoins, lessonCompleted: Boolean(progress.completedAt) };
      }, { isolationLevel: 'Serializable' });
      break;
    } catch (error) {
      if ((error?.code === 'P2034' || isUniqueError(error)) && attempt < 2) continue;
      throw error;
    }
  }

  return {
    score,
    total: quiz.length,
    passed,
    passMark: quizPassMark,
    results: results.map((result, index) => ({
      correct: result.correct,
      ...(passed ? { why: quizExplanation(lessonId, index, lang) } : {}),
    })),
    ...(passed ? { answers: quiz.map(item => item.answer) } : {}),
    ...outcome,
  };
}
