import { t } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { languageForFile } from "../lib/editor-keys";
import * as learningApi from "../lib/learning-api";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { TRACK_COLORS } from "../lib/world-tracks";
import "./learning.css";
import {
  PASS_MARK,
  correctFor,
  difficultyFor,
  firstUnfinished,
  getLanguage,
  getLesson,
  isLessonPassed,
  labKey,
  languages,
  lessonKey,
  trackProgress,
  type LabCheckResult,
  type Language,
  type Lesson,
} from "../lib/curriculum";
import { evaluateLab } from "../lib/labRunner";
import { buildRenderDocument } from "../lib/renderCheck";
import { useStore } from "../lib/store";
import { Heading, Notice, Icon, Editor } from "../components/UI";

function Missing({ title, body }: { title: string; body: string }) {
  return (
    <>
      <Heading title={title} description={body} />
      <a href="#learn" className="btn">{t("Back to lessons")}{" "}<Icon name="arrow" />
      </a>
    </>
  );
}

function LanguagePicker() {
  const { user } = useAuth();
  const { state } = useStore();
  const [courses, setCourses] = useState<learningApi.Course[]>();
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [catalogError, setCatalogError] = useState("");
  const [catalogVersion, setCatalogVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setCatalogError("");
    Promise.all([learningApi.courses(), user ? learningApi.progress() : Promise.resolve({lessons: [], completedProblems: []})])
      .then(([catalog, progress]) => { if (active) { setCourses(catalog.courses); setCompleted(new Set(progress.lessons.filter(item => item.state === "COMPLETED").map(item => item.lessonId))); } })
      .catch(() => { if (active) setCatalogError(t("The saved lesson catalog is unavailable. Try again.")); });
    return () => { active = false; };
  }, [user?.id, catalogVersion]);
  const serverLessons = (language: string) => courses?.filter(course => course.language === language).flatMap(course => course.topics).flatMap(topic => topic.lessons);
  const sqlLessons = serverLessons("sql");
  const cards = [
    ...languages.map((language) => {
      const isPython = language.id === "python";
      const savedLessons = isPython ? serverLessons("python") : undefined;
      const count = isPython ? savedLessons?.length : language.lessons.length;
      const done = isPython ? (savedLessons?.filter((lesson) => completed.has(lesson.id)).length ?? 0) : trackProgress(state.practice, language);
      const next = firstUnfinished(state.practice, language);
      return {
        id: language.id,
        badge: language.badge,
        name: language.name,
        tagline: t(language.tagline),
        count,
        done,
        synced: isPython,
        action: isPython ? t("Open Python foundations") : done ? t("Continue: {0}", t(next.title)) : t("Start with {0}", t(language.lessons[0].title)),
      };
    }),
    ...(sqlLessons && sqlLessons.length > 0
      ? [{
          id: "sql",
          badge: "SQL",
          name: "SQL",
          tagline: t("Explore joins, aggregation and window queries with real test data."),
          count: sqlLessons.length,
          done: sqlLessons.filter((lesson) => completed.has(lesson.id)).length,
          synced: true,
          action: t("Open SQL workshop"),
        }]
      : []),
  ];
  return (
    <>
      <Heading title={t("Choose your language.")} description={t("Python and SQL with saved progress, plus five tracks for local practice.")} />
      <div className="course-grid">
        {cards.map((card) => (
          <a className="course-card" data-lang={card.id} href={`#learn/${card.id}`} key={card.id} style={{ "--track": TRACK_COLORS[card.id] ?? "var(--tide)" } as CSSProperties}>
            <div className="course-card-top">
              <span className="course-card-badge">{card.badge}</span>
              <span className={`course-card-sync${card.synced ? " is-synced" : ""}`}>{card.synced ? t("Saved to account") : t("Saved in this browser")}</span>
            </div>
            <h2>{card.name}</h2>
            <p>{card.tagline}</p>
            <div className="course-card-progress">
              <span className="progress">
                <span style={{ width: `${card.count ? Math.min(100, (card.done / card.count) * 100) : 0}%` }} />
              </span>
              <small>
                <b>{card.done}</b> / {card.count ?? "…"} {t("lessons")}
              </small>
            </div>
            <div className="course-card-foot">
              <span>{card.action}</span>
              <Icon name="arrow" />
            </div>
          </a>
        ))}
      </div>
      {catalogError && <div className="result error" role="alert">{catalogError} <button className="btn secondary" onClick={() => setCatalogVersion(value => value + 1)}>{t("Retry lesson catalog")}</button></div>}
      <Notice>{t("Pick any language at any time. Quiz answers and code-lab drafts are saved in this browser. Only verified Python, SQL and typing exercises earn account XP and coins.")}</Notice>
    </>
  );
}

