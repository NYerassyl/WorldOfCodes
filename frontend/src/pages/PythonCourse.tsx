import { useEffect, useState, type CSSProperties } from "react";
import { t, uiLanguage } from "../lib/i18n";
import { useAuth, authErrorMessage } from "../lib/auth";
import * as api from "../lib/learning-api";
import { buildTopics, courseStats, moduleStats, resumeTopic, topicById } from "../lib/python-course.mjs";
import { TRACK_COLORS } from "../lib/world-tracks";
import { Icon, Notice } from "../components/UI";
import PythonTopic from "./PythonTopic";
import "./learning.css";

type Topic = {
  id: string;
  title: string;
  moduleId: string;
  moduleTitle: string;
  index: number;
  progress?: api.LessonProgress;
  completed: boolean;
  unlocked: boolean;
};

function Load({ error, retry }: { error: string; retry: () => void }) {
  return error ? (
    <div className="result error" role="alert">
      {error} <button className="btn secondary" onClick={retry}>{t("Retry")}</button>
    </div>
  ) : (
    <p role="status">{t("Loading your workspace…")}</p>
  );
}

function topicMeta(topic: Topic) {
  if (topic.completed) return t("Completed");
  if (!topic.unlocked) return t("Pass the previous topic to unlock");
  const best = topic.progress?.quizBest ?? 0;
  const totalExercises = topic.progress?.exercisesTotal ?? 0;
  const doneExercises = topic.progress?.exercisesDone ?? 0;
  if (!totalExercises) return t("{0} of 10 quiz questions", best);
  return t("{0} of 10 quiz questions · {1} of {2} exercises", best, doneExercises, totalExercises);
}

function CourseOverview({
  course,
  topics,
  signedIn,
}: {
  course: api.Course;
  topics: Topic[];
  signedIn: boolean;
}) {
  const stats = courseStats(topics);
  const resume = resumeTopic(topics);
  return (
    <div className="course-page python-course" style={{ "--track": TRACK_COLORS.python } as CSSProperties}>
      <a className="back-link" href="#learn"><Icon name="back" /> {t("All courses")}</a>
      <header className="course-hero">
        <div>
          <span className="course-hero-badge">PY</span>
          <h1>{course.title}</h1>
          <p>{course.description ?? t("Learn Python step by step: simple explanations, a quiz and three small programs in every topic.")}</p>
          <p className="course-hero-rules">
            {t("{0} modules · {1} topics · {2} correct quiz answers open the next topic", course.topics.length, stats.total, 7)}
          </p>
        </div>
        <div className="course-hero-progress">
          <span>
            <b>{stats.done}</b> / {stats.total} {t("topics")}
          </span>
          <span className="progress">
            <span style={{ width: `${stats.total ? (stats.done / stats.total) * 100 : 0}%` }} />
          </span>
          {resume && (
            <a className="btn" href={`#learn/python/${resume.id}`}>
              {stats.done ? t("Continue") : t("Start the course")} <Icon name="arrow" />
            </a>
          )}
        </div>
      </header>
      {!signedIn && (
        <Notice>
          <a href="#profile">{t("Sign in or create an account")}</a>{" "}
          {t("to save quiz results and exercise rewards. Theory is open to everyone.")}
        </Notice>
      )}
      {course.topics.map((module) => {
        const moduleTopics = topics.filter((topic) => topic.moduleId === module.id);
        const moduleProgress = moduleStats(topics, module.id);
        return (
          <section className="python-module" key={module.id} aria-labelledby={`module-${module.id}`}>
            <header className="python-module-head">
              <div>
                <h2 id={`module-${module.id}`}>{module.title}</h2>
                {(module.moduleSummary ?? module.summary) && <p>{module.moduleSummary ?? module.summary}</p>}
              </div>
              <span className="tag">{t("{0} / {1} topics", moduleProgress.done, moduleProgress.total)}</span>
            </header>
            <ol className="lesson-path">
              {moduleTopics.map((topic) => {
                const isNext = resume?.id === topic.id;
                const body = (
                  <>
                    <span className="lesson-path-step">
                      {topic.completed ? <Icon name="check" /> : topic.unlocked ? String(topic.index + 1).padStart(2, "0") : <Icon name="lock" />}
                    </span>
                    <span className="lesson-path-copy">
                      <strong>{topic.title}</strong>
                      <small>{topicMeta(topic)}</small>
                    </span>
                    {topic.unlocked && <Icon name="chevron" />}
                  </>
                );
                return (
                  <li
                    key={topic.id}
                    className={`${topic.completed ? "is-done" : ""}${topic.unlocked ? "" : " is-locked"}${isNext ? " is-next" : ""}`}
                  >
                    {topic.unlocked ? (
                      <a href={`#learn/python/${topic.id}`}>{body}</a>
                    ) : (
                      <div className="lesson-path-item" aria-disabled="true">{body}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

export default function PythonCourse({ topicId }: { topicId?: string }) {
  const { user } = useAuth();
  const [course, setCourse] = useState<api.Course>();
  const [progress, setProgress] = useState<api.Progress>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setError("");
    Promise.all([
      api.courses(uiLanguage),
      user ? api.progress() : Promise.resolve(undefined),
    ])
      .then(([catalog, snapshot]) => {
        if (!active) return;
        const found = catalog.courses.find((item) => item.language === "python");
        if (!found) throw new Error(t("The Python course is not published yet."));
        setCourse(found);
        setProgress(snapshot);
      })
      .catch((reason) => {
        if (active) setError(authErrorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [user?.id, version]);

  // The retired local Python lessons keep working links: send them to the course.
  useEffect(() => {
    if (topicId && (topicId.startsWith("py-") || topicId === "server")) {
      location.replace("#learn/python");
    }
  }, [topicId]);
  if (topicId && (topicId.startsWith("py-") || topicId === "server")) return null;

  if (!course) {
    return (
      <div className="course-page python-course" style={{ "--track": TRACK_COLORS.python } as CSSProperties}>
        <a className="back-link" href="#learn"><Icon name="back" /> {t("All courses")}</a>
        <Load error={error} retry={() => setVersion((value) => value + 1)} />
      </div>
    );
  }

  let topics: Topic[] = buildTopics(course, progress) as Topic[];
  // Signed-out visitors may read every theory text; the quiz and exercises
  // stay behind the sign-in gate inside the topic page.
  if (!user) topics = topics.map((topic) => ({ ...topic, unlocked: true }));

  if (topicId) {
    const topic = topicById(topics, topicId) as Topic | null;
    if (!topic) {
      return (
        <div className="course-page python-course" style={{ "--track": TRACK_COLORS.python } as CSSProperties}>
          <a className="back-link" href="#learn/python"><Icon name="back" /> {t("All courses")}</a>
          <h1>{t("Topic not found.")}</h1>
          <p>{t("Choose another topic from the Python course.")}</p>
        </div>
      );
    }
    return (
      <PythonTopic
        key={topic.id}
        course={course}
        topic={topic}
        topics={topics}
        completedIds={new Set((progress?.completedProblems ?? []).map((item) => item.problemId))}
        reloadProgress={() => setVersion((value) => value + 1)}
      />
    );
  }

  return <CourseOverview course={course} topics={topics} signedIn={Boolean(user)} />;
}
