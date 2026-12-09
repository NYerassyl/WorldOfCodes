// Pure progress helpers for the Python course. The backend sends per-lesson
// unlocked/quizPassed/quizBest/exercisesDone/exercisesTotal; older progress
// rows only carry `state`, so both shapes are understood.

export function exercisesTotal(progress) {
  if (!progress) return 0;
  return Number.isFinite(progress.exercisesTotal) ? progress.exercisesTotal : 0;
}

export function exercisesDone(progress) {
  if (!progress) return 0;
  return Number.isFinite(progress.exercisesDone) ? progress.exercisesDone : 0;
}

export function quizPassed(progress) {
  if (!progress) return false;
  return typeof progress.quizPassed === "boolean" ? progress.quizPassed : progress.state === "COMPLETED";
}

export function isTopicCompleted(progress) {
  if (!progress) return false;
  if (typeof progress.quizPassed !== "boolean" && progress.state === undefined) return false;
  if (!quizPassed(progress)) return false;
  const total = exercisesTotal(progress);
  return total === 0 || exercisesDone(progress) >= total;
}

// `previousPassed` is undefined for the first topic; the backend's `unlocked`
// flag still wins when the server has spoken.
export function isTopicUnlocked(progress, previousPassed) {
  if (typeof progress?.unlocked === "boolean") return progress.unlocked;
  if (previousPassed === undefined) return true;
  return previousPassed === true;
}

function byId(progress) {
  const map = new Map();
  for (const item of progress?.lessons ?? []) map.set(item.lessonId, item);
  return map;
}

/** Flattens the course modules into ordered topics with their state. */
export function buildTopics(course, progress) {
  const status = byId(progress);
  const topics = [];
  for (const module of course?.topics ?? []) {
    for (const lesson of module.lessons ?? []) {
      topics.push({
        id: lesson.id,
        title: lesson.title,
        moduleId: module.id,
        moduleTitle: module.title,
        summary: module.moduleSummary ?? module.summary ?? "",
        index: topics.length,
        progress: status.get(lesson.id),
      });
    }
  }
  return topics.map((topic, index) => {
    const previous = index > 0 ? topics[index - 1] : null;
    return {
      ...topic,
      completed: isTopicCompleted(topic.progress),
      unlocked: isTopicUnlocked(topic.progress, previous ? quizPassed(previous.progress) : undefined),
    };
  });
}

export function moduleStats(topics, moduleId) {
  const own = topics.filter((topic) => topic.moduleId === moduleId);
  return { done: own.filter((topic) => topic.completed).length, total: own.length };
}

export function courseStats(topics) {
  return { done: topics.filter((topic) => topic.completed).length, total: topics.length };
}

/** First unlocked topic that is not completed; otherwise the first topic. */
export function resumeTopic(topics) {
  return topics.find((topic) => topic.unlocked && !topic.completed) ?? topics[0] ?? null;
}

export function topicById(topics, id) {
  return topics.find((topic) => topic.id === id) ?? null;
}
