import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { getSpectatorMatch, listSpectatableMatches } from "../lib/battle-api";
import type { SpectatorMatch, SpectatorSubmission, VerdictStatus } from "../lib/battle-api";
import { Heading, Notice } from "../components/UI";
import "../components/battle/battle.css";

const POLL_MS = 5000;

const VERDICTS: Record<VerdictStatus, string> = {
  ACCEPTED: "Accepted",
  WRONG_ANSWER: "Wrong answer",
  RUNTIME_ERROR: "Runtime error",
  TIME_LIMIT: "Time limit",
  MEMORY_LIMIT: "Memory limit",
  OUTPUT_LIMIT: "Output limit",
};
const verdictLabel = (verdict: VerdictStatus | null) => (verdict ? t(VERDICTS[verdict] ?? verdict) : t("Not judged"));
const DIFFICULTY = { EASY: "Easy", MEDIUM: "Medium", HARD: "Hard" } as const;
const statusLabel = (status: SpectatorMatch["status"]) => (status === "ACTIVE" ? t("Live") : t("Finished"));
const errorText = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

/** Polls while the match is live; stops once it is finished. */
function usePolled<T>(load: (signal: AbortSignal) => Promise<T>, live: (value: T) => boolean, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setData(null);
    setError(null);
    const tick = () => {
      load(controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return;
          setData(value);
          setError(null);
          if (live(value)) timer = setTimeout(tick, POLL_MS);
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) setError(errorText(cause, t("The match could not be loaded.")));
        });
    };
    tick();
    return () => { controller.abort(); if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { data, error };
}

function MatchList() {
  const { data, error } = usePolled(
    (signal) => listSpectatableMatches(signal),
    (value) => value.matches.some((match) => match.status === "ACTIVE"),
    "list",
  );
  return (
    <>
      <Heading
        title={t("Watch matches")}
        description={t("Ranked matches only. Friendly battles are private. Code is shown after the match ends.")}
      />
      {error && <Notice>{error}</Notice>}
      <section className="panel" aria-busy={!data && !error}>
        {!data ? (
          <p className="muted">{t("Loading matches…")}</p>
        ) : data.matches.length === 0 ? (
          <p className="muted">{t("No ranked matches to watch yet.")}</p>
        ) : (
          <table className="problem-list">
            <thead>
              <tr>
                <th>{t("STATUS")}</th>
                <th>{t("PLAYERS")}</th>
                <th>{t("PROBLEM")}</th>
                <th>{t("LANGUAGE")}</th>
              </tr>
            </thead>
            <tbody>
              {data.matches.map((match) => (
                <tr key={match.id}>
                  <td><span className="topic-pill">{statusLabel(match.status)}</span></td>
                  <td>
                    <a className="problem-title" href={`#spectate/${match.id}`}>
                      {match.players.map((player) => player.user.nickname).join(" vs ")}
                    </a>
                  </td>
                  <td>{t(match.problem.title)}</td>
                  <td>{match.problem.language}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function SubmissionRow({ submission, nickname, codeVisible }: { submission: SpectatorSubmission; nickname: string; codeVisible: boolean }) {
  const cases = submission.totalCases != null ? t("{0}/{1} tests", submission.passedCases ?? 0, submission.totalCases) : "";
  const runtime = submission.runtimeMs != null ? t("{0} ms", submission.runtimeMs) : "";
  return (
    <li className="panel">
      <strong>{nickname}</strong> · {verdictLabel(submission.verdict)}
      {cases && <> · {cases}</>}
      {runtime && <> · {runtime}</>}
      <span className="muted"> · {new Date(submission.submittedAt).toLocaleTimeString()}</span>
      {codeVisible && submission.sourceCode != null && (
        <pre><code>{submission.sourceCode}</code></pre>
      )}
    </li>
  );
}

function MatchView({ id }: { id: string }) {
  const { data, error } = usePolled(
    (signal) => getSpectatorMatch(id, signal),
    (value) => value.match.status === "ACTIVE",
    id,
  );
  const nickname = (userId: string) =>
    data?.match.players.find((player) => player.userId === userId)?.user.nickname ?? t("Player");
  return (
    <>
      <Heading
        title={data ? data.match.players.map((player) => player.user.nickname).join(" vs ") : t("Watch match")}
        description={data ? `${t(data.match.problem.title)} · ${data.match.problem.language} · ${t(DIFFICULTY[data.match.problem.difficulty] ?? data.match.problem.difficulty)}` : ""}
      >
        <a className="battle-text-button" href="#spectate">{t("All matches")}</a>
      </Heading>
      {error && <Notice>{error}</Notice>}
      {data && (
        <>
          <section className="panel">
            <span className="eyebrow">{statusLabel(data.match.status)}</span>
            <table className="problem-list">
              <thead>
                <tr>
                  <th>{t("PLAYER")}</th>
                  <th>{t("SUBMISSIONS")}</th>
                  <th>{t("LAST VERDICT")}</th>
                  <th>{t("RESULT")}</th>
                </tr>
              </thead>
              <tbody>
                {data.match.players.map((player) => (
                  <tr key={player.userId}>
                    <td>{player.user.nickname}</td>
                    <td>{player.submissionsUsed}</td>
                    <td>{verdictLabel(player.verdict)}</td>
                    <td>
                      {data.match.status === "ACTIVE"
                        ? "—"
                        : data.match.winnerId === player.userId
                          ? t("Winner")
                          : data.match.winnerId
                            ? t("Lost")
                            : t("Draw")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {!data.codeVisible && <Notice>{t("Code is hidden until the match ends. You can only watch; spectators cannot submit.")}</Notice>}
          <section className="panel">
            <h2>{t("Submissions")}</h2>
            {data.submissions.length === 0 ? (
              <p className="muted">{t("No submissions yet.")}</p>
            ) : (
              <ol className="spectator-submissions">
                {data.submissions.map((submission) => (
                  <SubmissionRow key={submission.id} submission={submission} nickname={nickname(submission.userId)} codeVisible={data.codeVisible} />
                ))}
              </ol>
            )}
          </section>
        </>
      )}
    </>
  );
}

export default function SpectatePage({ id }: { id?: string }) {
  return id ? <MatchView key={id} id={id} /> : <MatchList />;
}
