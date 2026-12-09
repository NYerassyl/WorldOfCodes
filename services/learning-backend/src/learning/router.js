import { Router } from 'express';
import { asyncRoute, notFound, AppError, ensureKeys, requireString, badRequest } from '../lib/errors.js';
import { ensurePrerequisite } from './prerequisites.js';
import { judgeLearning } from '../problems/learningJudge.js';
import { submitQuiz } from './quizService.js';
import {
  PYTHON_COURSE_ID,
  localized,
  localizedOptions,
  publicExercise,
  pythonCourse,
  pythonLessonById,
  pythonLessons,
  pythonModules,
  quizQuestions,
} from './pythonCourse.js';

const LANGUAGES = ['en', 'kk', 'ru'];
const languageOf = req => (LANGUAGES.includes(req.query.lang) ? req.query.lang : 'en');
const visibility = { topic: { select: { courseId: true, course: { select: { id: true, isPublished: true } } } } };
const published = lesson => lesson && lesson.topic.course.isPublished;

function pythonCourseSummary(course, lang) {
  if (course.id !== PYTHON_COURSE_ID) return course;
  return {
    id: course.id,
    title: localized(pythonCourse.title, lang),
    language: course.language,
    description: localized(pythonCourse.description, lang),
    topics: pythonModules.map((module, index) => ({
      id: module.id,
      title: localized(module.title, lang),
      position: index + 1,
      moduleSummary: localized(module.summary, lang),
      exerciseCount: module.topics.reduce((count, topic) => count + topic.exercises.length, 0),
      lessons: module.topics.map(topic => ({
        id: topic.id,
        title: localized(topic.title, lang),
        position: pythonLessonById.get(topic.id).position,
      })),
    })),
  };
}

function legacySummary(course) {
  return {
    ...course,
    topics: course.topics.map(topic => ({
      ...topic,
      moduleSummary: null,
      exerciseCount: 0,
      lessons: topic.lessons.map(lesson => ({ ...lesson, exerciseCount: 0 })),
    })),
  };
}

function neighbour(lessonId, offset, lang) {
  const index = pythonLessons.findIndex(lesson => lesson.id === lessonId);
  const other = index < 0 ? undefined : pythonLessons[index + offset];
  return other ? { id: other.id, title: localized(other.topic.title, lang) } : null;
}

function pythonLessonDetail(lesson, lang) {
  const source = pythonLessonById.get(lesson.id);
  const problems = new Map(lesson.problems.map(problem => [problem.id, problem]));
  return {
    id: lesson.id,
    title: localized(source.topic.title, lang),
    theoryMd: localized(source.topic.theory, lang),
    position: source.position,
    module: { id: source.moduleId, title: localized(source.module.title, lang) },
    course: { id: PYTHON_COURSE_ID, language: 'python' },
    prev: neighbour(lesson.id, -1, lang),
    next: neighbour(lesson.id, 1, lang),
    quiz: quizQuestions(lesson.id, lang),
    exercises: source.topic.exercises.map(exercise => publicExercise(exercise, lang, problems.get(exercise.id))),
    prerequisiteId: lesson.prerequisiteId,
    example: null,
    problems: lesson.problems,
  };
}

