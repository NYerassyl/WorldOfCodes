import { t } from "../lib/i18n";
import React, { useEffect, useState } from "react";
import { Heading, Editor, Notice, Icon } from "../components/UI";
import { Select } from "../components/Select";
import { TRACK_COLORS } from "../lib/world-tracks";
import { useAuth, authErrorMessage } from "../lib/auth";
import * as api from "../lib/learning-api";
import "./learning.css";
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
  const name = LANGUAGE_NAMES[languageId] ?? languageId;
  const topics = (resource.data?.courses ?? []).filter((c) => c.language === languageId).flatMap((c) => c.topics);
  const lessons = topics.flatMap((topicItem) => topicItem.lessons.map((l) => ({ ...l, topic: topicItem.title })));
  const doneIds = new Set((state.data?.lessons ?? []).filter((l) => l.state === "COMPLETED").map((l) => l.lessonId));
  const done = lessons.filter((l) => doneIds.has(l.id)).length;
  const next = lessons.find((l) => !doneIds.has(l.id));
  return (
    <div className="course-page" style={{ "--track": TRACK_COLORS[languageId] ?? "var(--tide)" } as React.CSSProperties}>
      <a className="back-link" href="#learn">
        <Icon name="back" /> {t("All courses")}
      </a>
      <header className="course-hero">
        <div>
          <span className="course-hero-badge">{name}</span>
          <h1>{languageId === "sql" ? t("Practice relational thinking.") : t("Build your {0} foundations.", name)}</h1>
          <p>{t("Read the theory, experiment with runnable examples, then solve the practice problems to save your progress.")}</p>
        </div>
        {lessons.length > 0 && (
          <div className="course-hero-progress">
            <span>
              <b>{done}</b> / {lessons.length} {t("lessons")}
            </span>
            <span className="progress">
              <span style={{ width: `${(done / lessons.length) * 100}%` }} />
            </span>
            {next && (
              <a className="btn" href={`#learn/${languageId}/${next.id}`}>
                {done ? t("Continue") : t("Start the course")} <Icon name="arrow" />
              </a>
            )}
          </div>
        )}
      </header>
      {!user && <Gate />}
      {!resource.data ? (
        <Load error={resource.error} retry={resource.reload} />
      ) : (
        <ol className="lesson-path">
          {lessons.map((l, index) => {
            const isDone = doneIds.has(l.id);
            const isNext = next?.id === l.id;
            return (
              <li key={l.id} className={`${isDone ? "is-done" : ""}${isNext ? " is-next" : ""}`}>
                <a href={`#learn/${languageId}/${l.id}`}>
                  <span className="lesson-path-step">{isDone ? <Icon name="check" /> : String(index + 1).padStart(2, "0")}</span>
                  <span className="lesson-path-copy">
                    <strong>{t(l.topic)}</strong>
                    <small>{isDone ? t("Completed") : isNext ? t("Up next · Theory + practice") : t("Theory + practice")}</small>
                  </span>
                  <Icon name="chevron" />
                </a>
              </li>
            );
          })}
        </ol>
      )}
      {state.error && <Load error={state.error} retry={state.reload} />}
    </div>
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
  const language = lesson.topic?.course.language ?? "python";
  const solvedIds = new Set((state.data?.completedProblems ?? []).map((c) => c.problemId));
  return (
    <div className="lesson-page" style={{ "--track": TRACK_COLORS[language] ?? "var(--tide)" } as React.CSSProperties}>
      <a className="back-link" href={`#learn/${language}`}>
        <Icon name="back" /> {t("Lesson catalog")}
      </a>
      <div className="lesson-layout">
        <div className="lesson-main">
          <header className="lesson-header">
            <span className="course-hero-badge">{LANGUAGE_NAMES[language] ?? language}</span>
            <h1>{t(lesson.title)}</h1>
            <p>{complete ? t("Lesson completed. Keep practicing whenever you like.") : t("Read the theory, then pass every problem. Rewards are verified by the server.")}</p>
          </header>
          {lesson.prerequisite && (
            <Notice>
              {t("Prerequisite:")} <a href={`#learn/${language}/${lesson.prerequisite.id}`}>{t(lesson.prerequisite.title)}</a>
            </Notice>
          )}
          <section className="panel lesson-article">
            <Theory text={t(lesson.theoryMd)} />
          </section>
          {lesson.example && <LessonExample key={id} lessonId={id} example={lesson.example} />}
        </div>
        <aside className="lesson-side">
          <div className="panel lesson-side-card">
            <span className="eyebrow">{t("Lesson practice")}</span>
            <p className="lesson-side-count">
              <b>{lesson.problems.filter((p) => solvedIds.has(p.id)).length}</b> / {lesson.problems.length} {t("solved")}
            </p>
            <ol className="practice-steps" role="group" aria-label={t("Lesson practice")}>
              {lesson.problems.map((p, index) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`${chosen === p.id ? "is-on" : ""}${solvedIds.has(p.id) ? " is-solved" : ""}`}
                    aria-pressed={chosen === p.id}
                    onClick={() => {
                      setSelected(p.id);
                      document.getElementById("lesson-practice")?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                  >
                    <span className="practice-step-mark">{solvedIds.has(p.id) ? <Icon name="check" /> : index + 1}</span>
                    {t(p.title)}
                  </button>
                </li>
              ))}
            </ol>
            {complete && <p className="lesson-side-done"><Icon name="check-circle" /> {t("Completed")}</p>}
          </div>
        </aside>
      </div>
      {state.error && <Load error={state.error} retry={state.reload} />}
      {chosen && (
        <section id="lesson-practice" className="lesson-practice" aria-label={t("Lesson practice")}>
          <ProblemWorkspace key={chosen} id={chosen} onAccepted={() => setVersion((v) => v + 1)} />
        </section>
      )}
    </div>
  );
}
const LANGUAGE_NAMES: Record<string, string> = { python: "Python", javascript: "JavaScript", java: "Java", cpp: "C++", sql: "SQL" };
const TOPIC_NAMES: Record<string, string> = {
  "cpp-basics": t("C++ basics"),
  "java-basics": t("Java basics"),
  "js-basics": t("JavaScript basics"),
  "sql-lab": t("SQL lab"),
  arrays: t("Arrays"),
  patterns: t("Patterns"),
  graphs: t("Graphs"),
  "dynamic-programming": t("Dynamic programming"),
  strings: t("Strings"),
  variables: t("Variables"),
  conditions: t("Conditions"),
  functions: t("Functions"),
  loops: t("Loops"),
  methods: t("Methods"),
  search: t("Search"),
  sorting: t("Sorting"),
  stack: t("Stack"),
};
const topicName = (slug: string) => TOPIC_NAMES[slug] ?? slug.replaceAll("-", " ");

