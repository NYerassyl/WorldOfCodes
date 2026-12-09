import { composeStatement } from './stdioFormat.js';
import {
  PYTHON_COURSE_ID,
  pythonCourse as pythonCourseJson,
  pythonModules,
  pythonLessons,
  exerciseRewards,
} from '../src/learning/pythonCourse.js';

// The Python course is seeded from the GPT 1 content files. Ids stay stable:
// module id = Topic id, topic id = Lesson id, exercise id = Problem id.
export async function seedPythonCourse(prisma) {
  await prisma.course.upsert({
    where: { id: PYTHON_COURSE_ID },
    create: {
      id: PYTHON_COURSE_ID,
      title: pythonCourseJson.title.en,
      language: 'python',
      description: pythonCourseJson.description.en,
      isPublished: true,
    },
    update: {
      title: pythonCourseJson.title.en,
      language: 'python',
      description: pythonCourseJson.description.en,
      isPublished: true,
    },
  });
  for (const [index, module] of pythonModules.entries()) {
    await prisma.topic.upsert({
      where: { id: module.id },
      create: { id: module.id, courseId: PYTHON_COURSE_ID, title: module.title.en, position: index + 1 },
      update: { courseId: PYTHON_COURSE_ID, title: module.title.en, position: index + 1 },
    });
  }
  for (const lesson of pythonLessons) {
    const data = {
      topicId: lesson.moduleId,
      title: lesson.title,
      position: lesson.position,
      theoryMd: lesson.theoryMd,
      prerequisiteId: lesson.prerequisiteId,
    };
    await prisma.lesson.upsert({
      where: { id: lesson.id },
      create: { id: lesson.id, ...data },
      update: data,
    });
    for (const exercise of lesson.topic.exercises) {
      const statement = composeStatement({
        legend: exercise.statement.legend.en,
        input: exercise.statement.input.en,
        output: exercise.statement.output.en,
        ...(exercise.statement.note?.en ? { note: exercise.statement.note.en } : {}),
      });
      const exerciseData = {
        lessonId: lesson.id,
        title: exercise.title.en,
        statement,
        language: 'python',
        topicSlug: lesson.id,
        practiceLevel: null,
        editorial: null,
        difficulty: 'EASY',
        functionName: '',
        starterCode: exercise.starter ?? '',
        rewardXp: exerciseRewards.xp,
        rewardCoins: exerciseRewards.coins,
        isPublished: true,
        isLessonExercise: true,
      };
      await prisma.problem.upsert({
        where: { id: exercise.id },
        create: { id: exercise.id, ...exerciseData },
        update: exerciseData,
      });
      for (const [index, testCase] of exercise.cases.entries()) {
        const caseData = {
          problemId: exercise.id,
          position: index + 1,
          argsJson: JSON.stringify(testCase.input),
          expectedJson: JSON.stringify(testCase.output),
          isSample: index === 0,
        };
        await prisma.testCase.upsert({
          where: { id: `${exercise.id}-t${index + 1}` },
          create: { id: `${exercise.id}-t${index + 1}`, ...caseData },
          update: caseData,
        });
      }
      await prisma.testCase.deleteMany({
        where: { problemId: exercise.id, position: { gt: exercise.cases.length } },
      });
    }
  }
  return { lessons: pythonLessons.length, exercises: pythonLessons.reduce((count, lesson) => count + lesson.topic.exercises.length, 0) };
}

// Rows are kept: learners already earned progress. Unpublishing the course and
// detaching its problems moves the old Python practice into Challenges without
// deleting anything.
export async function retireOldPythonLessons(prisma) {
  await prisma.course.updateMany({ where: { id: 'python-foundations' }, data: { isPublished: false } });
  const detached = await prisma.problem.findMany({
    where: { lesson: { topic: { courseId: 'python-foundations' } } },
    select: { id: true },
  });
  if (detached.length) {
    await prisma.problem.updateMany({
      where: { id: { in: detached.map(problem => problem.id) } },
      data: { lessonId: null, isLessonExercise: false },
    });
  }
  return detached.length;
}