export function createLearningRouter(prisma, requireAuth, { runExample = judgeLearning } = {}) {
  const router = Router();
  router.get('/learning/courses', asyncRoute(async (req, res) => {
    const lang = languageOf(req);
    const courses = await prisma.course.findMany({ where: { isPublished: true }, select: {
      id: true, title: true, language: true, description: true,
      topics: { orderBy: { position: 'asc' }, select: {
        id: true, title: true, position: true,
        lessons: { orderBy: { position: 'asc' }, select: { id: true, title: true, position: true } },
      } },
    } });
    res.json({ courses: courses.map(course => (course.id === PYTHON_COURSE_ID ? pythonCourseSummary(course, lang) : legacySummary(course))) });
  }));
  router.get('/learning/lessons/:id', asyncRoute(async (req, res) => {
    const lang = languageOf(req);
    const lesson = await prisma.lesson.findUnique({ where: { id: req.params.id }, select: {
      id: true, title: true, position: true, theoryMd: true, exampleJson: true, prerequisiteId: true,
      prerequisite: { select: { id: true, title: true } },
      topic: { select: { id: true, title: true, courseId: true, course: { select: { id: true, language: true, isPublished: true } } } },
      problems: { where: { isPublished: true }, select: { id: true, title: true, statement: true, difficulty: true, practiceLevel: true,
        language: true, functionName: true, starterCode: true, rewardXp: true, rewardCoins: true } },
    } });
    if (!published(lesson)) throw notFound();
    const { exampleJson, ...safe } = lesson;
    if (lesson.topic.courseId === PYTHON_COURSE_ID && pythonLessonById.has(lesson.id)) {
      res.json({ lesson: pythonLessonDetail({ ...safe, exampleJson }, lang) });
      return;
    }
    res.json({ lesson: {
      ...safe,
      example: exampleJson ? JSON.parse(exampleJson) : null,
      module: { id: lesson.topic.id, title: lesson.topic.title },
      course: { id: lesson.topic.course.id, language: lesson.topic.course.language },
      prev: null,
      next: null,
      quiz: null,
      exercises: [],
    } });
  }));
  router.post('/learning/lessons/:id/start', requireAuth, asyncRoute(async (req, res) => {
    const lesson = await prisma.lesson.findUnique({ where: { id: req.params.id }, select: { id: true, prerequisiteId: true, ...visibility } });
    if (!published(lesson)) throw notFound();
    await ensurePrerequisite(prisma, req.auth.userId, lesson);
    const progress = await prisma.lessonProgress.upsert({ where: { userId_lessonId: { userId: req.auth.userId, lessonId: lesson.id } },
      create: { userId: req.auth.userId, lessonId: lesson.id }, update: {} });
    res.json({ lessonId: lesson.id, state: progress.completedAt ? 'COMPLETED' : 'IN_PROGRESS', startedAt: progress.startedAt, completedAt: progress.completedAt });
  }));
  router.post('/learning/lessons/:id/quiz', requireAuth, asyncRoute(async (req, res) => {
    ensureKeys(req.body, ['answers']);
    res.json(await submitQuiz(prisma, { userId: req.auth.userId, lessonId: req.params.id, answers: req.body.answers, lang: languageOf(req) }));
  }));
  router.post('/learning/lessons/:id/run-example', requireAuth, asyncRoute(async (req, res) => {
    ensureKeys(req.body, ['code', 'args']);
    const sourceCode = requireString(req.body.code, 'code', 20000);
    const lesson = await prisma.lesson.findUnique({ where: { id: req.params.id }, select: { id: true, exampleJson: true, prerequisiteId: true, ...visibility } });
    if (!published(lesson)) throw notFound();
    await ensurePrerequisite(prisma, req.auth.userId, lesson);
    if (!lesson.exampleJson) throw new AppError(404, 'EXAMPLE_NOT_FOUND', 'This lesson has no runnable example.');
    const example = JSON.parse(lesson.exampleJson);
    const args = req.body.args ?? example.args ?? [];
    if (!Array.isArray(args) || args.length > 10 || JSON.stringify(args).length > 8000) throw badRequest('Example arguments must be a JSON array of up to 8000 characters.');
    const result = await runExample({ kind: 'example', language: example.language, sourceCode, functionName: example.functionName || 'experiment', args, fixture: example.fixture });
    if (!['EXECUTED', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'OUTPUT_LIMIT'].includes(result?.status)) throw new AppError(503, 'JUDGE_UNAVAILABLE', 'The example worker did not return a valid result.');
    // Deliberately no Submission, Completion or RewardLedger writes here.
    res.json(result);
  }));
  router.get('/learning/progress', requireAuth, asyncRoute(async (req, res) => {
    const userId = req.auth.userId;
    const [progress, completions, quizzes, lessons] = await Promise.all([
      prisma.lessonProgress.findMany({ where: { userId }, select: { lessonId: true, startedAt: true, completedAt: true } }),
      prisma.problemCompletion.findMany({ where: { userId }, select: { problemId: true, completedAt: true } }),
      prisma.quizResult.findMany({ where: { userId }, select: { lessonId: true, bestScore: true, passedAt: true } }),
      prisma.lesson.findMany({ where: { progresses: { some: { userId } } }, select: {
        id: true, prerequisiteId: true, problems: { where: { isPublished: true }, select: { id: true } },
        topic: { select: { courseId: true } },
      } }),
    ]);
    const progressById = new Map(progress.map(row => [row.lessonId, row]));
    const quizById = new Map(quizzes.map(row => [row.lessonId, row]));
    const lessonById = new Map(lessons.map(row => [row.id, row]));
    const completedProblems = new Set(completions.map(row => row.problemId));
    res.json({
      lessons: progress.map(row => {
        const lesson = lessonById.get(row.lessonId);
        const quiz = quizById.get(row.lessonId);
        const python = lesson?.topic.courseId === PYTHON_COURSE_ID;
        const prerequisiteId = lesson?.prerequisiteId ?? null;
        const unlocked = !prerequisiteId
          || (python ? Boolean(quizById.get(prerequisiteId)?.passedAt) : Boolean(progressById.get(prerequisiteId)?.completedAt));
        const problemIds = lesson?.problems.map(problem => problem.id) ?? [];
        return {
          ...row,
          state: row.completedAt ? 'COMPLETED' : 'IN_PROGRESS',
          unlocked,
          quizBest: quiz?.bestScore ?? null,
          quizPassed: Boolean(quiz?.passedAt),
          exercisesDone: problemIds.filter(id => completedProblems.has(id)).length,
          exercisesTotal: problemIds.length,
        };
      }),
      completedProblems: completions,
    });
  }));
  return router;
}
