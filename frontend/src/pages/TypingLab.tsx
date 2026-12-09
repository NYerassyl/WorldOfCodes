import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { t } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import * as api from "../lib/learning-api";
import { Heading, Icon } from "../components/UI";
import { Select } from "../components/Select";
import { SNIPPETS, TYPING_LANGUAGES } from "../lib/typing-snippets";
import { AUTO, CORRECT, WRONG, accuracy, begin, consistency, erase, isDone, press, tab, tally, wordsPerMinute, type TypingState } from "../lib/typing-engine.mjs";
import "./typing.css";

type Mode = { id: string; label: string; snippets?: number; seconds?: number };
const MODES: Mode[] = [
  { id: "1", label: t("1 snippet"), snippets: 1 },
  { id: "3", label: t("3 snippets"), snippets: 3 },
  { id: "30s", label: t("{0} s", 30), seconds: 30 },
  { id: "60s", label: t("{0} s", 60), seconds: 60 },
];
type Snippet = { code: string; exerciseId?: string; title?: string };
type Sample = { second: number; wpm: number; raw: number; errors: number };
type Finished = {
  wpm: number;
  raw: number;
  accuracy: number;
  consistency: number;
  ms: number;
  correct: number;
  wrong: number;
  missed: number;
  samples: Sample[];
  best: boolean;
  previousBest: number | null;
  reward?: string;
};

const LANGUAGE_KEY = "worldofcodes-typing-language";
const MODE_KEY = "worldofcodes-typing-mode";
const bestKey = (language: string, mode: string) => `worldofcodes-typing-best:${language}:${mode}`;
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: keep going without saving */
  }
}
const pick = <T,>(items: T[], avoid?: T) => {
  const pool = items.length > 1 ? items.filter((item) => item !== avoid) : items;
  return pool[Math.floor(Math.random() * pool.length)];
};
const CYRILLIC = /[Ѐ-ӿ]/;

/** Speed over the run: net WPM (accent), raw WPM (dim) and seconds with errors (red). */
function SpeedChart({ samples }: { samples: Sample[] }) {
  if (samples.length < 2) return null;
  const width = 640;
  const height = 160;
  const pad = { left: 34, right: 10, top: 12, bottom: 22 };
  const top = Math.max(20, ...samples.map((sample) => Math.max(sample.wpm, sample.raw))) * 1.15;
  const x = (second: number) => pad.left + ((second - 1) / Math.max(1, samples.length - 1)) * (width - pad.left - pad.right);
  const y = (value: number) => height - pad.bottom - (value / top) * (height - pad.top - pad.bottom);
  const path = (key: "wpm" | "raw") => samples.map((sample, index) => `${index ? "L" : "M"}${x(sample.second).toFixed(1)},${y(sample[key]).toFixed(1)}`).join(" ");
  const ticks = [0, Math.round(top / 2), Math.round(top)];
  return (
    <svg className="typing-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t("Speed during the run")}>
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="typing-chart-grid" />
          <text x={pad.left - 6} y={y(tick) + 4} className="typing-chart-label" textAnchor="end">
            {tick}
          </text>
        </g>
      ))}
      <path d={path("raw")} className="typing-chart-raw" />
      <path d={path("wpm")} className="typing-chart-wpm" />
      {samples
        .filter((sample) => sample.errors > 0)
        .map((sample) => (
          <g key={sample.second} className="typing-chart-error" transform={`translate(${x(sample.second)},${y(sample.raw)})`}>
            <line x1={-3.5} y1={-3.5} x2={3.5} y2={3.5} />
            <line x1={-3.5} y1={3.5} x2={3.5} y2={-3.5} />
          </g>
        ))}
      <text x={width - pad.right} y={height - 6} className="typing-chart-label" textAnchor="end">
        {t("{0} s", samples.length)}
      </text>
    </svg>
  );
}

