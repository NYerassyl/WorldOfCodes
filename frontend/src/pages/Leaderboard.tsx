import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { getBattleLeaderboard } from "../lib/battle-api";
import type { Leaderboard } from "../lib/battle-api";
import { Heading, Notice } from "../components/UI";
import "../components/battle/battle.css";

export default function LeaderboardPage() {
  const [season, setSeason] = useState<"current" | "all">("current");
  const [data, setData] = useState<Leaderboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    getBattleLeaderboard(season === "all" ? "all" : undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : t("The leaderboard could not be loaded."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [season]);

  const seasonLabel = data?.season === "all"
    ? t("All time")
    : data?.season
      ? data.season.name
      : t("Current season");

  return (
    <>
      <Heading
        title={t("Ranked leaderboard")}
        description={t("Only ranked settlement counts. Friendly battles and learning XP never appear here.")}
      >
        <div className="battle-connection" role="group" aria-label={t("Leaderboard season")}>
          <button
            className={`battle-text-button${season === "current" ? " active" : ""}`}
            aria-pressed={season === "current"}
            onClick={() => setSeason("current")}
          >
            {t("Current season")}
          </button>
          <button
            className={`battle-text-button${season === "all" ? " active" : ""}`}
            aria-pressed={season === "all"}
            onClick={() => setSeason("all")}
          >
            {t("All time")}
          </button>
        </div>
      </Heading>
      {error && <Notice>{error}</Notice>}
      <section className="panel" aria-busy={loading}>
        <span className="eyebrow">{seasonLabel}</span>
        <h2>{t("Top players")}</h2>
        {loading && !data ? (
          <p className="muted">{t("Loading the ladder…")}</p>
        ) : data && data.items.length > 0 ? (
          <table className="problem-list">
            <thead>
              <tr>
                <th>{t("RANK")}</th>
                <th>{t("PLAYER")}</th>
                <th>{t("LEAGUE")}</th>
                <th>{t("POINTS")}</th>
                <th>{t("RECORD")}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((entry, index) => (
                <tr key={entry.user.id}>
                  <td>{index + 1}</td>
                  <td>
                    <a className="problem-title" href={`#profile/${entry.user.id}`}>
                      {entry.user.nickname}
                    </a>
                  </td>
                  <td><span className="topic-pill">{entry.league}</span></td>
                  <td><strong>{entry.points}</strong></td>
                  <td>{t("{0}W · {1}L · {2}D", entry.wins, entry.losses, entry.draws)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">{t("No ranked matches in this season yet.")}</p>
        )}
      </section>
      <Notice>
        {t("Seasons follow UTC quarters. Your overall rating stays all-time while each season starts again at 1000.")}
      </Notice>
    </>
  );
}
