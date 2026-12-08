import { t } from "../lib/i18n";
import { useEffect, useState, type ReactNode } from "react";
import { Heading, Editor, Notice } from "../components/UI";
import { useAuth, authErrorMessage } from "../lib/auth";
import * as api from "../lib/learning-api";
import "./server-practice.css";
import { LessonExample } from "../components/LessonExample";
import { ProblemComments } from "../components/ProblemComments";
function useResource<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setData(undefined);
    setError("");
    load()
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(authErrorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [key, version]);
  return { data, error, reload: () => setVersion((v) => v + 1) };
}
function Load({ error, retry }: { error: string; retry: () => void }) {
  return error ? (
    <div className="result error" role="alert">
      {error}{" "}
      <button className="btn secondary" onClick={retry}>{t("Retry")}</button>
    </div>
  ) : (
    <p role="status">{t("Loading your workspace…")}</p>
  );
}
function Gate() {
  return (
    <Notice>
      <a href="#profile">{t("Sign in or create an account")}</a>{" "}{t("to submit work and save your progress.")}</Notice>
  );
}
function Theory({ text }: { text: string }) {
  return (
    <article className="server-theory">
      {text.split(/(```[\s\S]*?```)/g).map((part, i) =>
        part.startsWith("```") ? (
          <pre key={i}>
            <code>{part.replace(/^```[^\n]*\n/, "").replace(/```$/, "")}</code>
          </pre>
        ) : (
          part
            .split("\n\n")
            .map((p, j) =>
              p.trim().startsWith("# ") ? (
                <h2 key={`${i}-${j}`}>{p.trim().slice(2)}</h2>
               ) : p.trim().startsWith("## ") ? (<h3 key={`${i}-${j}`}>{p.trim().slice(3)}</h3>) : (
                <p key={`${i}-${j}`}>{p}</p>
              ),
            )
        ),
      )}
    </article>
  );
}
function Card({
  href,
  title,
  detail,
  children,
}: {
  href: string;
  title: string;
  detail: string;
  children?: ReactNode;
}) {
  return (
    <a className="server-card panel" href={href}>
      <span className="tag">{detail}</span>
      <h2>{title}</h2>
      {children}
      <span className="text-link">{t("Open workspace →")}</span>
    </a>
  );
}
export function ServerLearning({ lessonId, languageId = "python" }: { lessonId?: string; languageId?: string }) {
  const { user } = useAuth();
  const resource = useResource(() => api.courses(), "courses");
  const state = useResource(
    () =>
      user
        ? api.progress()
        : Promise.resolve({ lessons: [], completedProblems: [] }),
    user?.id ?? "guest",
  );
  if (lessonId && lessonId !== "server") return <LessonWorkspace id={lessonId} />;
  const name = ({ python: "Python", sql: "SQL", javascript: "JavaScript", java: "Java", cpp: "C++" } as Record<string, string>)[languageId] ?? languageId;
  return (
    <>
      <Heading
        title={languageId === "sql" ? t("Practice relational thinking.") : t("Build your {0} foundations.", name)}
        description={t("Read the theory, experiment with runnable examples, then solve the practice problems to save your progress.")}
      />
      {!user && <Gate />}
      {!resource.data ? (<Load error={resource.error} retry={resource.reload} />) : (<div className="server-card-grid">
          {resource.data.courses
            .filter((c) => c.language === languageId)
            .flatMap((c) => c.topics)
            .flatMap((topicItem) =>
              topicItem.lessons.map((l) => (
                <Card
                  key={l.id}
                  href={`#learn/${languageId}/${l.id}`}
                  title={t(topicItem.title)}
                  detail={
                    state.data?.lessons.find((p) => p.lessonId === l.id)
                      ?.state === "COMPLETED" ? t("Completed") : t("{0} · Theory + practice", name)
                  }
                />
              )),
            )}
        </div>)}
      {state.error && <Load error={state.error} retry={state.reload} />}
    </>
  );
}
function LessonWorkspace({ id }: { id: string }) {
  const { user } = useAuth();
  const resource = useResource(() => api.lesson(id), id);
  const [selected, setSelected] = useState("");
  const [version, setVersion] = useState(0);
  const state = useResource(async () => {
    if (!user) return { lessons: [], completedProblems: [] };
    await api.startLesson(id);
    return api.progress();
  }, `${id}-${user?.id}-${version}`);
  const lesson = resource.data?.lesson;
  if (!lesson) return <Load error={resource.error} retry={resource.reload} />;
  const complete = state.data?.lessons.some(
    (l) => l.lessonId === id && l.state === "COMPLETED",
  );
  const chosen = selected || lesson.problems[0]?.id;
  return (
    <>
      <a className="text-link" href={`#learn/${lesson.topic?.course.language ?? "python"}`}>{t("← Lesson catalog")}</a>
      <Heading
        title={t(lesson.title)}
        description={
          complete ? t("Lesson completed. Keep practicing whenever you like.") : t("Read the theory, then pass every problem. Rewards are verified by the server.")
        }
      />
      <section className="panel">
        <Theory text={t(lesson.theoryMd)} />
      </section>
      {lesson.prerequisite && <Notice>{t("Prerequisite:")}{" "}<a href={`#learn/python/${lesson.prerequisite.id}`}>{t(lesson.prerequisite.title)}</a></Notice>}
      {lesson.example && <LessonExample key={id} lessonId={id} example={lesson.example} />}
      <div
        className="server-problem-tabs"
        role="group"
        aria-label={t("Lesson practice")}
      >
        {lesson.problems.map((p) => (
          <button
            className={`btn ${chosen === p.id ? "" : "secondary"}`}
            aria-pressed={chosen === p.id}
            key={p.id}
            onClick={() => setSelected(p.id)}
          >
            {state.data?.completedProblems.some((c) => c.problemId === p.id) ? "✓ " : ""}
            {t(p.title)}
          </button>
        ))}
      </div>
      {state.error && <Load error={state.error} retry={state.reload} />}{" "}
      {chosen && (<ProblemWorkspace
          key={chosen}
          id={chosen}
          onAccepted={() => setVersion((v) => v + 1)}
        />)}
    </>
  );
}
export function ServerProblems({ id }: { id?: string }) {
  const resource = useResource(() => api.problems(), "problems");
  const [difficulty, setDifficulty] = useState("");
  const [topic, setTopic] = useState("");
  if (id)
    return (
      <>
        <a className="text-link" href="#algorithms">{t("← All challenges")}</a>
        <ProblemWorkspace key={id} id={id} />
      </>
    );
  const problems = resource.data?.problems ?? [];
  return (
    <>
      <Heading
        title={t("Train your problem-solving.")}
        description={t("Python challenges with real test cases. Submit the complete function, including its definition.")}
      />
      <div className="server-filters">
        <label>{t("Difficulty")}<select
            aria-label={t("Difficulty")}
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
          >
            <option value="">{t("All difficulties")}</option>
            {api.PRACTICE_LEVELS.map((label, index) => (
              <option key={label} value={String(index + 1)}>{label}</option>
            ))}
          </select>
        </label>
        <label>{t("Topic")}<select aria-label={t("Topic")} value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="">{t("All topics")}</option>
            {[...new Set(problems.map((p) => p.topicSlug))].map((topicName) => (
              <option key={topicName}>{topicName}</option>
            ))}
          </select>
        </label>
      </div>
      {!resource.data ? (<Load error={resource.error} retry={resource.reload} />) : (<div className="server-card-grid">
          {problems
            .filter(
              (p) =>
                (!difficulty || api.practiceLevel(p) === Number(difficulty)) &&
                (!topic || p.topicSlug === topic),
            )
            .map((p) => (
              <Card
                key={p.id}
                href={`#algorithms/${p.id}`}
                title={t(p.title)}
                detail={`${api.PRACTICE_LEVELS[api.practiceLevel(p)-1]} · ${p.language.toUpperCase()} · ${p.topicSlug}`}
              >
                <p className="server-statement">{t(p.statement)}</p>
                <p>{t("{0} XP · {1} coins on first completion", p.rewardXp, p.rewardCoins)}</p>
              </Card>
            ))}
        </div>)}
      {resource.data &&
        !problems.some(
          (p) =>
            (!difficulty || api.practiceLevel(p) === Number(difficulty)) &&
            (!topic || p.topicSlug === topic),
        ) && <Notice>{t("No challenges match these filters yet.")}</Notice>}
    </>
  );
}
function ProblemWorkspace({
  id,
  onAccepted,
}: {
  id: string;
  onAccepted?: () => void;
}) {
  const { user, retry } = useAuth();
  const resource = useResource(() => api.problem(id), id);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<api.Verdict>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (resource.data) setCode(resource.data.problem.starterCode);
  }, [resource.data]);
  useEffect(() => {
    setResult(undefined);
    setError("");
  }, [user?.id]);
  const p = resource.data?.problem;
  async function submit() {
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const verdict = await api.submit(id, code);
      setResult(verdict);
      await retry();
      if (verdict.status === "ACCEPTED") onAccepted?.();
    } catch (e) {
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (!p) return <Load error={resource.error} retry={resource.reload} />;
  return (
    <>
    <section className="server-workspace">
      <div className="panel">
        <span className="tag">{api.PRACTICE_LEVELS[api.practiceLevel(p)-1]} · {p.language.toUpperCase()}</span>
        <h2>{t(p.title)}</h2>
        <p className="server-statement">{t(p.statement)}</p>
        <h3>{t("Example")}</h3>
        {p.examples.map((e, i) => (
          <pre key={i}>
            <code>{p.language === "sql" ? t("Sample data:\n{0}\nExpected rows: {1}", (e.args[0] as {setupSQL?:string})?.setupSQL ?? "", JSON.stringify(e.expected)) : p.language === "cpp" ? t("Input:\n{0}\nExpected output:\n{1}", String(e.args), String(e.expected)) : `${p.functionName}(${e.args.map((a) => JSON.stringify(a)).join(", ")})\nExpected: ${JSON.stringify(e.expected)}`}</code>
          </pre>
        ))}
        <Notice>
          {p.language === "sql" ? t("Write a SELECT or WITH query with the required column names and row order.") : p.language === "cpp" ? t("Write a complete program that reads input from stdin and prints the answer to stdout.") : t("Return the result from your function.")}{" "}{t("All sample and hidden tests must pass. First completion: {0} XP and {1} coins.", p.rewardXp, p.rewardCoins)}</Notice>
      </div>
      <div>
        <Editor title={`solution.${({ python: "py", sql: "sql", javascript: "js", java: "java", cpp: "cpp" } as Record<string, string>)[p.language] ?? "txt"}`} value={code} onChange={setCode} smartEditing language={p.language} />
        {!user ? (<Gate />) : (<button
            className="btn"
            disabled={busy || !code.trim()}
            onClick={() => void submit()}
          >
            {busy ? t("Running tests…") : ({ sql: t("Submit SQL query"), python: t("Submit Python solution"), javascript: t("Submit JavaScript solution"), java: t("Submit Java solution"), cpp: t("Submit C++ solution") } as Record<string, string>)[p.language] ?? t("Submit solution")}
          </button>)}
        {busy && (<p role="status">{t("Your code is running in an isolated environment.")}</p>)}
        {error && (<div className="result error" role="alert">
            {error}
          </div>)}
        {result && (<div
            className={`result ${result.status === "ACCEPTED" ? "" : "error"}`}
            role="status"
          >
            <strong>{result.status.replaceAll("_", " ")}</strong> ·{" "}
            {result.passedCases}/{result.totalCases}{" "}{t("tests passed.")}
            <br />
            {result.rewarded ? t("+{0} XP · +{1} coins", result.earnedXp, result.earnedCoins) : result.status === "ACCEPTED" ? t("Already completed. No duplicate rewards.") : t("No rewards awarded. Revise your solution and try again.")}
            {result.explanation && <details><summary>{t("Why this approach works")}</summary><p className="server-statement">{t(result.explanation)}</p></details>}
          </div>)}
      </div>
    </section>
    <ProblemComments key={`${id}:${user?.id ?? "guest"}`} problemId={id} />
    </>
  );
}
export function ServerCopy() {
  const { user, retry } = useAuth();
  const resource = useResource(() => api.copies(), "copies");
  const [selected, setSelected] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const detail = useResource(
    () => (selected ? api.copy(selected) : Promise.resolve(undefined)),
    selected,
  );
  const state = useResource(
    () => (user ? api.copyProgress() : Promise.resolve({ completed: [] })),
    `${user?.id}-${version}`,
  );
  useEffect(() => {
    setCode("");
    setMessage("");
    setError("");
  }, [selected, user?.id]);
  async function submit() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const v = await api.submitCopy(selected, code);
      setMessage(
        v.isExact ? v.rewarded ? t("Exact match! +{0} XP · +{1} coins", v.earnedXp, v.earnedCoins) : t("Exact match! Already rewarded.") : t("Not an exact match. Check indentation, spaces and the final newline."),
      );
      await retry();
      setVersion((v) => v + 1);
    } catch (e) {
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Heading
        title={t("Find your coding rhythm.")}
        description={t("Reproduce the reference exactly. Spaces, indentation and the final newline count.")}
      />
      {!resource.data ? (<Load error={resource.error} retry={resource.reload} />) : (<div className="server-problem-tabs">
          {resource.data.exercises.map((e) => (
            <button
              key={e.id}
              className={`btn ${selected === e.id ? "" : "secondary"}`}
              onClick={() => setSelected(e.id)}
            >
              {state.data?.completed.some((c) => c.exerciseId === e.id) ? "✓ " : ""}
              {t(e.title)}
            </button>
          ))}
        </div>)}
      {!selected ? (<Notice>{t("Choose an exercise to begin.")}</Notice>) : !detail.data ? (<Load error={detail.error} retry={detail.reload} />) : (<section className="server-workspace">
          <div className="panel">
            <h2>{t(detail.data.exercise.title)}</h2>
            <p>{t(detail.data.exercise.description)}</p>
            <pre aria-label={t("Reference code")}>
              <code>{detail.data.exercise.templateCode}</code>
            </pre>
          </div>
          <div>
            <Editor title="practice.py" value={code} onChange={setCode} smartEditing={false} />
            {user ? (<button
                className="btn"
                disabled={busy || !code}
                onClick={() => void submit()}
              >
                {busy ? t("Checking…") : t("Check exact match")}
              </button>) : (<Gate />)}
            {message && (<p className="result" role="status">
                {message}
              </p>)}
            {error && (<p className="result error" role="alert">
                {error}
              </p>)}
          </div>
        </section>)}
      {state.error && <Load error={state.error} retry={state.reload} />}
    </>
  );
}
