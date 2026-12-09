import { t } from "../lib/i18n";
import React, { useEffect, useState } from "react";
import { Heading, Icon } from "../components/UI";
import "./learning.css";
import "./community.css";
import { request } from "../lib/api";
import { useAuth } from "../lib/auth";

type Exercise = { id: string; title: string; level: number; difficulty: string; topic: string };
type Detail = Exercise & { code: string; instructions: string };
type Verdict = { correct: boolean; expectedOutput: string; explanation: string };

export default function Trace({ id }: { id?: string }) {
  const { user } = useAuth();
  const [level, setLevel] = useState(1);
  const [items, setItems] = useState<Exercise[]>([]);
  const [exercise, setExercise] = useState<Detail>();
  const [output, setOutput] = useState("");
  const [result, setResult] = useState<Verdict>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    const options = { signal: abort.signal };
    setError("");
    setItems([]);
    const load = id
      ? request<{exercise: Detail}>("/trace/exercises/"+encodeURIComponent(id), options).then(data => setExercise(data.exercise))
      : request<{exercises: Exercise[]}>("/trace/exercises?level="+level, options).then(data => setItems(data.exercises));
    load.catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [id, level]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!exercise || busy) return;
    setBusy(true); setError(""); setResult(undefined);
    try {
      setResult(await request<Verdict>("/trace/exercises/"+exercise.id+"/attempts", {method:"POST", body:{output}}));
    } catch (e) { setError(e instanceof Error ? e.message : t("Could not check output.")); }
    finally { setBusy(false); }
  }
  const levels = [t("Easy"), t("Easy–Medium"), t("Medium"), t("Medium–Hard"), t("Hard")];
  if (!id)
    return (
      <div className="trace-page">
        <Heading title={t("Trace Practice")} description={t("Read the Python code and predict exactly what it prints.")}>
          <div className="segmented" role="group" aria-label={t("Difficulty level")}>
            {levels.map((name, index) => (
              <button type="button" key={name} className={level === index + 1 ? "is-on" : ""} aria-pressed={level === index + 1} title={name} onClick={() => setLevel(index + 1)}>
                {index + 1}
              </button>
            ))}
          </div>
        </Heading>
        <p className="challenge-count">{t("Level {0}", level)} · {levels[level - 1]}</p>
        {error && <p className="result error" role="alert">{error}</p>}
        <ol className="challenge-list trace-list">
          {items.map((item) => (
            <li key={item.id}>
              <a className="challenge-row" href={"#trace/" + item.id} style={{ "--track": "#4fa3ff" } as React.CSSProperties}>
                <span className="challenge-state"><Icon name="trace" /></span>
                <span className="challenge-main">
                  <strong>{t(item.title)}</strong>
                  <span className="challenge-preview">{t(item.topic.replaceAll("-", " "))}</span>
                </span>
                <span className="challenge-go" aria-hidden="true"><Icon name="chevron" /></span>
              </a>
            </li>
          ))}
        </ol>
      </div>
    );
  return (
    <div className="trace-page">
      <a className="back-link" href="#trace">
        <Icon name="back" /> {t("All trace exercises")}
      </a>
      {error && <p className="result error" role="alert">{error}</p>}
      {exercise && (
        <section className="ide" style={{ "--track": "#4fa3ff" } as React.CSSProperties}>
          <article className="ide-brief panel">
            <h1 className="ide-title">{t(exercise.title)}</h1>
            <p className="ide-statement">{t(exercise.instructions)}</p>
            <pre className="ide-example"><code>{exercise.code}</code></pre>
          </article>
          <form className="ide-work" onSubmit={submit}>
            <label className="trace-answer">
              {t("Your predicted output")}
              <textarea rows={6} maxLength={2000} value={output} onChange={(e) => setOutput(e.target.value)} spellCheck={false} />
            </label>
            <div className="ide-actions">
              {user ? (
                <button className="btn btn-lg" disabled={busy}>
                  <Icon name="check" /> {busy ? t("Checking…") : t("Check output")}
                </button>
              ) : (
                <a className="btn" href="#profile">{t("Sign in to check output")}</a>
              )}
            </div>
            {result && (
              <div className={`verdict ${result.correct ? "is-pass" : "is-fail"}`} role="status">
                <div className="verdict-top">
                  <strong>{result.correct ? t("Correct") : t("Incorrect")}</strong>
                </div>
                <p>{t("Expected output")}</p>
                <pre className="ide-example">{result.expectedOutput}</pre>
                <p>{t(result.explanation)}</p>
              </div>
            )}
          </form>
        </section>
      )}
    </div>
  );
}