function LanguageTrack({ language }: { language: Language }) {
  const { state } = useStore();
  const done = trackProgress(state.practice, language);
  const next = firstUnfinished(state.practice, language);
  return (
    <div className="course-page" style={{ "--track": TRACK_COLORS[language.id] ?? "var(--tide)" } as CSSProperties}>
      <a className="back-link" href="#learn">
        <Icon name="back" /> {t("All courses")}
      </a>
      <header className="course-hero">
        <div>
          <span className="course-hero-badge">{language.badge}</span>
          <h1>{t("{0} lessons.", language.name)}</h1>
          <p>{t(language.description)}</p>
          <p className="course-hero-rules">{t("{0} lessons · 10 quiz tasks + 1 code lab each · {1} correct quiz tasks needed", language.lessons.length, PASS_MARK)}</p>
        </div>
        <div className="course-hero-progress">
          <span>
            <b>{done}</b> / {language.lessons.length} {t("lessons")}
          </span>
          <span className="progress">
            <span style={{ width: `${(done / language.lessons.length) * 100}%` }} />
          </span>
          <a className="btn" href={`#learn/${language.id}/${next.id}`}>
            {done ? t("Continue") : t("Start the course")} <Icon name="arrow" />
          </a>
        </div>
      </header>
      <ol className="lesson-path">
        {language.lessons.map((lesson, index) => {
          const correct = correctFor(state.practice, language.id, lesson);
          const passed = correct >= PASS_MARK;
          const locked = index > 0 && !isLessonPassed(state.practice, language.id, language.lessons[index - 1]);
          const isNext = !passed && !locked && next.id === lesson.id;
          const body = (
            <>
              <span className="lesson-path-step">{passed ? <Icon name="check" /> : locked ? <Icon name="lock" /> : String(index + 1).padStart(2, "0")}</span>
              <span className="lesson-path-copy">
                <strong>{t(lesson.title)}</strong>
                <small>
                  {locked
                    ? t("Pass the previous lesson to unlock")
                    : t("{0} of {1} quiz tasks correct", correct, lesson.tasks.length) + (passed ? t(" · Passed") : t(" · {0} more to pass", Math.max(0, PASS_MARK - correct)))}
                </small>
              </span>
              {!locked && <Icon name="chevron" />}
            </>
          );
          return (
            <li key={lesson.id} className={`${passed ? "is-done" : ""}${locked ? " is-locked" : ""}${isNext ? " is-next" : ""}`}>
              {locked ? <div className="lesson-path-item" aria-disabled="true">{body}</div> : <a href={`#learn/${language.id}/${lesson.id}`}>{body}</a>}
            </li>
          );
        })}
      </ol>
      <div className="course-extra">
        {["javascript", "java", "cpp"].includes(language.id) && (
          <a className="play-card" href={`#learn/${language.id}/server`}>
            <span className="play-icon"><Icon name="terminal" /></span>
            <span>
              <strong>{t("Judged {0} practice", language.name)}</strong>
              <small>{t("Server-checked problems that save account progress")}</small>
            </span>
            <Icon name="arrow" />
          </a>
        )}
        <a className="play-card" href="#algorithms">
          <span className="play-icon"><Icon name="code" /></span>
          <span>
            <strong>{t("Apply what you learned")}</strong>
            <small>{t("Open the challenge catalog")}</small>
          </span>
          <Icon name="arrow" />
        </a>
      </div>
      <Notice>{t("Each lesson has a lecture, ten quiz tasks and one code lab. Five correct quiz answers unlock the next lesson; the lab is extra practice you can finish at your own pace.")}</Notice>
    </div>
  );
}