/**
 * Typing Lab, Monkeytype style: the code appears as faded text and you type
 * straight over it. Correct characters light up, mistakes turn red, and the
 * caret glides along. Speed, accuracy and consistency come at the end.
 */
export default function TypingLab() {
  const { user, retry } = useAuth();
  const [language, setLanguage] = useState(() => {
    const saved = read(LANGUAGE_KEY);
    return TYPING_LANGUAGES.some((item) => item.id === saved) ? (saved as string) : "python";
  });
  const [modeId, setModeId] = useState(() => (MODES.some((item) => item.id === read(MODE_KEY)) ? (read(MODE_KEY) as string) : "1"));
  const mode = MODES.find((item) => item.id === modeId) ?? MODES[0];
  const [serverSnippets, setServerSnippets] = useState<Snippet[]>([]);
  const pool = useMemo<Snippet[]>(
    () => [...(SNIPPETS[language] ?? []).map((code) => ({ code })), ...(language === "python" ? serverSnippets : [])],
    [language, serverSnippets],
  );
  const [snippet, setSnippet] = useState<Snippet>(() => ({ code: (SNIPPETS[language] ?? SNIPPETS.python)[0] }));
  const [state, setState] = useState<TypingState>(() => begin(snippet.code));
  const [focused, setFocused] = useState(false);
  const [layoutHint, setLayoutHint] = useState(false);
  const [now, setNow] = useState(0);
  const [result, setResult] = useState<Finished | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const textBox = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  // Totals across the snippets of one run (3-snippet and timed modes).
  const run = useRef({ startedAt: 0, keystrokes: 0, errors: 0, correct: 0, wrong: 0, missed: 0, snippets: 0, samples: [] as Sample[], lastChars: 0, lastErrors: 0 });
  const live = useRef(state);
  live.current = state;

  // The server's Python copy exercises join the Python pool and still award XP.
  useEffect(() => {
    let active = true;
    api
      .copies()
      .then(({ exercises }) => Promise.all(exercises.filter((exercise) => (exercise as { language?: string }).language !== "sql").map((exercise) => api.copy(exercise.id))))
      .then((details) => {
        if (!active) return;
        setServerSnippets(
          details
            .map(({ exercise }) => ({ code: (exercise.templateCode ?? "").replace(/\n$/, ""), exerciseId: exercise.id, title: exercise.title }))
            .filter((item) => item.code.length > 0),
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const resetRun = () => {
    run.current = { startedAt: 0, keystrokes: 0, errors: 0, correct: 0, wrong: 0, missed: 0, snippets: 0, samples: [], lastChars: 0, lastErrors: 0 };
  };
  const load = useCallback((next: Snippet, freshRun: boolean) => {
    if (freshRun) {
      resetRun();
      setResult(null);
    }
    setSnippet(next);
    setState(begin(next.code));
    requestAnimationFrame(() => input.current?.focus());
  }, []);
  const restart = () => load(snippet, true);
  const nextSnippet = () => load(pick(pool, pool.find((item) => item.code === snippet.code)), true);

  // New language or mode: a fresh snippet and a fresh run.
  useEffect(() => {
    write(LANGUAGE_KEY, language);
    write(MODE_KEY, modeId);
    load(pick(pool), true);
    // pool changes when server snippets arrive; only restart on user choices
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, modeId]);

  const running = run.current.startedAt > 0 && !result;
  const elapsed = running ? Math.max(0, now - run.current.startedAt) : 0;
  const remaining = mode.seconds ? Math.max(0, mode.seconds * 1000 - elapsed) : null;

  const finish = useCallback(
    async (final: TypingState) => {
      const totals = run.current;
      const ms = Math.max(1, performance.now() - totals.startedAt);
      const counts = tally(final);
      const correct = totals.correct + counts.correct;
      const wrong = totals.wrong + counts.wrong;
      // A timed run simply stops: text not reached yet is not a mistake.
      const missed = totals.missed;
      const wpm = wordsPerMinute(correct, ms);
      const key = bestKey(language, modeId);
      const previous = Number(read(key)) || null;
      const best = wpm > (previous ?? 0) && wpm > 0;
      if (best) write(key, wpm.toFixed(1));
      const outcome: Finished = {
        wpm,
        raw: wordsPerMinute(totals.keystrokes, ms),
        accuracy: accuracy(totals.keystrokes, totals.errors),
        consistency: consistency(totals.samples.map((sample) => sample.raw)),
        ms,
        correct,
        wrong,
        missed,
        samples: totals.samples,
        best,
        previousBest: previous,
      };
      totals.startedAt = 0;
      setResult(outcome);
      // A perfect copy of a server exercise earns its XP (once per account).
      if (user && snippet.exerciseId && isDone(final) && counts.wrong === 0) {
        try {
          const verdict = await api.submitCopy(snippet.exerciseId, `${snippet.code}\n`);
          await retry();
          const reward = verdict.isExact ? (verdict.rewarded ? t("+{0} XP · +{1} coins", verdict.earnedXp, verdict.earnedCoins) : t("Exact match! Already rewarded.")) : undefined;
          setResult((current) => (current ? { ...current, reward } : current));
        } catch {
          /* the run still counts locally */
        }
      }
    },
    [language, modeId, retry, snippet, user],
  );

  // Clock: drives the timer display, per-second samples and timed runs.
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      const totals = run.current;
      if (!totals.startedAt) return;
      const current = performance.now();
      setNow(current);
      const second = Math.floor((current - totals.startedAt) / 1000);
      while (totals.samples.length < second) {
        const counts = tally(live.current);
        const netChars = totals.correct + counts.correct;
        const at = totals.samples.length + 1;
        totals.samples.push({
          second: at,
          wpm: wordsPerMinute(netChars, at * 1000),
          raw: (totals.keystrokes - totals.lastChars) * 12,
          errors: totals.errors - totals.lastErrors,
        });
        totals.lastChars = totals.keystrokes;
        totals.lastErrors = totals.errors;
      }
      if (mode.seconds && current - totals.startedAt >= mode.seconds * 1000) void finish(live.current);
    }, 100);
    return () => window.clearInterval(timer);
  }, [running, mode.seconds, finish]);

  const apply = (next: TypingState, typedKey: boolean) => {
    const totals = run.current;
    if (typedKey && !totals.startedAt) {
      totals.startedAt = performance.now();
      setNow(totals.startedAt);
    }
    totals.keystrokes += next.keystrokes - live.current.keystrokes;
    totals.errors += next.errors - live.current.errors;
    if (!isDone(next)) {
      setState(next);
      return;
    }
    // Snippet complete: bank its characters, then continue or end the run.
    const counts = tally(next);
    totals.snippets += 1;
    const more = mode.seconds ? true : totals.snippets < (mode.snippets ?? 1);
    if (more) {
      totals.correct += counts.correct;
      totals.wrong += counts.wrong;
      const following = pick(pool, pool.find((item) => item.code === snippet.code));
      setSnippet(following);
      setState(begin(following.code));
      return;
    }
    setState(next);
    void finish(next);
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      restart();
      return;
    }
    if (result) {
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        nextSnippet();
      }
      return;
    }
    if (event.metaKey || (event.ctrlKey && event.key !== "Backspace")) return;
    if (event.key === "Backspace") {
      event.preventDefault();
      apply(erase(live.current, event.ctrlKey || event.altKey), false);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      apply(press(live.current, "\n"), true);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      apply(tab(live.current), true);
      return;
    }
    if (event.key.length === 1) {
      event.preventDefault();
      setLayoutHint(CYRILLIC.test(event.key));
      apply(press(live.current, event.key), true);
    }
  };
  // Mobile keyboards send text through input events instead of keys.
  const onInput = (event: FormEvent<HTMLTextAreaElement>) => {
    const text = event.currentTarget.value;
    event.currentTarget.value = "";
    if (result) return;
    let next = live.current;
    for (const char of text) next = press(next, char === "\r" ? "\n" : char);
    if (next !== live.current) apply(next, true);
  };

  // After a run, Enter and Esc work straight away.
  useEffect(() => {
    if (result) input.current?.focus();
  }, [result]);

  // Any printable key on the page focuses the typing field.
  useEffect(() => {
    const wake = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("input, textarea, select, [contenteditable=true], dialog[open]") || target.getAttribute("role") === "combobox")) return;
      if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) input.current?.focus();
    };
    window.addEventListener("keydown", wake);
    return () => window.removeEventListener("keydown", wake);
  }, []);

  // Glide the caret to the current character.
  useLayoutEffect(() => {
    const box = textBox.current;
    const bar = caret.current;
    if (!box || !bar) return;
    const at = Math.min(state.index, state.target.length - 1);
    const span = box.querySelector<HTMLElement>(`[data-i="${at}"]`);
    if (!span) return;
    const end = state.index >= state.target.length;
    bar.style.transform = `translate(${span.offsetLeft + (end ? span.offsetWidth : 0)}px, ${span.offsetTop}px)`;
    bar.style.height = `${span.offsetHeight}px`;
  }, [state.index, state.target, focused]);

  const lines = useMemo(() => {
    const rows: { start: number; text: string }[] = [];
    let start = 0;
    state.target.split("\n").forEach((text) => {
      rows.push({ start, text });
      start += text.length + 1;
    });
    return rows;
  }, [state.target]);

  const counts = tally(state);
  const liveWpm = running && elapsed > 1500 ? wordsPerMinute(run.current.correct + counts.correct, elapsed) : 0;
  const color = TYPING_LANGUAGES.find((item) => item.id === language)?.color ?? "var(--tide)";
  const best = Number(read(bestKey(language, modeId))) || null;

  return (
    <div className="typing-page" style={{ "--track": color } as CSSProperties}>
      <Heading title={t("Find your coding rhythm.")} description={t("Type real code in any language straight over the faded text. Speed, accuracy and consistency are measured as you go.")} />
      <div className="typing-config" role="group" aria-label={t("Typing settings")}>
        <Select
          className="typing-language"
          label={t("Programming language")}
          value={language}
          onChange={setLanguage}
          options={TYPING_LANGUAGES.map((item) => ({ value: item.id, label: item.name, color: item.color }))}
        />
        <div className="segmented" role="group" aria-label={t("Run length")}>
          {MODES.map((item) => (
            <button key={item.id} type="button" className={item.id === modeId ? "is-on" : ""} aria-pressed={item.id === modeId} onClick={() => setModeId(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <span className="typing-best" title={t("Personal best for this language and length")}>
          <Icon name="trophy" /> {best ? t("{0} WPM", Math.round(best)) : "—"}
        </span>
      </div>

      {result ? (
        <section className="typing-result panel" aria-live="polite">
          <div className="typing-result-main">
            <div className="typing-big">
              <span>{t("wpm")}</span>
              <b>{Math.round(result.wpm)}</b>
            </div>
            <div className="typing-big">
              <span>{t("accuracy")}</span>
              <b>{Math.round(result.accuracy)}%</b>
            </div>
            {result.best && (
              <span className="typing-pb">
                <Icon name="trophy" /> {t("New personal best!")}
              </span>
            )}
          </div>
          <SpeedChart samples={result.samples} />
          <dl className="typing-facts">
            <div>
              <dt>{t("raw")}</dt>
              <dd>{Math.round(result.raw)}</dd>
            </div>
            <div>
              <dt>{t("characters")}</dt>
              <dd title={t("correct / incorrect")}>
                <span className="is-good">{result.correct}</span>/<span className="is-bad">{result.wrong}</span>
              </dd>
            </div>
            <div>
              <dt>{t("consistency")}</dt>
              <dd>{Math.round(result.consistency)}%</dd>
            </div>
            <div>
              <dt>{t("time")}</dt>
              <dd>{t("{0} s", (result.ms / 1000).toFixed(1))}</dd>
            </div>
            <div>
              <dt>{t("language")}</dt>
              <dd>{TYPING_LANGUAGES.find((item) => item.id === language)?.name}</dd>
            </div>
          </dl>
          {result.reward && <p className="result">{result.reward}</p>}
          {!user && snippet.exerciseId && <p className="muted">{t("Sign in to earn XP for exact copies of the Python exercises.")}</p>}
          <div className="typing-actions">
            <button type="button" className="btn" onClick={nextSnippet}>
              {t("Next snippet")} <Icon name="arrow" />
            </button>
            <button type="button" className="btn secondary" onClick={restart}>
              {t("Repeat")}
            </button>
            <span className="typing-keys">
              <kbd>Enter</kbd> {t("next")} · <kbd>Esc</kbd> {t("repeat")}
            </span>
          </div>
          <textarea ref={input} className="typing-capture" aria-label={t("Keyboard shortcuts")} onKeyDown={onKey} onChange={() => undefined} value="" />
        </section>
      ) : (
        <section className={`typing-stage${focused ? " is-focused" : ""}${running ? " is-running" : ""}`} onClick={() => input.current?.focus()}>
          <div className="typing-live" aria-hidden={!running}>
            <span className="typing-timer">{remaining !== null ? Math.ceil(remaining / 1000) : running ? Math.floor(elapsed / 1000) : mode.seconds ?? ""}</span>
            <span>{t("{0} WPM", Math.round(liveWpm))}</span>
            <span>{Math.round(accuracy(run.current.keystrokes, run.current.errors))}%</span>
            {mode.snippets && mode.snippets > 1 && <span>{t("{0} of {1}", Math.min(run.current.snippets + 1, mode.snippets), mode.snippets)}</span>}
            {snippet.exerciseId && <span className="typing-xp">{t("XP exercise")}</span>}
          </div>
          <pre className="sr-only">{state.target}</pre>
          <div ref={textBox} className="typing-text" aria-hidden="true">
            <span ref={caret} className={`typing-caret${running ? "" : " is-idle"}`} />
            {lines.map((row) => (
              <div className="typing-line" key={row.start}>
                {[...row.text].map((char, offset) => {
                  const index = row.start + offset;
                  const mark = state.marks[index];
                  const wrongSpace = mark === WRONG && (char === " " || char === "\t");
                  return (
                    <span key={index} data-i={index} className={`ch${mark === CORRECT ? " ok" : mark === WRONG ? " bad" : mark === AUTO ? " auto" : ""}${wrongSpace ? " bad-space" : ""}`}>
                      {char}
                    </span>
                  );
                })}
                {row.start + row.text.length < state.target.length && (
                  <span data-i={row.start + row.text.length} className={`ch nl${state.marks[row.start + row.text.length] === WRONG ? " bad" : state.marks[row.start + row.text.length] === CORRECT ? " ok" : ""}`}>
                    ↵
                  </span>
                )}
              </div>
            ))}
          </div>
          {!focused && (
            <p className="typing-focus">
              <Icon name="copy" /> {t("Click here or press any key to start typing")}
            </p>
          )}
          <textarea
            ref={input}
            className="typing-capture"
            aria-label={t("Type the code shown above")}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            onKeyDown={onKey}
            onInput={onInput}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        </section>
      )}
      {layoutHint && !result && <p className="typing-hint">{t("These are Cyrillic letters. Switch the keyboard to the English (Latin) layout to type code.")}</p>}
      <p className="typing-help">
        <kbd>Tab</kbd> {t("indent")} · <kbd>Enter</kbd> {t("new line (indentation is filled in)")} · <kbd>Ctrl</kbd>+<kbd>⌫</kbd> {t("delete a word")} · <kbd>Esc</kbd> {t("restart")}
      </p>
    </div>
  );
}
