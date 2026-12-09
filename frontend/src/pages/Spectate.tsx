import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { getSpectatorMatch, listSpectatableMatches } from "../lib/battle-api";
import type { SpectatorMatch, SpectatorSubmission, VerdictStatus } from "../lib/battle-api";
import { Heading, Notice, Icon } from "../components/UI";
import { useAuth } from "../lib/auth";
import "../components/battle/battle.css";
import "./community.css";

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

function SignInToWatch() {
  return (
    <div className="empty panel">
      <p>{t("Sign in to watch ranked matches.")}</p>
      <a className="btn" href="#profile">{t("Sign in")} <Icon name="arrow" /></a>
    </div>
  );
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
      {!data ? (
        error ? null : <div className="empty panel" role="status">{t("Loading matches…")}</div>
      ) : data.matches.length === 0 ? (
        <div className="empty panel">
          <p>{t("No ranked matches to watch yet.")}</p>
          <a className="btn" href="#duel">{t("Find ranked opponent")} <Icon name="arrow" /></a>
        </div>
      ) : (
        <ul className="match-grid">
          {data.matches.map((match) => (
            <li key={match.id}>
              <a className={`match-card${match.status === "ACTIVE" ? " is-live" : ""}`} href={`#spectate/${match.id}`}>
                <span className="match-status">{statusLabel(match.status)}</span>
                <span className="match-versus">
                  <b>{match.players[0]?.user.nickname ?? "—"}</b>
                  <i>{t("vs")}</i>
                  <b>{match.players[1]?.user.nickname ?? "—"}</b>
                </span>
                <span className="match-problem">
                  {t(match.problem.title)} · <code>{match.problem.language}</code>
                </span>
                <span className="match-open">
                  <Icon name="eye" /> {t("Watch")}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function SubmissionRow({ submission, nickname, codeVisible }: { submission: SpectatorSubmission; nickname: string; codeVisible: boolean }) {
  const cases = submission.totalCases != null ? t("{0}/{1} tests", submission.passedCases ?? 0, submission.totalCases) : "";
  const runtime = submission.runtimeMs != null ? t("{0} ms", submission.runtimeMs) : "";
  return (
    <li className={`submission-row${submission.verdict === "ACCEPTED" ? " is-pass" : ""}`}>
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
  const result = (userId: string) =>
    data?.match.status === "ACTIVE" ? "" : data?.match.winnerId === userId ? t("Winner") : data?.match.winnerId ? t("Lost") : t("Draw");
  return (
    <>
      <a className="back-link" href="#spectate">
        <Icon name="back" /> {t("All matches")}
      </a>
      {error && <Notice>{error}</Notice>}
      {!data ? (
        error ? null : <div className="empty panel" role="status">{t("Loading matches…")}</div>
      ) : (
        <>
          <section className={`scoreboard${data.match.status === "ACTIVE" ? " is-live" : ""}`} aria-label={t("Watch match")}>
            <p className="scoreboard-problem">
              <span className="match-status">{statusLabel(data.match.status)}</span>
              {t(data.match.problem.title)} · <code>{data.match.problem.language}</code> · {t(DIFFICULTY[data.match.problem.difficulty] ?? data.match.problem.difficulty)}
            </p>
            <div className="scoreboard-row">
              {data.match.players.map((player, index) => (
                <div key={player.userId} className={`scoreboard-player side-${index === 0 ? "p1" : "p2"}${data.match.winnerId === player.userId ? " is-winner" : ""}`}>
                  <h1>{player.user.nickname}</h1>
                  <dl>
                    <div><dt>{t("SUBMISSIONS")}</dt><dd>{player.submissionsUsed}</dd></div>
                    <div><dt>{t("LAST VERDICT")}</dt><dd>{verdictLabel(player.verdict)}</dd></div>
                  </dl>
                  {result(player.userId) && <span className="scoreboard-result">{result(player.userId)}</span>}
                </div>
              ))}
              <span className="scoreboard-vs" aria-hidden="true">VS</span>
            </div>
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
  const { status } = useAuth();
  if (status !== "authenticated")
    return (
      <>
        <Heading
          title={t("Watch matches")}
          description={t("Ranked matches only. Friendly battles are private. Code is shown after the match ends.")}
        />
        {status === "loading" ? <div className="empty panel" role="status">{t("Loading matches…")}</div> : <SignInToWatch />}
      </>
    );
  return id ? <MatchView key={id} id={id} /> : <MatchList />;
}
