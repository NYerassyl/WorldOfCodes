// The Python course content is authored as JSON (docs/PYTHON_COURSE.md) and
// owned by GPT 1. Static imports keep the files in the Vercel bundle; database
// rows only store ids and the English fallback, while the API localizes text
// from these files by lesson/exercise id.
import course from '../../content/python/course.json' with { type: 'json' };
import module0 from '../../content/python/00-meet-python.json' with { type: 'json' };
import module1 from '../../content/python/02-variables-and-simple-data-types.json' with { type: 'json' };
import module2 from '../../content/python/03-introducing-lists.json' with { type: 'json' };
import module3 from '../../content/python/04-working-with-lists.json' with { type: 'json' };
import module4 from '../../content/python/05-if-statements.json' with { type: 'json' };
import module5 from '../../content/python/06-dictionaries.json' with { type: 'json' };
import module6 from '../../content/python/07-user-input-and-while-loops.json' with { type: 'json' };
import module7 from '../../content/python/08-functions.json' with { type: 'json' };
import module8 from '../../content/python/09-classes.json' with { type: 'json' };
import module9 from '../../content/python/10-files-and-exceptions.json' with { type: 'json' };

export const PYTHON_COURSE_ID = 'python-course';
export const pythonCourse = course;
export const quizPassMark = course.passMark;
export const quizSize = course.quizSize;
export const quizRewards = { xp: course.rewards.quizXp, coins: course.rewards.quizCoins };
export const exerciseRewards = { xp: course.rewards.exerciseXp, coins: course.rewards.exerciseCoins };

const imported = [module0, module1, module2, module3, module4, module5, module6, module7, module8, module9];
export const pythonModules = [...imported].sort((left, right) => left.order - right.order);
export const pythonTopics = pythonModules.flatMap(module => module.topics.map(topic => ({ module, topic })));

export const pythonLessons = pythonTopics.map(({ module, topic }, index) => ({
  id: topic.id,
  moduleId: module.id,
  topic,
  module,
  position: index + 1,
  prerequisiteId: index ? pythonTopics[index - 1].topic.id : null,
  title: topic.title.en,
  theoryMd: topic.theory.en,
}));
export const pythonLessonById = new Map(pythonLessons.map(lesson => [lesson.id, lesson]));

export function localized(value, lang = 'en') {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return typeof value[lang] === 'string' ? value[lang] : value.en;
  }
  return value;
}

export function localizedOptions(options, lang = 'en') {
  return Array.isArray(options?.[lang]) ? options[lang] : options.en;
}

export function composeExerciseStatement(statement, lang = 'en') {
  return [
    localized(statement.legend, lang),
    `## Input\n${localized(statement.input, lang)}`,
    `## Output\n${localized(statement.output, lang)}`,
    ...(statement.note ? [`## Note\n${localized(statement.note, lang)}`] : []),
  ].join('\n\n');
}

/** Public quiz questions; answers and explanations stay on the server. */
export function quizQuestions(lessonId, lang = 'en') {
  const lesson = pythonLessonById.get(lessonId);
  if (!lesson) return null;
  return {
    passMark: quizPassMark,
    questions: lesson.topic.quiz.map((item, index) => ({
      id: `${lessonId}-q${index + 1}`,
      q: localized(item.q, lang),
      options: [...localizedOptions(item.options, lang)],
    })),
  };
}

/** Server-only grading data: never serialize this shape. */
export function quizAnswers(lessonId) {
  return pythonLessonById.get(lessonId)?.topic.quiz.map(item => item.answer) ?? null;
}

export function quizExplanation(lessonId, index, lang = 'en') {
  return localized(pythonLessonById.get(lessonId)?.topic.quiz[index]?.why, lang);
}

export function exercisesForLesson(lessonId) {
  return pythonLessonById.get(lessonId)?.topic.exercises ?? [];
}

export function exerciseById(exerciseId) {
  for (const { topic } of pythonTopics) {
    const exercise = topic.exercises.find(item => item.id === exerciseId);
    if (exercise) return exercise;
  }
  return null;
}

/** Localized public exercise shape; hidden cases are only in the database. */
export function publicExercise(exercise, lang = 'en', problem) {
  return {
    id: exercise.id,
    title: localized(exercise.title, lang),
    statement: composeExerciseStatement(exercise.statement, lang),
    language: 'python',
    topicSlug: exercise.id.replace(/-\d+$/, ''),
    difficulty: 'EASY',
    practiceLevel: null,
    functionName: '',
    starterCode: exercise.starter ?? '',
    rewardXp: problem?.rewardXp ?? exerciseRewards.xp,
    rewardCoins: problem?.rewardCoins ?? exerciseRewards.coins,
    format: 'stdio',
    languages: ['python', 'javascript', 'java', 'cpp'],
    examples: exercise.cases.slice(0, 1).map(testCase => ({
      args: testCase.input,
      expected: testCase.output,
      input: testCase.input,
      output: testCase.output,
    })),
  };
}
