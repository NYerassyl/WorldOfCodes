import { useEffect, useRef } from "react";
import { t } from "../../lib/i18n";
import type { BattleMatch, BattlePlayer, MatchRules, Rating } from "../../lib/battle-api";
import { Icon } from "../UI";
import {
  LEAGUES,
  explainResult,
  leagueFor,
  leagueLabel,
  leagueProgress,
  matchDuration,
  matchOutcome,
  outcomeTitle,
  verdictLabel,
  verdictTone,
} from "./arena-kit";
import { launchConfetti, useAnimatedNumber, useReducedMotion } from "./arena-fx";
import { Avatar, LeagueEmblem, type Side } from "./ArenaParts";

function ResultPlate({ player, side, you, ranked, winner }: { player?: BattlePlayer; side: Side; you: boolean; ranked: boolean; winner: boolean }) {
  if (!player) return null;
  const delta = player.ratingDelta;
  return (
    <div className={`arena-result-plate arena-result-plate--${side}${winner ? " is-winner" : ""}`}>
      <Avatar player={player} side={side} size="lg" />
      <div>
        <span className="arena-plate-role">{you ? t("You") : t("Opponent")}</span>
        <strong className="arena-result-name">{player.user.nickname}</strong>
        <span className="arena-result-line">
          {player.verdict && <span className={`arena-chip tone-${verdictTone(player.verdict)}`}>{verdictLabel(player.verdict)}</span>}
          <span>{player.submissionsUsed === 1 ? t("1 submission") : t("{0} submissions", player.submissionsUsed ?? 0)}</span>
        </span>
      </div>
      {ranked && delta != null && (
        <span className={`arena-delta ${delta > 0 ? "is-up" : delta < 0 ? "is-down" : ""}`}>
          {delta > 0 ? "+" : ""}
          {delta}
        </span>
      )}
      {winner && (
        <span className="arena-crown" aria-label={t("Winner")}>
          <Icon name="trophy" />
        </span>
      )}
    </div>
  );
}

/** Animated rating change: the number rolls from the old to the new rating and the league bar refills. */
function RatingReel({ before, delta, reduced }: { before: number; delta: number; reduced: boolean }) {
  const after = before + delta;
  const shown = useAnimatedNumber(after, { from: before, duration: 1500, delay: 650, enabled: !reduced });
  const live = Math.round(shown);
  const progress = leagueProgress(live);
  const from = leagueFor(before);
  const to = leagueFor(after);
  const changed = from.name !== to.name;
  const promoted = changed && LEAGUES.indexOf(to) > LEAGUES.indexOf(from);
  return (
    <section className={`arena-reel ${delta > 0 ? "is-up" : delta < 0 ? "is-down" : "is-flat"}`} aria-label={t("Rating change")}>
      <div className="arena-reel-emblem" style={{ ["--league" as string]: progress.league.color }}>
        <LeagueEmblem points={live} size={84} />
      </div>
      <div className="arena-reel-body">
        <span className="arena-kicker">{t("RATING")}</span>
        <div className="arena-reel-numbers">
          <strong className="arena-reel-value arena-mono">{live}</strong>
          <span className="arena-reel-delta arena-mono">
            {delta > 0 ? "+" : ""}
            {delta}
          </span>
        </div>
        <div className="arena-progress" aria-hidden="true">
          <div className="arena-progress-fill" style={{ transform: `scaleX(${progress.ratio})`, background: progress.league.color }} />
        </div>
        <p className="arena-progress-label">
          {leagueLabel(progress.league.name)}
          {progress.next ? ` · ${t("{0} points to {1}", progress.toNext, leagueLabel(progress.next.name))}` : ` · ${t("Top league reached")}`}
        </p>
        <p className="sr-only" role="status">
          {t("Your rating changed from {0} to {1}.", before, after)}
        </p>
        {changed && (
          <p className={`arena-league-change ${promoted ? "is-promoted" : "is-demoted"}`}>
            {promoted ? t("Promoted to {0}!", leagueLabel(to.name)) : t("Dropped to {0}.", leagueLabel(to.name))}
          </p>
        )}
      </div>
    </section>
  );
}

export function MatchResult({
  match,
  userId,
  rules,
  rating,
  busy,
  onAgain,
  onBack,
}: {
  match: BattleMatch;
  userId: string;
  rules: MatchRules | null;
  rating: Rating | null;
  busy: string | null;
  onAgain: () => void;
  onBack: () => void;
}) {
  const reduced = useReducedMotion();
  const stage = useRef<HTMLElement>(null);
  const outcome = matchOutcome(match, userId);
  const me = match.players.find((player) => player.userId === userId);
  const opponent = match.players.find((player) => player.userId !== userId);
  const ranked = match.type === "RANKED";
  const limit = rules?.submissionLimit ?? 3;
  const delta = me?.ratingDelta ?? null;
  const before = ranked && delta != null ? me?.ratingBefore ?? (rating ? rating.points - delta : null) : null;
  const duration = matchDuration(match);
  useEffect(() => {
    if (outcome !== "victory" || reduced || !stage.current) return;
    return launchConfetti(stage.current, ["#ff6b2c", "#ffc94a", "#2fe0a0", "#3ec5ff", "#f2eefc"]);
  }, [outcome, reduced]);
  const finished = match.status === "COMPLETED";
  return (
    <section ref={stage} className={`arena-result is-${outcome}`} aria-labelledby="arena-result-title">
      <div className="arena-result-head" role="status">
        <span className="arena-kicker">{t("SERVER RESULT")}</span>
        <h2 id="arena-result-title" className="arena-stamp">
          {outcomeTitle(outcome)}
        </h2>
        <p className="arena-result-why">{explainResult(match, userId, limit)}</p>
        {duration && finished && <p className="arena-result-time arena-mono">{t("Match time {0}", duration)}</p>}
      </div>
      {finished && (
        <div className="arena-result-versus">
          <ResultPlate player={me} side="p1" you ranked={ranked} winner={match.winnerId === me?.userId} />
          <span className="arena-vs is-small" aria-hidden="true">
            <span>VS</span>
          </span>
          <ResultPlate player={opponent} side="p2" you={false} ranked={ranked} winner={Boolean(opponent && match.winnerId === opponent.userId)} />
        </div>
      )}
      {ranked && finished && delta != null && before != null ? (
        <RatingReel before={before} delta={delta} reduced={reduced} />
      ) : (
        finished && <p className="arena-note arena-result-note">{ranked ? t("Rating pending") : t("Friendly match: no rating changes. Battle results do not award learning XP or coins.")}</p>
      )}
      <div className="arena-result-actions">
        <button className="arena-btn arena-btn--xl" disabled={Boolean(busy)} onClick={onAgain}>
          <Icon name={ranked ? "duel" : "friends"} />
          {ranked ? t("Find another opponent") : t("Create a new invitation")}
        </button>
        <button className="arena-btn arena-btn--ghost" disabled={Boolean(busy)} onClick={onBack}>
          {t("Back to matchmaking")}
        </button>
        {ranked && finished && (
          <a className="arena-text-link" href={`#spectate/${match.id}`}>
            {t("Replay both solutions")}
            <Icon name="arrow" />
          </a>
        )}
      </div>
    </section>
  );
}
