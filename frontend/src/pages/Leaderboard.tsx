import React, { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { getBattleLeaderboard } from "../lib/battle-api";
import type { Leaderboard } from "../lib/battle-api";
import { Heading, Notice, Icon } from "../components/UI";
import { LeagueEmblem } from "../components/battle/ArenaParts";
import { leagueFor, leagueLabel } from "../components/battle/arena-kit";
import "../components/battle/battle.css";
import "./community.css";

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

  const items = data?.items ?? [];
  const podium = items.slice(0, 3);
  const order = [1, 0, 2].filter((index) => podium[index]);
  return (
    <div className="ladder-page">
      <Heading
        title={t("Ranked leaderboard")}
        description={t("Only ranked settlement counts. Friendly battles and learning XP never appear here.")}
      >
        <div className="segmented" role="group" aria-label={t("Leaderboard season")}>
          <button type="button" className={season === "current" ? "is-on" : ""} aria-pressed={season === "current"} onClick={() => setSeason("current")}>
            {t("Current season")}
          </button>
          <button type="button" className={season === "all" ? "is-on" : ""} aria-pressed={season === "all"} onClick={() => setSeason("all")}>
            {t("All time")}
          </button>
        </div>
      </Heading>
      {error && <Notice>{error}</Notice>}
      <p className="ladder-season">
        <Icon name="trophy" /> {seasonLabel}
      </p>
      {loading && !data ? (
        <div className="empty panel" role="status">{t("Loading the ladder…")}</div>
      ) : items.length === 0 ? (
        <div className="empty panel">
          <p>{t("No ranked matches in this season yet.")}</p>
          <a className="btn" href="#duel">
            {t("Find ranked opponent")} <Icon name="arrow" />
          </a>
        </div>
      ) : (
        <div aria-busy={loading}>
          <ol className="podium" aria-label={t("Top players")}>
            {order.map((index) => {
              const entry = podium[index];
              const league = leagueFor(entry.points);
              return (
                <li key={entry.user.id} className={`podium-step place-${index + 1}`} style={{ "--league": league.color } as React.CSSProperties}>
                  <span className="podium-place">{index + 1}</span>
                  <LeagueEmblem points={entry.points} size={index === 0 ? 52 : 40} />
                  <a className="podium-name" href={`#profile/${entry.user.id}`}>{entry.user.nickname}</a>
                  <span className="podium-points">{entry.points}</span>
                  <span className="podium-meta">
                    {leagueLabel(league.name)} · {t("{0}W · {1}L · {2}D", entry.wins, entry.losses, entry.draws)}
                  </span>
                </li>
              );
            })}
          </ol>
          {items.length > 3 && (
            <div className="ladder panel">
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
                  {items.slice(3).map((entry, index) => {
                    const league = leagueFor(entry.points);
                    return (
                      <tr key={entry.user.id}>
                        <td className="ladder-rank">{index + 4}</td>
                        <td>
                          <a className="problem-title" href={`#profile/${entry.user.id}`}>{entry.user.nickname}</a>
                        </td>
                        <td>
                          <span className="ladder-league" style={{ color: league.color }}>
                            <LeagueEmblem points={entry.points} size={20} /> {leagueLabel(league.name)}
                          </span>
                        </td>
                        <td className="ladder-points">{entry.points}</td>
                        <td className="ladder-record">{t("{0}W · {1}L · {2}D", entry.wins, entry.losses, entry.draws)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <Notice>{t("Seasons follow UTC quarters. Your overall rating stays all-time while each season starts again at 1000.")}</Notice>
    </div>
  );
}
