import { useEffect, useId, useState, type CSSProperties } from "react";
import { t, uiLanguage } from "../lib/i18n";
import { useAuth, authErrorMessage } from "../lib/auth";
import * as api from "../lib/learning-api";
import { quizPassed } from "../lib/python-course.mjs";
import { TRACK_COLORS } from "../lib/world-tracks";
import { Editor, Icon, Notice } from "../components/UI";
import Markdown from "../components/PythonMarkdown";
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

const DRAFT = (id: string) => `worldofcodes-draft:${id}:python`;
function readDraft(id: string) {
  try {
    return localStorage.getItem(DRAFT(id));
  } catch {
    return null;
  }
}
function writeDraft(id: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(DRAFT(id));
    else localStorage.setItem(DRAFT(id), value);
  } catch {
    /* storage may be denied; the draft then lives for this visit only */
  }
}

const verdictName = (status: string) =>
  ({
    ACCEPTED: t("Accepted"),
    WRONG_ANSWER: t("Wrong answer"),
    RUNTIME_ERROR: t("Runtime error"),
    TIME_LIMIT: t("Time limit exceeded"),
    MEMORY_LIMIT: t("Memory limit exceeded"),
    OUTPUT_LIMIT: t("Output limit exceeded"),
    EXECUTED: t("Finished"),
  } as Record<string, string>)[status] ?? status.replaceAll("_", " ");

function Load({ error, retry }: { error: string; retry: () => void }) {
  return error ? (
    <div className="result error" role="alert">
      {error} <button className="btn secondary" onClick={retry}>{t("Retry")}</button>
    </div>
  ) : (
    <p role="status">{t("Loading your workspace…")}</p>
  );
}

function SignIn({ what }: { what: string }) {
  return (
    <Notice>
      <a href="#profile">{t("Sign in or create an account")}</a> {what}
    </Notice>
  );
}