/** Five-step difficulty meter: level 1 (easy) to 5 (hard). */
function LevelMeter({ level }: { level: number }) {
  const tone = level <= 2 ? "easy" : level === 3 ? "medium" : "hard";
  return (
    <span className={`level-meter tone-${tone}`} title={api.PRACTICE_LEVELS[level - 1]}>
      <span className="level-meter-bars" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((step) => (
          <i key={step} className={step <= level ? "on" : ""} />
        ))}
      </span>
      <span className="level-meter-label">{api.PRACTICE_LEVELS[level - 1]}</span>
    </span>
  );
}

const PROGRAM_LANGUAGES = ["python", "javascript", "java", "cpp"];
const FILE_NAME: Record<string, string> = { python: "solution.py", javascript: "solution.js", java: "Main.java", cpp: "solution.cpp", sql: "query.sql" };
/** Starting points for a whole program; inserted only into an empty editor. */
const TEMPLATES: Record<string, string> = {
  python: "def main():\n    n = int(input())\n    \n\n\nmain()\n",
  javascript: 'const lines = require("fs").readFileSync(0, "utf8").split("\\n");\nlet at = 0;\nconst next = () => lines[at++] ?? "";\n\n',
  java: "import java.util.*;\nimport java.io.*;\n\npublic class Main {\n    public static void main(String[] args) throws IOException {\n        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));\n        \n    }\n}\n",
  cpp: "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    \n    return 0;\n}\n",
};
const STORE = {
  lastLanguage: "worldofcodes-language",
  language: (id: string) => `worldofcodes-language:${id}`,
  draft: (id: string, language: string) => `worldofcodes-draft:${id}:${language}`,
};
function readStore(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage may be denied; drafts then live for this visit only */
  }
}
const sameOutput = (a: string, b: string) => {
  const clean = (text: string) => text.replace(/\r\n?/g, "\n").split("\n").map((row) => row.replace(/\s+$/, "")).join("\n").replace(/\n+$/, "");
  return clean(a) === clean(b);
};

