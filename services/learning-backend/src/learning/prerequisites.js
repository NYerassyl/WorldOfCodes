import { AppError } from '../lib/errors.js';
import { PYTHON_COURSE_ID } from './pythonCourse.js';

function pythonCourseLesson(lesson) {
  return lesson?.topic?.courseId === PYTHON_COURSE_ID || lesson?.topic?.course?.id === PYTHON_COURSE_ID;
}

export async function ensurePrerequisite(prisma, userId, lesson) {
  if (!lesson?.prerequisiteId) return;
  if (pythonCourseLesson(lesson)) {
    const quiz = await prisma.quizResult.findUnique({
      where: { userId_lessonId: { userId, lessonId: lesson.prerequisiteId } },
      select: { passedAt: true },
    });
    if (!quiz?.passedAt) throw new AppError(409, 'LESSON_LOCKED', 'Pass the previous topic quiz to unlock this lesson.');
    return;
  }
  const progress = await prisma.lessonProgress.findUnique({
    where: { userId_lessonId: { userId, lessonId: lesson.prerequisiteId } },
    select: { completedAt: true },
  });
  if (!progress?.completedAt) throw new AppError(409, 'PREREQUISITE_INCOMPLETE', 'Complete the prerequisite lesson before starting this practice.');
}