function Quiz({
  lesson,
  locked,
  onPassed,
  onExercises,
}: {
  lesson: api.PythonLesson;
  locked: boolean;
  onPassed: () => void;
  onExercises: () => void;
}) {
  const { user } = useAuth();
  const questions = lesson.quiz.questions;
  const total = questions.length;
  const name = useId();
  const [answers, setAnswers] = useState<(number | null)[]>(() => questions.map(() => null));
  const [current, setCurrent] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<api.PythonQuizResult>();
  const question = questions[current];
  const answered = answers.filter((value) => value !== null).length;
  const complete = answered === total;

  if (locked) return <Notice>{t("Pass the previous topic to unlock the quiz and exercises.")}</Notice>;
  if (!user) return <SignIn what={t("to take the quiz and save your progress.")} />;

  function choose(index: number) {
    setAnswers((previous) => previous.map((value, at) => (at === current ? index : value)));
  }
  function restart() {
    setAnswers(questions.map(() => null));
    setCurrent(0);
    setResult(undefined);
    setError("");
  }
  async function submit() {
    if (!complete || busy) return;
    setBusy(true);
    setError("");
    try {
      const graded = await api.submitQuiz(lesson.id, answers as number[]);
      setResult(graded);
      if (graded.passed) onPassed();
    } catch (reason) {
      setError(authErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="python-quiz-result" role="status">
        <div className="python-score">
          <b>{result.score}</b> / {result.total} <span>{t("correct answers")}</span>
          <span className={`tag${result.passed ? " is-pass" : " is-fail"}`}>
            {result.passed ? t("Passed") : t("Not passed yet")}
          </span>
        </div>
        <p>{t("Pass mark: {0} correct answers.", result.passMark)}</p>
        <ol className="python-recap">
          {result.results.map((item, index) => (
            <li key={index} className={item.correct ? "is-correct" : "is-wrong"}>
              <span className="python-recap-mark" aria-hidden="true">{item.correct ? "✓" : "×"}</span>
              <div>
                <strong>
                  {t("Question {0}", index + 1)}{" "}
                  <span className="sr-only">{item.correct ? t("Correct") : t("Wrong answer")}</span>
                </strong>
                <div className="python-recap-question">
                  <Markdown text={questions[index]?.q ?? ""} compact />
                </div>
                <p>{item.why}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="python-reward">
          {result.rewarded
            ? t("+{0} XP · +{1} coins", result.earnedXp, result.earnedCoins)
            : result.passed
              ? t("No duplicate rewards for a repeated pass.")
              : t("Pass the quiz to earn the reward.")}
        </p>
        {result.lessonCompleted && <p className="tag">{t("Topic completed")}</p>}
        <div className="inline-actions">
          <button className="btn secondary" onClick={restart}>{t("Retry quiz")}</button>
          {result.passed && (
            <button type="button" className="btn" onClick={onExercises}>
              {t("Go to the exercises")} <Icon name="arrow" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="python-quiz">
      <div className="task-head">
        <span className="eyebrow">{t("Question {0} of {1}", current + 1, total)}</span>
        <span className="task-level">{t("{0} of {1} answered", answered, total)}</span>
      </div>
      <div className="python-question">
        <Markdown text={question.q} compact />
      </div>
      <div className="choices" role="radiogroup" aria-label={t("Answer options")}>
        {question.options.map((option, index) => (
          <label className={`choice${answers[current] === index ? " picked" : ""}`} key={index}>
            <input
              type="radio"
              name={name}
              value={index}
              checked={answers[current] === index}
              onChange={() => choose(index)}
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
      <div className="python-quiz-nav">
        <button
          type="button"
          className="btn secondary"
          disabled={current === 0}
          onClick={() => setCurrent((value) => Math.max(0, value - 1))}
        >
          {t("Previous")}
        </button>
        <div className="task-dots" aria-label={t("Question navigator")}>
          {questions.map((_, index) => (
            <button
              key={index}
              type="button"
              className={`task-dot${answers[index] !== null ? " correct" : ""}${index === current ? " current" : ""}`}
              aria-label={t("Question {0}{1}", index + 1, answers[index] !== null ? t(", answered") : "")}
              aria-current={index === current ? "step" : undefined}
              onClick={() => setCurrent(index)}
            >
              {index + 1}
            </button>
          ))}
        </div>
        {current < total - 1 ? (
          <button
            type="button"
            className="btn"
            onClick={() => setCurrent((value) => Math.min(total - 1, value + 1))}
          >
            {t("Next")} <Icon name="arrow" />
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={!complete || busy}
            onClick={() => void submit()}
          >
            {busy ? t("Submitting…") : t("Submit answers")}
          </button>
        )}
      </div>
      {current < total - 1 && (
        <div className="inline-actions">
          <button
            type="button"
            className="btn"
            disabled={!complete || busy}
            onClick={() => void submit()}
          >
            {busy ? t("Submitting…") : t("Submit answers")}
          </button>
          {!complete && <span className="muted">{t("Answer all {0} questions to submit.", total)}</span>}
        </div>
      )}
      {error && <div className="result error" role="alert">{error}</div>}
    </div>
  );
}

function Exercise({ exercise, accepted, onAccepted }: { exercise: api.Problem; accepted: boolean; onAccepted: () => void }) {
  const { user } = useAuth();
  const [code, setCode] = useState(() => readDraft(exercise.id) ?? exercise.starterCode ?? "");
  const [busy, setBusy] = useState<"" | "run" | "submit">("");
  const [error, setError] = useState("");
  const [verdict, setVerdict] = useState<api.Verdict>();
  const [run, setRun] = useState<api.RunResult>();
  const examples = exercise.examples ?? [];
  const [customInput, setCustomInput] = useState(examples[0]?.input ?? "");
  const sections = api.statementSections(exercise.statement ?? "");
  const sample = examples[0];

  function edit(value: string) {
    setCode(value);
    writeDraft(exercise.id, value || null);
  }
  async function runCustom() {
    if (!user || busy) return;
    setBusy("run");
    setError("");
    setRun(undefined);
    try {
      setRun(await api.runCode(exercise.id, code, "python", customInput));
    } catch (reason) {
      setError(authErrorMessage(reason));
    } finally {
      setBusy("");
    }
  }
  async function submit() {
    if (!user || busy || !code.trim()) return;
    setBusy("submit");
    setError("");
    setVerdict(undefined);
    try {
      const graded = await api.submit(exercise.id, code, "python");
      setVerdict(graded);
      if (graded.status === "ACCEPTED") onAccepted();
    } catch (reason) {
      setError(authErrorMessage(reason));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="python-exercise">
      <h2>{exercise.title} {accepted && <span className="tag">{t("Accepted")}</span>}</h2>
      {sections.legend && <Markdown text={sections.legend} compact />}
      {sections.input && (<>
        <h3 className="cf-section">{t("Input")}</h3>
        <Markdown text={sections.input} compact />
      </>)}
      {sections.output && (<>
        <h3 className="cf-section">{t("Output")}</h3>
        <Markdown text={sections.output} compact />
      </>)}
      {sections.note && (<>
        <h3 className="cf-section">{t("Note")}</h3>
        <Markdown text={sections.note} compact />
      </>)}
      {sample && (
        <>
          <h3 className="cf-section">{t("Example")}</h3>
          <div className="cf-sample">
            <div className="cf-io">
              <header><span>{t("Input")}</span></header>
              <pre>{sample.input ?? ""}</pre>
            </div>
            <div className="cf-io">
              <header><span>{t("Output")}</span></header>
              <pre>{sample.output ?? ""}</pre>
            </div>
          </div>
        </>
      )}
      {!user ? (
        <SignIn what={t("to run and submit exercises.")} />
      ) : (
        <>
          <Editor
            title="solution.py"
            value={code}
            onChange={edit}
            smartEditing
            language="python"
            placeholder={t("Write a full program: read standard input and print standard output.")}
            onSubmit={() => void submit()}
            toolbar={
              <span className="editor-tools">
                <button
                  type="button"
                  className="editor-tool"
                  onClick={() => edit(exercise.starterCode ?? "")}
                >
                  {t("Reset to starter")}
                </button>
              </span>
            }
          />
          <div className="python-run-input">
            <label>
              <span>{t("Custom input")}</span>
              <textarea
                value={customInput}
                onChange={(event) => setCustomInput(event.target.value)}
                rows={4}
                spellCheck={false}
              />
            </label>
          </div>
          <div className="inline-actions">
            <button className="btn secondary" disabled={Boolean(busy) || !code.trim()} onClick={() => void runCustom()}>
              <Icon name="play" /> {busy === "run" ? t("Running…") : t("Run")}
            </button>
            <button className="btn" disabled={Boolean(busy) || !code.trim()} onClick={() => void submit()}>
              {busy === "submit" ? t("Running…") : t("Submit solution")}
            </button>
            <span className="muted">{t("First completion: +{0} XP · +{1} coins", exercise.rewardXp, exercise.rewardCoins)}</span>
          </div>
          {error && <div className="result error" role="alert">{error}</div>}
          {run && (
            <div className="run-output" aria-live="polite">
              <span className="run-output-head">
                {t("Output")}
                <small>
                  {run.compileError ? t("Compilation error") : verdictName(run.status)}
                  {run.timeMs !== null && ` · ${run.timeMs} ms`}
                </small>
              </span>
              {run.compileError ? (
                <pre className="run-pre is-error">{run.compileError}</pre>
              ) : (
                <pre className="run-pre">{run.stdout || t("(no output)")}</pre>
              )}
              {run.stderr && <pre className="run-pre is-error">{run.stderr}</pre>}
            </div>
          )}
          {verdict && (
            <div className={`verdict ${verdict.status === "ACCEPTED" ? "is-pass" : "is-fail"}`} role="status">
              <div className="verdict-top">
                <strong>{verdict.compileError ? t("Compilation error") : verdictName(verdict.status)}</strong>
                <span className="verdict-count">{verdict.passedCases}/{verdict.totalCases} {t("tests passed.")}</span>
              </div>
              {verdict.compileError && <pre className="run-pre is-error">{verdict.compileError}</pre>}
              <p>
                {verdict.rewarded
                  ? t("+{0} XP · +{1} coins", verdict.earnedXp, verdict.earnedCoins)
                  : verdict.status === "ACCEPTED"
                    ? t("Already completed. No duplicate rewards.")
                    : t("No rewards awarded. Revise your solution and try again.")}
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Exercises({
  lesson,
  locked,
  completedIds,
  onProgress,
}: {
  lesson: api.PythonLesson;
  locked: boolean;
  completedIds: Set<string>;
  onProgress: () => void;
}) {
  const [active, setActive] = useState(0);
  if (locked) return <Notice>{t("Pass the previous topic to unlock the quiz and exercises.")}</Notice>;
  if (!lesson.exercises.length) return <Notice>{t("This topic has no coding exercises. Pass the quiz to complete it.")}</Notice>;
  const exercise = lesson.exercises[Math.min(active, lesson.exercises.length - 1)];
  return (
    <div id="python-exercises">
      <div className="python-exercise-tabs" role="tablist" aria-label={t("Exercises")}>
        {lesson.exercises.map((item, index) => {
          const accepted = completedIds.has(item.id);
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={index === 0 ? "python-exercises-tab" : undefined}
              aria-selected={index === active}
              className={`python-exercise-tab${index === active ? " is-on" : ""}${accepted ? " is-done" : ""}`}
              onClick={() => setActive(index)}
            >
              <span className="python-exercise-mark">{accepted ? <Icon name="check" /> : index + 1}</span>
              <span>
                <strong>{t("Exercise {0}", index + 1)}</strong>
                <small>{accepted ? t("Accepted") : item.title}</small>
              </span>
            </button>
          );
        })}
      </div>
      <Exercise key={exercise.id} exercise={exercise} accepted={completedIds.has(exercise.id)} onAccepted={onProgress} />
    </div>
  );
}

export default function PythonTopic({
  course,
  topic,
  topics,
  completedIds,
  reloadProgress,
}: {
  course: api.Course;
  topic: Topic;
  topics: Topic[];
  completedIds: Set<string>;
  reloadProgress: () => void;
}) {
  const [lesson, setLesson] = useState<api.PythonLesson>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<"theory" | "quiz" | "exercises">("theory");
  const locked = !topic.unlocked;

  useEffect(() => {
    let active = true;
    setLesson(undefined);
    setError("");
    api.pythonLesson(topic.id, uiLanguage)
      .then((data) => {
        if (active) setLesson(data.lesson);
      })
      .catch((reason) => {
        if (active) setError(authErrorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [topic.id, version]);

  if (!lesson) {
    return (
      <div className="course-page python-course" style={{ "--track": TRACK_COLORS.python } as CSSProperties}>
        <a className="back-link" href="#learn/python"><Icon name="back" /> {t("All courses")}</a>
        <Load error={error} retry={() => setVersion((value) => value + 1)} />
      </div>
    );
  }

  const next = lesson.next;
  const totalExercises = lesson.exercises.length;
  const solvedExercises = lesson.exercises.filter((exercise) => completedIds.has(exercise.id)).length;
  const steps = [
    { id: "theory" as const, label: t("Theory"), done: true },
    { id: "quiz" as const, label: t("Quiz"), done: quizPassed(topic.progress), count: t("{0}/{1}", topic.progress?.quizBest ?? 0, lesson.quiz.questions.length) },
    {
      id: "exercises" as const,
      label: t("Exercises"),
      done: totalExercises > 0 ? solvedExercises >= totalExercises : quizPassed(topic.progress),
      count: totalExercises ? t("{0}/{1}", solvedExercises, totalExercises) : undefined,
    },
  ];
  return (
    <div className="course-page python-course python-topic-page" style={{ "--track": TRACK_COLORS.python } as CSSProperties}>
      <nav className="python-crumbs" aria-label={t("Breadcrumb")}>
        <a href="#learn">{t("All courses")}</a>
        <Icon name="chevron" />
        <a href="#learn/python">{course.title}</a>
        <Icon name="chevron" />
        <span>{lesson.module.title}</span>
      </nav>
      <header className="lesson-header python-topic-head">
        <span className="course-hero-badge">{t("Topic {0} of {1}", topic.index + 1, topics.length)}</span>
        <h1>{lesson.title}</h1>
      </header>
      {locked && (
        <Notice>
          {lesson.prev
            ? t("Pass the previous topic, {0}, to unlock the quiz and exercises. You can still read the theory.", lesson.prev.title)
            : t("Pass the previous topic to unlock the quiz and exercises. You can still read the theory.")}
        </Notice>
      )}
      <div className="tabbar python-steps" role="tablist" aria-label={t("Topic sections")}>
        {steps.map((step) => (
          <button
            key={step.id}
            type="button"
            role="tab"
            aria-selected={tab === step.id}
            className={tab === step.id ? "selected" : ""}
            onClick={() => setTab(step.id)}
          >
            {step.label} {step.done ? <Icon name="check" /> : step.count ? <small>{step.count}</small> : null}
          </button>
        ))}
      </div>
      {tab === "theory" && (
        <section className="panel python-panel" aria-label={t("Theory")}>
          <Markdown text={lesson.theoryMd} />
        </section>
      )}
      {tab === "quiz" && (
        <section className="panel python-panel" aria-label={t("Quiz")}>
          <Quiz
            lesson={lesson}
            locked={locked}
            onPassed={reloadProgress}
            onExercises={() => setTab("exercises")}
          />
        </section>
      )}
      {tab === "exercises" && (
        <section className="panel python-panel" aria-label={t("Exercises")}>
          <Exercises lesson={lesson} locked={locked} completedIds={completedIds} onProgress={reloadProgress} />
        </section>
      )}
      {topic.completed && (
        <div className="python-topic-done">
          <span className="tag">{t("Topic completed")}</span>
          {next ? (
            <a className="btn" href={`#learn/python/${next.id}`}>{t("Next topic")} <Icon name="arrow" /></a>
          ) : (
            <a className="btn" href="#learn/python">{t("Back to the course")} <Icon name="arrow" /></a>
          )}
        </div>
      )}
      <nav className="python-topic-nav" aria-label={t("Topics")}>
        {lesson.prev ? (
          <a className="btn secondary" href={`#learn/python/${lesson.prev.id}`}>
            <Icon name="back" /> {lesson.prev.title}
          </a>
        ) : <span />}
        {lesson.next && (
          <a className="btn secondary" href={`#learn/python/${lesson.next.id}`}>
            {lesson.next.title} <Icon name="arrow" />
          </a>
        )}
      </nav>
    </div>
  );
}
