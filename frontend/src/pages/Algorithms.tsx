import { t } from "../lib/i18n";
import { useState } from "react";
import { problems, difficultyNames } from "../lib/data";
import { useStore } from "../lib/store";
import { Heading, Editor, Notice, Icon } from "../components/UI";
export default function Algorithms({ id }: { id?: string }) {
  const { state, draft } = useStore();
  const [search, setSearch] = useState("");
  const [topic, setTopic] = useState("all");
  const [difficulty, setDifficulty] = useState("all");
  const problem = problems.find((p) => p.id === id);
  if (id && !problem)
    return (
      <>
        <Heading
          title={t("Challenge not found")}
          description={t("Pick a challenge from the library.")}
        />
        <a href="#algorithms" className="btn">{t("Back to challenges")}</a>
      </>
    );
  if (problem)
    return (
      <>
        <Heading
          title={problem.title}
          description={`${problem.topic} / ${difficultyNames[problem.difficulty]}`}
        >
          <a className="btn secondary" href="#algorithms">{t("← Challenges")}</a>
        </Heading>
        <div className="two-cols">
          <section className="panel">
            <span className={`difficulty ${problem.difficulty}`}>
              {difficultyNames[problem.difficulty]}
            </span>
            <h2 style={{ marginTop: 18 }}>{t("The challenge")}</h2>
            <p className="theory-text">{problem.description}</p>
            <h3>{t("Input")}</h3>
            <pre className="code">{problem.input}</pre>
            <h3>{t("Expected output")}</h3>
            <pre className="code">{problem.output}</pre>
            <Notice>{t("Use this example to understand the problem. Full test evaluation is coming soon.")}</Notice>
          </section>
          <section>
            <Editor
              smartEditing
              language="javascript"
              value={state.drafts[problem.id] ?? problem.starter}
              onChange={(code) => draft(problem.id, code)}
            />
            <div className="inline-actions">
              <button
                className="btn"
                disabled
                title={t("Code evaluation is not available yet")}
              >{t("Submit solution")}</button>
              <span className="muted">{t("Draft saved on this device")}</span>
            </div>
            <p className="screen-label">{t("Write and save your solution. Running tests and submitting for evaluation are not available in this preview.")}</p>
          </section>
        </div>
      </>
    );
  const filtered = problems.filter(
    (p) =>
      (topic === "all" || p.topic === topic) &&
      (difficulty === "all" || p.difficulty === difficulty) &&
      p.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
  );
  return (
    <>
      <Heading
        title={t("A new way to think.")}
        description={t("Build your problem-solving instincts, one challenge at a time.")}
      >
        <span className="date-pill">{t("{0} practice problems", problems.length)}</span>
      </Heading>
      <div className="panel">
        <div className="filters">
          <input
            aria-label={t("Search challenges")}
            placeholder={t("Search challenges…")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label={t("Topic")}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          >
            <option value="all">{t("All topics")}</option>
            {[...new Set(problems.map((p) => p.topic))].map((topicName) => (
              <option key={topicName}>{topicName}</option>
            ))}
          </select>
          <select
            aria-label={t("Difficulty")}
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
          >
            <option value="all">{t("All difficulties")}</option>
            {Object.entries(difficultyNames).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <table className="problem-list">
          <thead>
            <tr>
              <th>{t("CHALLENGE")}</th>
              <th>{t("TOPIC")}</th>
              <th>{t("DIFFICULTY")}</th>
              <th>
                <span className="sr-only">{t("Action")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.id}>
                <td>
                  <a className="problem-title" href={`#algorithms/${p.id}`}>
                    {p.title}
                  </a>
                  <p className="problem-desc">{p.description}</p>
                </td>
                <td>
                  <span className="topic-pill">{p.topic}</span>
                </td>
                <td>
                  <span className={`difficulty ${p.difficulty}`}>
                    {difficultyNames[p.difficulty]}
                  </span>
                </td>
                <td>
                  <a
                    className="problem-open"
                    href={`#algorithms/${p.id}`}
                    aria-label={t("{0} — open", p.title)}
                  >{t("Open")}{" "}<Icon name="arrow" />
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filtered.length && (<div className="empty">
            {t("No challenges match these filters.")}
            <br />
            <button
              className="btn secondary"
              onClick={() => {
                setSearch("");
                setTopic("all");
                setDifficulty("all");
              }}
            >{t("Clear filters")}</button>
          </div>)}
      </div>
    </>
  );
}
