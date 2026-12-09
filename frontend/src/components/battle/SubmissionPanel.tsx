import { useEffect, useState } from "react";
import { t } from "../../lib/i18n";
import { ApiError } from "../../lib/api";
import { getOwnBattleSubmissions } from "../../lib/battle-api";
import type { OwnSubmission, Verdict } from "../../lib/battle-api";
import { formatBytes, formatElapsed, formatMs, verdictHint, verdictLabel, verdictTone } from "./arena-kit";
import { CaseStrip } from "./ArenaParts";

/**
 * Own judged attempts for the current match. `version` changes whenever an
 * attempt may have been added (submit, poll), which triggers a reload. A
 * server without the history endpoint (404) simply hides the panel.
 */
export function useOwnSubmissions(matchId: string | null, version: string) {
  const [items, setItems] = useState<OwnSubmission[] | null>(null);
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    if (!matchId) {
      setItems(null);
      return;
    }
    const controller = new AbortController();
    getOwnBattleSubmissions(matchId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setItems(result.submissions);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) setAvailable(false);
      });
    return () => controller.abort();
  }, [matchId, version]);
  return { items, available };
}

export function bestProgress(items: OwnSubmission[] | null, verdict: Verdict | null) {
  let best: { passed: number; total: number } | null = verdict ? { passed: verdict.passedCases, total: verdict.totalCases } : null;
  for (const item of items ?? []) {
    if (item.totalCases == null) continue;
    const passed = item.passedCases ?? 0;
    if (!best || passed > best.passed) best = { passed, total: item.totalCases };
  }
  return best;
}

/** The judge's answer to the latest submission, revealed test by test. */
export function LiveVerdict({
  judging,
  verdict,
  testCount,
  submissionsLeft,
}: {
  judging: boolean;
  verdict: Verdict | null;
  testCount: number;
  submissionsLeft: number;
}) {
  if (judging) {
    return (
      <div className="arena-verdict is-judging" role="status">
        <span className="arena-verdict-label">{t("Judging on the server…")}</span>
        <div className="arena-scan" aria-hidden="true">
          {Array.from({ length: Math.max(1, testCount) }, (_, index) => (
            <span key={index} style={{ animationDelay: `${index * 90}ms` }} />
          ))}
        </div>
        <p className="arena-verdict-hint">{t("Hidden tests run in an isolated sandbox. The result appears here.")}</p>
      </div>
    );
  }
  if (!verdict) {
    return (
      <div className="arena-verdict is-idle">
        <span className="arena-verdict-label">{t("No submission yet")}</span>
        <p className="arena-verdict-hint">
          {t("Each submission runs {0} hidden tests and uses one of your attempts. {1} left.", testCount || "…", submissionsLeft)}
        </p>
      </div>
    );
  }
  const tone = verdictTone(verdict.status);
  const runtime = formatMs(verdict.runtimeMs);
  const memory = formatBytes(verdict.memoryBytes);
  return (
    <div key={`${verdict.status}-${verdict.passedCases}-${verdict.submissionsUsed}`} className={`arena-verdict is-${tone}`} role="status">
      <div className="arena-verdict-top">
        <strong className="arena-verdict-stamp">{verdictLabel(verdict.status)}</strong>
        <span className="arena-verdict-score arena-mono">
          {verdict.passedCases}/{verdict.totalCases}
        </span>
      </div>
      <CaseStrip cases={verdict.cases} total={verdict.totalCases} reveal />
      <p className="arena-verdict-hint">
        {verdict.duplicate ? t("Same code as an earlier attempt: no attempt was used.") : verdictHint(verdict.status)}
      </p>
      <dl className="arena-metrics">
        {runtime && (
          <div>
            <dt>{t("Runtime")}</dt>
            <dd>{runtime}</dd>
          </div>
        )}
        {memory && (
          <div>
            <dt>{t("Memory")}</dt>
            <dd>{memory}</dd>
          </div>
        )}
        {typeof verdict.submissionsRemaining === "number" && (
          <div>
            <dt>{t("Attempts left")}</dt>
            <dd>{verdict.submissionsRemaining}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

/** Own attempts, newest first, each with its test strip and the code it ran. */
export function SubmissionHistory({
  items,
  startedAt,
  canLoad,
  onLoad,
}: {
  items: OwnSubmission[] | null;
  startedAt: string | null;
  canLoad: boolean;
  onLoad: (code: string) => void;
}) {
  const start = startedAt ? Date.parse(startedAt) : Number.NaN;
  return (
    <section className="arena-panel arena-history" aria-label={t("Your submissions")}>
      <h3 className="arena-panel-title">{t("Your submissions")}</h3>
      {!items ? (
        <p className="arena-note">{t("Loading your attempts…")}</p>
      ) : items.length === 0 ? (
        <p className="arena-note">{t("No attempts yet. Your judged submissions appear here.")}</p>
      ) : (
        <ol className="arena-history-list">
          {[...items].reverse().map((item, index) => {
            const number = items.length - index;
            const at = Date.parse(item.submittedAt);
            const stamp = Number.isFinite(start) && Number.isFinite(at) ? formatElapsed(at - start) : null;
            const runtime = formatMs(item.runtimeMs);
            const memory = formatBytes(item.memoryBytes);
            return (
              <li key={item.id} className={`arena-attempt tone-${verdictTone(item.verdict)}`}>
                <details>
                  <summary>
                    <span className="arena-attempt-no arena-mono">#{number}</span>
                    <span className="arena-attempt-verdict">{verdictLabel(item.verdict)}</span>
                    <span className="arena-attempt-score arena-mono">
                      {item.passedCases ?? 0}/{item.totalCases ?? "?"}
                    </span>
                    {stamp && <span className="arena-attempt-time arena-mono">{stamp}</span>}
                  </summary>
                  <CaseStrip cases={item.cases} total={item.totalCases ?? item.cases.length} compact />
                  <p className="arena-attempt-meta">{[runtime, memory].filter(Boolean).join(" · ") || t("No measurements for this attempt.")}</p>
                  <pre className="arena-attempt-code">
                    <code>{item.sourceCode}</code>
                  </pre>
                  {canLoad && (
                    <button className="arena-text-link" onClick={() => onLoad(item.sourceCode)}>
                      {t("Load this code into the editor")}
                    </button>
                  )}
                </details>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