function LessonView({
  language,
  lesson,
}: {
  language: Language;
  lesson: Lesson;
}) {
  const { state, completeTask, completeLab, draft, reward } = useStore();
  const key = lessonKey(language.id, lesson.id);
  const lab = lesson.lab;
  const labDone = lab
    ? state.labs.includes(labKey(language.id, lesson.id, lab.id))
    : false;
  const index = language.lessons.indexOf(lesson);
  const previous = index > 0 ? language.lessons[index - 1] : null;
  const correct = correctFor(state.practice, language.id, lesson);
  const passed = correct >= PASS_MARK;
  const stored = state.practice[key] ?? [];
  const [tab, setTab] = useState("theory");
  const [current, setCurrent] = useState(() => {
    const nextTask = lesson.tasks.findIndex(
      (_, taskIndex) => !stored.includes(taskIndex),
    );
    return nextTask === -1 ? 0 : nextTask;
  });
  const [selected, setSelected] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [labResults, setLabResults] = useState<LabCheckResult[]>([]);
  const [labStatus, setLabStatus] = useState<
    "idle" | "running" | "done" | "failed" | "unavailable"
  >("idle");
  const [labMessage, setLabMessage] = useState("");
  const [labAwarded, setLabAwarded] = useState(false);
  const [labOutput, setLabOutput] = useState<{
    stdout: string;
    stderr: string;
    compileError: string;
    verdict: string;
  } | null>(null);
  const labAbort = useRef<AbortController | null>(null);
  const task = lesson.tasks[current];
  const taskDone = stored.includes(current);
  const showResult = checked || taskDone;
  const nextLesson = language.lessons[index + 1];
  const labKeyValue = lab ? labKey(language.id, lesson.id, lab.id) : "";
  const labDraft = lab ? (state.drafts[labKeyValue] ?? lab.starter) : "";
  const labChecks = lab?.tests ?? lab?.renderChecks ?? [];
  const labIsRender = Boolean(lab?.renderChecks?.length);
  const labPreview = useMemo(
    () =>
      lab && labIsRender ? buildRenderDocument(language.id, lab, labDraft) : "",
    [lab, labIsRender, language.id, labDraft],
  );

  useEffect(() => {
    if (passed && !state.completed.includes(key)) reward(key, 40, 15);
  }, [passed, key, state.completed, reward]);

  useEffect(() => () => labAbort.current?.abort(), []);

  if (previous && !isLessonPassed(state.practice, language.id, previous)) {
    return (
      <Missing
        title={t("Lesson locked.")}
        body={t("Pass {0} with at least {1} correct tasks to open this lesson.", t(previous.title), PASS_MARK)}
      />
    );
  }

  function goToTask(taskIndex: number) {
    setCurrent(taskIndex);
    setSelected(null);
    setChecked(false);
  }

  function choose(optionIndex: number) {
    if (taskDone) return;
    setSelected(optionIndex);
    setChecked(false);
  }

  function check() {
    if (selected === null || taskDone) return;
    setChecked(true);
    if (selected === task.answer) completeTask(key, current);
  }

  function resetLabOutput() {
    labAbort.current?.abort();
    setLabResults([]);
    setLabOutput(null);
    setLabMessage("");
    setLabAwarded(false);
    setLabStatus("idle");
  }

  function editLab(value: string) {
    draft(labKeyValue, value);
    resetLabOutput();
  }

  async function checkLab() {
    if (!lab) return;
    labAbort.current?.abort();
    const controller = new AbortController();
    labAbort.current = controller;
    setLabStatus("running");
    setLabResults([]);
    setLabMessage("");
    setLabAwarded(false);
    setLabOutput(null);
    const evaluation = await evaluateLab(
      language.id,
      lab,
      labDraft,
      controller.signal,
    );
    if (controller.signal.aborted) return;
    if (evaluation.status === "unavailable") {
      setLabStatus("unavailable");
      setLabMessage(evaluation.message);
      return;
    }
    const accepted =
      evaluation.results.length > 0 &&
      evaluation.results.every((result) => result.pass);
    setLabResults(evaluation.results);
    setLabOutput({
      stdout: evaluation.stdout,
      stderr: evaluation.stderr,
      compileError: evaluation.compileError,
      verdict: evaluation.verdict,
    });
    setLabStatus(accepted ? "done" : "failed");
    if (accepted && !labDone) {
      setLabAwarded(true);
      completeLab(labKeyValue);
    }
  }

  return (
    <div className="lesson-page" style={{ "--track": TRACK_COLORS[language.id] ?? "var(--tide)" } as CSSProperties}>
      <a className="back-link" href={`#learn/${language.id}`}>
        <Icon name="back" /> {t("{0} lessons", language.name)}
      </a>
      <header className="lesson-header">
        <span className="course-hero-badge">{t("{0} / Lesson {1} of {2}", language.name, index + 1, language.lessons.length)}</span>
        <h1>{t(lesson.title)}</h1>
      </header>
      <div className="lesson-layout learn-lesson">
        <section className="panel">
          <div className="tabbar" role="tablist" aria-label={t("Lesson section")}>
            <button
              role="tab"
              aria-selected={tab === "theory"}
              className={tab === "theory" ? "selected" : ""}
              onClick={() => setTab("theory")}
            >{t("01 Theory")}</button>
            <button
              role="tab"
              aria-selected={tab === "practice"}
              className={tab === "practice" ? "selected" : ""}
              onClick={() => setTab("practice")}
            >{t("02 Quiz · {0}/10", correct)}</button>
            {lab && (<button
                role="tab"
                aria-selected={tab === "lab"}
                className={tab === "lab" ? "selected" : ""}
                onClick={() => setTab("lab")}
              >
                {t("03 Code lab")}{labDone ? " ✓" : ""}
              </button>)}
          </div>
          {tab === "theory" ? (<>
              <span className="eyebrow">{t("UNDERSTAND THE CONCEPT")}</span>
              <h2>{t(lesson.title)}</h2>
              <p className="theory-text">{t(lesson.summary)}</p>
              {lesson.objectives && (<ul className="lesson-objectives">
                  {lesson.objectives.map((objective) => (
                    <li key={objective}>{t(objective)}</li>
                  ))}
                </ul>)}
              <div className="theory-blocks">
                {lesson.theory.map((block) => (
                  <article className="theory-block" key={block.title}>
                    <h3>{t(block.title)}</h3>
                    <p>{t(block.body)}</p>
                    {block.code && <pre className="code">{block.code}</pre>}
                  </article>
                ))}
              </div>
              {lesson.terms && (<section className="term-list">
                  <h3>{t("Key terms")}</h3>
                  <dl>
                    {lesson.terms.map((term) => (
                      <div key={term.term}>
                        <dt>{t(term.term)}</dt>
                        <dd>{t(term.meaning)}</dd>
                      </div>
                    ))}
                  </dl>
                </section>)}
              {lesson.pitfall && (<div className="pitfall">
                  <strong>{t("Common mistake")}</strong>
                  <p>{t(lesson.pitfall)}</p>
                </div>)}
              <div className="inline-actions">
                <button className="btn" onClick={() => setTab("practice")}>{t("Start quiz")}{" "}<Icon name="arrow" />
                </button>
                {lab && (<button
                    className="btn secondary"
                    onClick={() => setTab("lab")}
                  >
                    {t("Open code lab")}
                  </button>)}
              </div>
            </>) : tab === "practice" ? (<>
              <div className="task-head">
                <span className="eyebrow">{t("TASK {0} / 10", String(current + 1).padStart(2, "0"))}</span>
                <span className="task-level">{t(difficultyFor(current))}</span>
              </div>
              <h2 className="task-question">{t(task.prompt)}</h2>
              {task.code && <pre className="code task-code">{task.code}</pre>}
              <div
                className="choices"
                role="radiogroup"
                aria-label={t("Answer options")}
              >
                {task.options.map((option, optionIndex) => {
                  const correctOption =
                    showResult && optionIndex === task.answer;
                  const wrongOption =
                    showResult &&
                    selected === optionIndex &&
                    optionIndex !== task.answer;
                  return (
                    <label
                      className={`choice${selected === optionIndex ? " picked" : ""}${correctOption ? " correct" : ""}${wrongOption ? " incorrect" : ""}`}
                      key={optionIndex}
                    >
                      <input
                        type="radio"
                        name={`task-${current}`}
                        checked={
                          taskDone
                            ? optionIndex === task.answer
                            : selected === optionIndex
                        }
                        onChange={() => choose(optionIndex)}
                        disabled={taskDone}
                      />
                      <span>{t(option)}</span>
                    </label>
                  );
                })}
              </div>
              <div className="inline-actions">
                <button
                  className="btn"
                  disabled={selected === null || taskDone}
                  onClick={check}
                >{t("Check answer")}</button>
                {taskDone && current < lesson.tasks.length - 1 && (<button
                    className="btn secondary"
                    onClick={() => goToTask(current + 1)}
                  >
                    {t("Next task")}{" "}<Icon name="arrow" />
                  </button>)}
                {taskDone && current === lesson.tasks.length - 1 && !passed && (<span className="muted">
                    {t("Open any task and answer more to reach")}{" "}{PASS_MARK} correct.
                  </span>)}
              </div>
              {showResult && (<div
                  role="status"
                  className={`result${taskDone ? "" : " error"}`}
                >
                  {taskDone ? t("Correct. {0}", t(task.explanation)) : t("Not quite. {0} Try again.", t(task.explanation))}
                </div>)}
              {passed && (<div className="lesson-pass">
                  <span className="tag">{t("Lesson passed ✓")}</span>
                  <p>{t("Local practice completed.")}{" "}{nextLesson ? t("The next lesson is now unlocked.") : t("You finished this language track.")}
                  </p>
                  {nextLesson ? (<a
                      className="btn"
                      href={`#learn/${language.id}/${nextLesson.id}`}
                    >
                      {t("Next lesson")}{" "}<Icon name="arrow" />
                    </a>) : (<a className="btn" href="#learn">
                      {t("Choose another language")}{" "}<Icon name="arrow" />
                    </a>)}
                </div>)}
              <div className="task-dots" aria-label={t("Task navigator")}>
                {lesson.tasks.map((_, taskIndex) => {
                  const done = stored.includes(taskIndex);
                  return (
                    <button
                      key={taskIndex}
                      className={`task-dot${done ? " correct" : ""}${taskIndex === current ? " current" : ""}`}
                      aria-label={t("Task {0}{1}", taskIndex + 1, done ? t(", correct") : "")}
                      aria-current={taskIndex === current ? "step" : undefined}
                      onClick={() => goToTask(taskIndex)}
                    >
                      {done ? "✓" : taskIndex + 1}
                    </button>
                  );
                })}
              </div>
            </>) : (lab && (<>
                <span className="eyebrow">{t("HANDS-ON PRACTICE")}</span>
                <h2>{t(lab.title)}</h2>
                <p className="theory-text">{t(lab.brief)}</p>
                <div className="lab-meta">
                  <span className="tag">{lab.file}</span>
                  <span className="tag">
                    {labChecks.length}{" "}
                    {labIsRender ? t("layout tests") : t("automated tests")}
                  </span>
                  {labDone && <span className="tag">{t("Lab complete ✓")}</span>}
                </div>
                <div className="lab-checks">
                  {labChecks.map((labCheck, checkIndex) => {
                    const result = labResults[checkIndex];
                    const mark =
                      labStatus === "running"
                        ? "…"
                        : result
                          ? result.pass
                            ? "✓"
                            : "×"
                          : String(checkIndex + 1).padStart(2, "0");
                    return (
                      <div
                        className={`lab-check${result ? (result.pass ? " pass" : " fail") : ""}`}
                        key={labCheck.label}
                      >
                        <span>{mark}</span>
                        <div>
                          {t(labCheck.label)}
                          {result?.detail && (<small className="lab-check-detail">
                              {t(result.detail)}
                            </small>)}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <span className="lab-editor-label">
                  {labIsRender ? t("Your HTML / CSS") : t("Your {0} code", language.name)}
                </span>
                <Editor title={lab.file} value={labDraft} onChange={editLab} smartEditing language={languageForFile(lab.file)} />
                {labIsRender && (<div className="lab-preview">
                    <span className="lab-editor-label">{t("Live preview")}</span>
                    <iframe
                      title={t("Lab preview")}
                      sandbox="allow-same-origin"
                      srcDoc={labPreview}
                    />
                  </div>)}
                <div className="inline-actions">
                  <button
                    className="btn"
                    onClick={checkLab}
                    disabled={labStatus === "running"}
                  >
                    {labStatus === "running" ? t("Running…") : labIsRender ? t("Run layout tests") : t("Run & check")}
                  </button>
                  <button
                    className="btn secondary"
                    onClick={() => {
                      draft(labKeyValue, lab.starter);
                      resetLabOutput();
                    }}
                  >{t("Reset to starter")}</button>
                </div>
                {labStatus === "unavailable" && (<div role="status" className="lab-result error">
                    <strong>{t("Execution is unavailable right now.")}</strong>{" "}
                    {labMessage}{" "}{t("Your code draft is saved, and no reward is granted until a real run passes.")}
                  </div>)}
                {labStatus === "running" && (<div role="status" className="lab-result">
                    {labIsRender ? t("Measuring the rendered page…") : t("Running your code in an isolated sandbox…")}
                  </div>)}
                {labStatus === "done" && (<div role="status" className="lab-result pass">
                    <strong>{t("Accepted — all {0} tests passed.", labChecks.length)}</strong>{" "}
                    {labAwarded ? t("Practice saved on this device.") : labDone ? t("This lab was already completed.") : ""}{" "}
                    {t(lab.explanation)}
                  </div>)}
                {labStatus === "failed" && (<div role="status" className="lab-result error">
                    <strong>{t("Not accepted yet.")}</strong>{" "}{t("Review the failing tests and the output below, fix your code and run again.")}
                  </div>)}
                {labStatus === "idle" && labDone && (<div role="status" className="lab-result pass">
                    {t("You already completed this lab.")}{" "}{t(lab.explanation)}
                  </div>)}
                {!labIsRender &&
                  labOutput &&
                  (labOutput.compileError ||
                    labOutput.stderr ||
                    labOutput.stdout ||
                    labOutput.verdict) && (<div className="lab-output">
                      <div className="lab-output-head">
                        <span>
                          {labStatus === "done" && labChecks.length > 1 ? t("Runner output · final test") : t("Runner output")}
                        </span>
                        <span>{t(labOutput.verdict)}</span>
                      </div>
                      {labOutput.compileError && (<pre className="compile">{labOutput.compileError}</pre>)}
                      {labOutput.stderr && (<pre className="stderr">{labOutput.stderr}</pre>)}
                      {labOutput.stdout && <pre>{labOutput.stdout}</pre>}
                      {!labOutput.compileError &&
                        !labOutput.stderr &&
                        !labOutput.stdout && (<pre className="muted">{t("No output was produced.")}</pre>)}
                    </div>)}
                <details className="lab-hint">
                  <summary>{t("Need a hint?")}</summary>
                  <p>{t(lab.hint)}</p>
                </details>
                <p className="muted">
                  {labIsRender ? t("Layout tests inspect a real sandboxed rendering of your page in this browser. Scripts are blocked.") : t("Your code and test input are sent to the public Judge0 CE sandbox at ce.judge0.com for real compilation and execution. Do not paste passwords, keys or private data.")}
                </p>
              </>))}
        </section>
        <aside className="panel lesson-aside lesson-side">
          <div className="section-head">
            <h2>{t("Quiz target")}</h2>
            <span className="tag">{language.name}</span>
          </div>
          <div className="practice-target">
            <strong>{correct} / 10</strong>
            <p>{t("correct tasks")}</p>
            <div className="progress">
              <span style={{ width: `${(correct / 10) * 100}%` }} />
            </div>
            <small>
              {passed ? t("Lesson passed") : t("{0} more correct to pass", Math.max(0, PASS_MARK - correct))}
            </small>
          </div>
          <div className="lesson-reward">
            <span>◈</span>
            <div>
              <strong>{t("Local quiz progress")}</strong>
              <p>
                {state.completed.includes(key) ? t("You have completed this local lesson.") : t("Complete {0} of 10 quiz tasks to complete this lesson.", PASS_MARK)}
              </p>
            </div>
          </div>
          {lab && (<div className="lesson-reward">
              <span>⌘</span>
              <div>
                <strong>{t("Local lab progress")}</strong>
                <p>
                  {labDone ? t("Code lab completed.") : t("Pass every lab test to complete this practice.")}
                </p>
              </div>
            </div>)}
          <Notice>{t("Quiz answers and progress are saved in this browser. Only verified Python and typing exercises earn account XP and coins. Code-lab runs are sent to an external sandbox; account sync is coming later.")}</Notice>
        </aside>
      </div>
    </div>
  );
}

export default function Learn({
  languageId,
  lessonId,
}: {
  languageId?: string;
  lessonId?: string;
}) {
  if (!languageId) return <LanguagePicker />;
  const language = getLanguage(languageId);
  if (!language) {
    return (
      <Missing
        title={t("Language not found.")}
        body={t("Choose one of the six available tracks to keep learning.")}
      />
    );
  }
  if (!lessonId) return <LanguageTrack language={language} />;
  const lesson = getLesson(language, lessonId);
  if (!lesson) {
    return (
      <Missing
        title={t("Lesson not found.")}
        body={t("Choose a lesson from the {0} track.", language.name)}
      />
    );
  }
  return <LessonView language={language} lesson={lesson} />;
}