/** Shows which languages a problem accepts: four dots for any language, or SQL. */
function LanguagesCell({ problem }: { problem: api.Problem }) {
  if (api.isStdio(problem))
    return (
      <span className="lang-any" title={PROGRAM_LANGUAGES.map((id) => LANGUAGE_NAMES[id]).join(" · ")}>
        <span className="lang-stack" aria-hidden="true">
          {PROGRAM_LANGUAGES.map((id) => (
            <i key={id} className="lang-dot" style={{ "--track": TRACK_COLORS[id] } as React.CSSProperties} />
          ))}
        </span>
        {t("Any language")}
      </span>
    );
  return (
    <span className="challenge-lang">
      <i className="lang-dot" style={{ "--track": TRACK_COLORS[problem.language] ?? "var(--tide)" } as React.CSSProperties} aria-hidden="true" />
      {LANGUAGE_NAMES[problem.language] ?? problem.language}
    </span>
  );
}

export function ServerProblems({ id }: { id?: string }) {
  const { user } = useAuth();
  const resource = useResource(() => api.problems(), "problems");
  const solvedState = useResource(
    () => (user ? api.progress() : Promise.resolve({ lessons: [], completedProblems: [] })),
    user?.id ?? "guest",
  );
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"" | "program" | "sql">("");
  const [difficulty, setDifficulty] = useState("");
  const [topic, setTopic] = useState("");
  const [status, setStatus] = useState<"" | "todo" | "solved">("");
  if (id)
    return (
      <>
        <a className="back-link" href="#algorithms">
          <Icon name="back" /> {t("All challenges")}
        </a>
        <ProblemWorkspace key={id} id={id} />
      </>
    );
  const problems = resource.data?.problems ?? [];
  const solved = new Set((solvedState.data?.completedProblems ?? []).map((c) => c.problemId));
  // The same task can live in several courses; the catalog lists it once.
  const groups: { lead: api.Problem; ids: string[] }[] = [];
  const byKey = new Map<string, { lead: api.Problem; ids: string[] }>();
  for (const problem of problems) {
    const key = `${problem.title}\n${problem.statement}`;
    const group = byKey.get(key);
    if (group) group.ids.push(problem.id);
    else {
      const fresh = { lead: problem, ids: [problem.id] };
      byKey.set(key, fresh);
      groups.push(fresh);
    }
  }
  const isSolved = (group: { ids: string[] }) => group.ids.some((problemId) => solved.has(problemId));
  const kindOf = (problem: api.Problem) => (problem.language === "sql" ? "sql" : "program");
  const needle = query.trim().toLocaleLowerCase();
  const topicsHere = [...new Set(groups.filter((group) => !kind || kindOf(group.lead) === kind).map((group) => group.lead.topicSlug))];
  const shown = groups.filter(({ lead, ids }) => {
    const legend = api.statementSections(lead.statement).legend;
    return (
      (!kind || kindOf(lead) === kind) &&
      (!difficulty || api.practiceLevel(lead) === Number(difficulty)) &&
      (!topic || lead.topicSlug === topic) &&
      (!status || (status === "solved") === isSolved({ ids })) &&
      (!needle || `${t(lead.title)} ${lead.title} ${t(legend)} ${legend} ${topicName(lead.topicSlug)}`.toLocaleLowerCase().includes(needle))
    );
  });
  const solvedCount = groups.filter(isSolved).length;
  const filtered = Boolean(query || kind || difficulty || topic || status);
  const clear = () => {
    setQuery("");
    setKind("");
    setDifficulty("");
    setTopic("");
    setStatus("");
  };
  const count = (value: "" | "program" | "sql") => groups.filter((group) => !value || kindOf(group.lead) === value).length;
  return (
    <div className="challenges">
      <Heading
        title={t("Train your problem-solving.")}
        description={t("Codeforces-style problems: read standard input, print standard output, and solve each one in Python, JavaScript, Java or C++.")}
      >
        {user && groups.length > 0 && (
          <div className="solved-meter" aria-label={t("{0} of {1} challenges solved", solvedCount, groups.length)}>
            <span className="solved-meter-value">
              <b>{solvedCount}</b> / {groups.length}
            </span>
            <span className="solved-meter-label">{t("solved")}</span>
            <span className="progress">
              <span style={{ width: `${(solvedCount / groups.length) * 100}%` }} />
            </span>
          </div>
        )}
      </Heading>
      <div className="challenge-toolbar">
        <label className="challenge-search">
          <Icon name="search" />
          <span className="sr-only">{t("Search challenges")}</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search by name, task or topic")} />
        </label>
        <div className="chip-row" role="group" aria-label={t("Problem type")}>
          {([
            ["", t("All")],
            ["program", t("Programs · any language")],
            ["sql", t("SQL queries")],
          ] as const).map(([value, label]) => (
            <button
              type="button"
              key={value || "all"}
              className={`chip${kind === value ? " is-on" : ""}`}
              aria-pressed={kind === value}
              style={value === "sql" ? ({ "--track": TRACK_COLORS.sql } as React.CSSProperties) : undefined}
              onClick={() => {
                setKind(value);
                setTopic("");
              }}
            >
              {value === "program" && (
                <span className="lang-stack" aria-hidden="true">
                  {PROGRAM_LANGUAGES.map((language) => (
                    <i key={language} className="lang-dot" style={{ "--track": TRACK_COLORS[language] } as React.CSSProperties} />
                  ))}
                </span>
              )}
              {value === "sql" && <i className="lang-dot" aria-hidden="true" />}
              {label} <small>{count(value)}</small>
            </button>
          ))}
        </div>
        <div className="challenge-selects">
          <Select
            label={t("Difficulty")}
            value={difficulty}
            onChange={setDifficulty}
            options={[{ value: "", label: t("All difficulties") }, ...api.PRACTICE_LEVELS.map((name, index) => ({ value: String(index + 1), label: name }))]}
          />
          <Select
            label={t("Topic")}
            value={topic}
            onChange={setTopic}
            wide
            options={[{ value: "", label: t("All topics") }, ...topicsHere.map((slug) => ({ value: slug, label: topicName(slug) }))]}
          />
          {user && (
            <Select
              label={t("Status")}
              value={status}
              onChange={(next) => setStatus(next as "" | "todo" | "solved")}
              wide
              options={[
                { value: "", label: t("Solved and unsolved") },
                { value: "todo", label: t("Not solved yet") },
                { value: "solved", label: t("Solved") },
              ]}
            />
          )}
        </div>
      </div>
      {!resource.data ? (
        <Load error={resource.error} retry={resource.reload} />
      ) : shown.length ? (
        <>
          <p className="challenge-count" role="status">
            {filtered ? t("{0} of {1} challenges", shown.length, groups.length) : t("{0} challenges", groups.length)}
            {filtered && (
              <button type="button" className="link-button" onClick={clear}>
                {t("Clear filters")}
              </button>
            )}
          </p>
          <div className="challenge-head" aria-hidden="true">
            <span />
            <span>{t("Challenge")}</span>
            <span>{t("Topic")}</span>
            <span>{t("Language")}</span>
            <span>{t("Difficulty")}</span>
            <span>{t("Reward")}</span>
            <span />
          </div>
          <ol className="challenge-list">
            {shown.map((group) => {
              const p = group.lead;
              const done = isSolved(group);
              return (
                <li key={p.id}>
                  <a className={`challenge-row${done ? " is-solved" : ""}`} href={`#algorithms/${p.id}`} style={{ "--track": TRACK_COLORS[p.language] ?? "var(--tide)" } as React.CSSProperties}>
                    <span className="challenge-state" title={done ? t("Solved") : t("Not solved yet")}>
                      <Icon name={done ? "check-circle" : "circle"} />
                      <span className="sr-only">{done ? t("Solved") : t("Not solved yet")}</span>
                    </span>
                    <span className="challenge-main">
                      <strong>{t(p.title)}</strong>
                      <span className="challenge-preview">{t(api.statementSections(p.statement).legend).split("\n")[0]}</span>
                    </span>
                    <span className="challenge-topic">{topicName(p.topicSlug)}</span>
                    <LanguagesCell problem={p} />
                    <LevelMeter level={api.practiceLevel(p)} />
                    <span className="challenge-reward">
                      <b>+{p.rewardXp}</b> XP · <b>{p.rewardCoins}</b> <Icon name="coin" />
                    </span>
                    <span className="challenge-go" aria-hidden="true">
                      <Icon name="chevron" />
                    </span>
                  </a>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <div className="empty panel">
          <p>{t("No challenges match these filters yet.")}</p>
          <button type="button" className="btn secondary" onClick={clear}>
            {t("Clear filters")}
          </button>
        </div>
      )}
    </div>
  );
}

/** One sample: input and output side by side, each with a copy button. */
function SampleTest({ index, input, output, onUse }: { index: number; input: string; output: string; onUse: () => void }) {
  const [copied, setCopied] = useState("");
  const copy = async (which: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(""), 1400);
    } catch {
      setCopied("");
    }
  };
  return (
    <div className="cf-sample">
      <div className="cf-io">
        <header>
          <span>{t("Input")} {index + 1}</span>
          <span className="cf-io-actions">
            <button type="button" onClick={onUse} title={t("Use as input")} aria-label={t("Use as input")}>
              <Icon name="use-input" />
            </button>
            <button type="button" onClick={() => void copy("in", input)} title={t("Copy")} aria-label={copied === "in" ? t("Copied") : t("Copy")}>
              <Icon name={copied === "in" ? "check" : "clipboard"} />
            </button>
          </span>
        </header>
        <pre>{input}</pre>
      </div>
      <div className="cf-io">
        <header>
          <span>{t("Output")} {index + 1}</span>
          <span className="cf-io-actions">
            <button type="button" onClick={() => void copy("out", output)} title={t("Copy")} aria-label={copied === "out" ? t("Copied") : t("Copy")}>
              <Icon name={copied === "out" ? "check" : "clipboard"} />
            </button>
          </span>
        </header>
        <pre>{output}</pre>
      </div>
    </div>
  );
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
  })[status] ?? status.replaceAll("_", " ");

function ProblemWorkspace({
  id,
  onAccepted,
}: {
  id: string;
  onAccepted?: () => void;
}) {
  const { user, retry } = useAuth();
  const resource = useResource(() => api.problem(id), id);
  const p = resource.data?.problem;
  const stdio = p ? api.isStdio(p) : false;
  const languages = p ? (p.languages?.length ? p.languages : [p.language]) : [];
  const [language, setLanguage] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"" | "submit" | "run">("");
  const [result, setResult] = useState<api.Verdict>();
  const [error, setError] = useState("");
  const [input, setInput] = useState("");
  const [run, setRun] = useState<api.RunResult & { input: string }>();
  const [runError, setRunError] = useState("");

  // Language: this problem's last choice, else the last one used anywhere,
  // else the course language. Drafts are kept per problem and language.
  useEffect(() => {
    if (!p) return;
    const options = p.languages?.length ? p.languages : [p.language];
    const saved = readStore(STORE.language(p.id)) ?? readStore(STORE.lastLanguage);
    const pick = saved && options.includes(saved) ? saved : options.includes(p.language) ? p.language : options[0];
    setLanguage(pick);
    setCode(readStore(STORE.draft(p.id, pick)) ?? p.starterCode);
    setInput(p.examples[0]?.input ?? "");
    setResult(undefined);
    setRun(undefined);
  }, [p]);
  useEffect(() => {
    setResult(undefined);
    setError("");
  }, [user?.id]);

  const edit = (next: string) => {
    setCode(next);
    if (p && language) writeStore(STORE.draft(p.id, language), next || null);
  };
  const switchLanguage = (next: string) => {
    if (!p || next === language) return;
    setLanguage(next);
    writeStore(STORE.language(p.id), next);
    writeStore(STORE.lastLanguage, next);
    setCode(readStore(STORE.draft(p.id, next)) ?? "");
    setResult(undefined);
    setRun(undefined);
  };

  async function submit() {
    if (!p || busy || !code.trim() || !user) return;
    setBusy("submit");
    setError("");
    setResult(undefined);
    try {
      const verdict = await api.submit(id, code, stdio ? language : undefined);
      setResult(verdict);
      await retry();
      if (verdict.status === "ACCEPTED") onAccepted?.();
    } catch (e) {
      setError(authErrorMessage(e));
    } finally {
      setBusy("");
    }
  }
  async function runCustom() {
    if (!p || busy || !code.trim() || !user) return;
    setBusy("run");
    setRunError("");
    setRun(undefined);
    try {
      setRun({ ...(await api.runCode(id, code, language, input)), input });
    } catch (e) {
      setRunError(authErrorMessage(e));
    } finally {
      setBusy("");
    }
  }

  if (!p) return <Load error={resource.error} retry={resource.reload} />;
  const level = api.practiceLevel(p);
  const sections = api.statementSections(p.statement);
  const limit = p.limits?.[language];
  const accepted = result?.status === "ACCEPTED";
  const sample = run ? p.examples.find((example) => example.input === run.input) : undefined;
  const submitLabel =
    ({ sql: t("Submit SQL query"), python: t("Submit Python solution"), javascript: t("Submit JavaScript solution"), java: t("Submit Java solution"), cpp: t("Submit C++ solution") } as Record<string, string>)[language] ??
    t("Submit solution");
  return (
    <>
      <section className="ide" style={{ "--track": TRACK_COLORS[language] ?? TRACK_COLORS[p.language] ?? "var(--tide)" } as React.CSSProperties}>
        <article className="ide-brief panel">
          <div className="ide-meta">
            <LevelMeter level={level} />
            {stdio ? <LanguagesCell problem={p} /> : null}
            <span className="challenge-topic">{topicName(p.topicSlug)}</span>
          </div>
          <h1 className="ide-title">{t(p.title)}</h1>
          {stdio && (
            <dl className="cf-limits">
              <div>
                <dt>{t("time limit per test")}</dt>
                <dd>{limit ? t("{0} seconds", limit.timeMs / 1000) : "—"}</dd>
              </div>
              <div>
                <dt>{t("memory limit per test")}</dt>
                <dd>{limit ? t("{0} megabytes", limit.memoryMb) : "—"}</dd>
              </div>
              <div>
                <dt>{t("input")}</dt>
                <dd>{t("standard input")}</dd>
              </div>
              <div>
                <dt>{t("output")}</dt>
                <dd>{t("standard output")}</dd>
              </div>
            </dl>
          )}
          <p className="server-statement ide-statement">{t(sections.legend)}</p>
          {sections.input && (
            <>
              <h2 className="cf-section">{t("Input")}</h2>
              <p className="server-statement ide-statement">{t(sections.input)}</p>
            </>
          )}
          {sections.output && (
            <>
              <h2 className="cf-section">{t("Output")}</h2>
              <p className="server-statement ide-statement">{t(sections.output)}</p>
            </>
          )}
          <h2 className="cf-section">{p.examples.length > 1 ? t("Examples") : t("Example")}</h2>
          {stdio
            ? p.examples.map((example, index) => (
                <SampleTest key={index} index={index} input={example.input ?? ""} output={example.output ?? ""} onUse={() => setInput(example.input ?? "")} />
              ))
            : p.examples.map((e, i) => (
                <pre key={i} className="ide-example">
                  <code>{p.language === "sql" ? t("Sample data:\n{0}\nExpected rows: {1}", (e.args[0] as { setupSQL?: string })?.setupSQL ?? "", JSON.stringify(e.expected)) : `${p.functionName}(${e.args.map((a) => JSON.stringify(a)).join(", ")})\nExpected: ${JSON.stringify(e.expected)}`}</code>
                </pre>
              ))}
          {sections.note && (
            <>
              <h2 className="cf-section">{t("Note")}</h2>
              <p className="server-statement ide-statement">{t(sections.note)}</p>
            </>
          )}
          <ul className="ide-rules">
            <li>
              {stdio
                ? t("Write a complete program: read the input from standard input and print the answer to standard output.")
                : p.language === "sql"
                  ? t("Write a SELECT or WITH query with the required column names and row order.")
                  : t("Return the result from your function.")}
            </li>
            <li>{t("All sample and hidden tests must pass.")}</li>
            <li>
              {t("First completion:")} <b>+{p.rewardXp} XP</b> · <b>{p.rewardCoins}</b> {t("coins")}
            </li>
          </ul>
        </article>
        <div className="ide-work">
          <Editor
            title={FILE_NAME[language] ?? "solution.txt"}
            value={code}
            onChange={edit}
            smartEditing
            language={language || p.language}
            placeholder={stdio ? t("Write a full program. It reads standard input and prints to standard output.") : undefined}
            onSubmit={() => void submit()}
            toolbar={
              <span className="editor-tools">
                {stdio && TEMPLATES[language] && (
                  <button type="button" className="editor-tool" disabled={Boolean(code.trim())} title={code.trim() ? t("Clear the editor to insert a template") : undefined} onClick={() => edit(TEMPLATES[language])}>
                    {t("Template")}
                  </button>
                )}
                {languages.length > 1 ? (
                  <Select
                    className="editor-language"
                    label={t("Programming language")}
                    value={language}
                    onChange={switchLanguage}
                    options={languages.map((value) => ({ value, label: LANGUAGE_NAMES[value] ?? value, color: TRACK_COLORS[value] }))}
                  />
                ) : (
                  <span className="editor-language-fixed">{LANGUAGE_NAMES[language] ?? language}</span>
                )}
              </span>
            }
          />
          <div className="ide-actions">
            {!user ? (
              <Gate />
            ) : (
              <>
                <button className="btn btn-lg" disabled={Boolean(busy) || !code.trim()} onClick={() => void submit()}>
                  <Icon name="play" />
                  {busy === "submit" ? t("Running tests…") : submitLabel}
                </button>
                {stdio && (
                  <button className="btn secondary btn-lg" disabled={Boolean(busy) || !code.trim()} onClick={() => void runCustom()}>
                    <Icon name="terminal" />
                    {busy === "run" ? t("Running…") : t("Run with custom input")}
                  </button>
                )}
              </>
            )}
            {busy && <p className="ide-running" role="status">{t("Your code is running in an isolated environment.")}</p>}
          </div>
          {error && (
            <div className="result error" role="alert">
              {error}
            </div>
          )}
          {result && (
            <div className={`verdict ${accepted ? "is-pass" : "is-fail"}`} role="status">
              <div className="verdict-top">
                <strong>{result.compileError ? t("Compilation error") : verdictName(result.status)}</strong>
                <span className="verdict-count">
                  {result.passedCases}/{result.totalCases} {t("tests passed.")}
                </span>
              </div>
              <span className="verdict-bar" aria-hidden="true">
                <span style={{ width: `${result.totalCases ? (result.passedCases / result.totalCases) * 100 : 0}%` }} />
              </span>
              {result.compileError && <pre className="run-pre is-error">{result.compileError}</pre>}
              <p>{result.rewarded ? t("+{0} XP · +{1} coins", result.earnedXp, result.earnedCoins) : accepted ? t("Already completed. No duplicate rewards.") : t("No rewards awarded. Revise your solution and try again.")}</p>
              {result.explanation && (
                <details>
                  <summary>{t("Why this approach works")}</summary>
                  <p className="server-statement">{t(result.explanation)}</p>
                </details>
              )}
            </div>
          )}
          {stdio && (
            <section className="run-panel" aria-label={t("Custom input")}>
              <label className="run-input">
                <span>{t("Custom input")}</span>
                <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={5} spellCheck={false} />
              </label>
              <div className="run-output" aria-live="polite">
                <span className="run-output-head">
                  {t("Output")}
                  {run && (
                    <small>
                      {run.compileError ? t("Compilation error") : verdictName(run.status)}
                      {run.timeMs !== null && ` · ${run.timeMs} ms`}
                      {run.memoryBytes !== null && ` · ${Math.round(run.memoryBytes / 1048576)} MB`}
                    </small>
                  )}
                </span>
                {runError ? (
                  <pre className="run-pre is-error">{runError}</pre>
                ) : run ? (
                  <>
                    {run.compileError ? (
                      <pre className="run-pre is-error">{run.compileError}</pre>
                    ) : (
                      <pre className="run-pre">{run.stdout || t("(no output)")}</pre>
                    )}
                    {run.stderr && <pre className="run-pre is-error">{run.stderr}</pre>}
                    {sample && run.status === "EXECUTED" && (
                      <p className={`run-check ${sameOutput(run.stdout, sample.output ?? "") ? "is-pass" : "is-fail"}`}>
                        <Icon name={sameOutput(run.stdout, sample.output ?? "") ? "check-circle" : "close"} />
                        {sameOutput(run.stdout, sample.output ?? "") ? t("Matches the expected output of this example.") : t("Differs from the expected output of this example.")}
                      </p>
                    )}
                  </>
                ) : (
                  <pre className="run-pre is-empty">{t("Run your program to see what it prints.")}</pre>
                )}
              </div>
            </section>
          )}
        </div>
      </section>
      <ProblemComments key={`${id}:${user?.id ?? "guest"}`} problemId={id} />
    </>
  );
}
